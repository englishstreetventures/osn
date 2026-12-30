import { DB_FILES } from "../../src/config";
import { expect, queryOne, suiteNow, writeRow, type Flow } from "./fixtures";

const STRANGER = "usr_e2e_pulse_stranger";

const ids = (event: string) => ({ own: `pws_e2e_${event}`, stranger: `pws_e2e_${event}_other` });

function heldByPulse(event: string): string {
  const { own, stranger } = ids(event);
  const row = queryOne<{ own: number; stranger: number }>(
    DB_FILES.pulse,
    `SELECT (SELECT count(*) FROM pulse_web_sessions WHERE id = ?) AS own,
       (SELECT count(*) FROM pulse_web_sessions WHERE id = ?) AS stranger`,
    own,
    stranger,
  );
  return `${row?.own ?? "missing"} ${row?.stranger ?? "missing"}`;
}

/** Gives Pulse a live web session of `profileId` and one of a profile of no account, named for `event`. */
export async function signInToPulseInDb(
  flow: Flow,
  event: string,
  profileId: string,
): Promise<void> {
  const { own, stranger } = ids(event);
  const now = Math.floor(suiteNow() / 1000);
  await flow.step("pulse holds a web session of the person, and one of a stranger", async () => {
    for (const [id, holder] of [
      [own, profileId],
      [stranger, STRANGER],
    ] as const) {
      writeRow(
        DB_FILES.pulse,
        `INSERT INTO pulse_web_sessions (id, token, osn_profile_id, osn_sub, expires_at, created_at)
         VALUES (?, ?, ?, 'pw_e2e', ?, ?)`,
        id,
        `hash_${id}`,
        holder,
        now + 24 * 60 * 60,
        now,
      );
    }
  });
  flow.check("pulse holds both web sessions", "1 1", heldByPulse(event));
}

/** Waits for osn-api's call to end the person's Pulse session, and checks it left the stranger's. */
export async function pulseSessionEndedSteps(flow: Flow, event: string): Promise<void> {
  await flow.step("the event reaches pulse", async () => {
    await expect.poll(() => heldByPulse(event), { timeout: 15_000 }).toBe("0 1");
  });
  flow.check("pulse holds the stranger's web session alone", "0 1", heldByPulse(event));
}
