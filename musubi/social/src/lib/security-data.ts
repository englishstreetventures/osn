import type { SettingsRead, WriteEnd } from "@osn/auth-ui/settings-read";
import { onCleanup } from "solid-js";

import { passkeysClient, recoveryClient, sessionsClient, totpClient } from "./authClients";
import { invalidatePages, pageQuery, scopeMark, type PageQuery } from "./page-cache";
import { PAGE_DATA } from "./page-names";

// Settings → Security's reads, on the page cache (`page-cache.ts`), so the
// tab shown again draws its passkeys, its authenticator, its recovery count
// and its sessions at once and reads them again behind them. Its own module, beside
// `page-data.ts`, so the Security chunk loads only the clients it uses.
//
// None of the four reads takes a step-up token, so nothing here outlives a
// step-up or needs one; every entry goes with the session that read it, as
// every page's does. A write on the tab tells the read how it ended
// (`WriteEnd`), and the tab never shows a row the write may have changed.

/** The account's passkeys. */
export const passkeyList = pageQuery(
  PAGE_DATA.passkeys,
  async () => (await passkeysClient.list()).passkeys,
  (value) => value.length,
);

/** Whether an authenticator app is set up, and its name and times. */
export const authenticatorStatus = pageQuery(
  PAGE_DATA.authenticator,
  () => totpClient.status(),
  () => 1,
);

/** How many recovery codes the account holds and has left: counts, never a code. */
export const recoveryCodesStatus = pageQuery(
  PAGE_DATA.recoveryCodes,
  () => recoveryClient.getRecoveryCodesStatus(),
  () => 1,
);

/**
 * The account's sessions, this device's among them. A session's id changes
 * each time its device renews, so the rows are a moment's view: the panel
 * signs a device out by the id it drew, which osn-api still finds.
 */
export const sessionList = pageQuery(
  PAGE_DATA.sessions,
  async () => (await sessionsClient.list()).sessions,
  (value) => value.length,
  // As the panel draws them, this device's first: its row ends in a tag, the
  // others in a Sign out, and below `md` the two differ in height.
  (value) => [
    ...value.filter((s) => s.isCurrent).map(() => "current"),
    ...value.filter((s) => !s.isCurrent).map(() => "other"),
  ],
);

/** The tab's three factor reads, by name: a step-up moves one of their "Last used". */
const FACTOR_PAGES = [PAGE_DATA.passkeys, PAGE_DATA.authenticator, PAGE_DATA.recoveryCodes];

/**
 * `query` as the `@osn/auth-ui` view reads it. Call it in the component that
 * renders the view: the rows are read each time it mounts.
 *
 * A write's end: an exact outcome is written into the rows at once, an
 * unchanged end leaves them, anything else forgets them, so no screen shows a row the write
 * may have changed. Then the three factor reads are read again — now for those
 * on screen, at their next show for the rest — since a write here runs a
 * step-up first, which moves the "Last used" of the factor it used; a write
 * that ran none (an enrolment's confirm, a device signed out) reads only its
 * own. `alsoChanges` names the reads a write through this query changes
 * besides its own, read again after each of its writes: a passkey added or
 * removed signs every other device out, so the passkeys' writes name the
 * sessions.
 *
 * When the session has changed while the write ran (a profile switch keeps
 * the tab mounted), its outcome is never written: the rows now held were read
 * under the new session, maybe before the write landed, so they are forgotten
 * and read again. Both act only on the current session's own entries.
 *
 * An unchanged end keeps the rows only on the screen that wrote, and only
 * until they are read again. osn-api answers 400 for an error it does not
 * recognise, which can come after a write has landed, so a refusal is not
 * proof: the tab gone when the write ends, or left while that read is out,
 * forgets the rows, and the next visit is a first load.
 */
export function useSettingsRead<T>(
  query: PageQuery<[], T>,
  reads?: { readonly alsoChanges?: readonly string[] },
): SettingsRead<T> {
  const read = query.use(() => []);
  const landed = () => read.state === "ready" || read.state === "refreshing";
  let mounted = true;
  /** The session under which rows an unchanged end kept are being read again. */
  let doubtedUnder: number | null = null;
  onCleanup(() => {
    mounted = false;
    if (doubtedUnder !== null && doubtedUnder === scopeMark()) query.drop();
  });
  return {
    value: () => (landed() ? read() : undefined),
    state: () => (landed() ? "ready" : read.state === "errored" ? "errored" : "pending"),
    failure: () => (read.state === "errored" ? { error: read.error } : null),
    settled: () => read.settled(),
    rows: () => read.rows,
    rowKinds: () => query.kinds(),
    retry: () => void query.refresh(),
    write(options) {
      const mark = scopeMark();
      const steppedUp = options?.steppedUp ?? true;
      let ended = false;
      return (end: WriteEnd<T>) => {
        if (ended) return;
        ended = true;
        const doubted = end === "unchanged" && mounted;
        if (mark !== scopeMark() || (end === "unchanged" && !mounted) || end === "unknown") {
          query.drop();
        } else if (typeof end === "object") query.update([], end.outcome, mark);
        // A step-up moved a factor's "Last used", on any of the three.
        if (steppedUp) invalidatePages(...FACTOR_PAGES);
        else query.invalidate();
        if (reads?.alsoChanges) invalidatePages(...reads.alsoChanges);
        if (doubted && mark === scopeMark()) {
          doubtedUnder = mark;
          void (async () => {
            await read.settled();
            if (doubtedUnder === mark) doubtedUnder = null;
          })();
        }
      };
    },
  };
}
