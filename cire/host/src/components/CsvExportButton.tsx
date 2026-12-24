import Button from "@cire/ui/button";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@shared/ui/ui/dropdown-menu";
import { createSignal, For } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { downloadBlob } from "../lib/download";
import { ANSWER_FILE_ROWS } from "../lib/rsvp-answers-api";
import { haptic } from "../lib/touch-feedback";
import { Download } from "./icons";

const look = (compact: boolean | undefined) =>
  compact
    ? ({ variant: "bar", size: "icon" } as const)
    : ({ variant: "outline", size: "sm" } as const);

function DownloadFace(props: { text: string; compact: boolean | undefined }) {
  return (
    <>
      <Download
        aria-hidden="true"
        strokeWidth={1.75}
        class={props.compact ? "size-4 shrink-0" : "size-3.5 shrink-0"}
      />
      <span class={props.compact ? "sr-only" : undefined}>{props.text}</span>
    </>
  );
}

/**
 * The portal's one download button: `Button`'s `outline` at `sm`, the 28px
 * pill of a bar's actions, led by the `download` glyph at 14px with its label
 * beside it, as a `LinkPill` leads with its mark. Every page download takes
 * it, so a host sees one control for one job.
 *
 * `compact` is for a row with no room for the word, the RSVP page's phone
 * search row: the word becomes hidden text and the button the bar's icon
 * button (`bar` at `icon`, a 28px circle, its glyph at 16px), as the reply key
 * beside it is drawn. The word stays the button's name, and `data-tip` hands
 * it to the portal's tooltip.
 *
 * `busy` shows `busyLabel` in place of `label` and marks the button
 * `aria-disabled`, which `Button` holds to swallowing the press. Not
 * `disabled`: that would drop the keyboard focus the press left on it.
 */
export function DownloadButton(props: {
  label: string;
  busyLabel?: string;
  busy?: boolean;
  compact?: boolean;
  class?: string;
  /** The id of a line beside the button that says more about the file. */
  describedBy?: string;
  onClick: () => void;
}) {
  const text = () => (props.busy && props.busyLabel ? props.busyLabel : props.label);
  return (
    <Button
      {...look(props.compact)}
      class={props.class}
      data-tip={props.compact ? text() : undefined}
      aria-disabled={props.busy ? "true" : undefined}
      aria-describedby={props.describedBy}
      onClick={() => props.onClick()}
    >
      <DownloadFace text={text()} compact={props.compact} />
    </Button>
  );
}

const EXPORTS = {
  events: {
    label: "Download events CSV",
    busy: "Exporting events…",
    done: "Events export downloaded",
    failed: "Events export failed. Try again.",
  },
  guests: {
    label: "Download guests CSV",
    busy: "Exporting guests…",
    done: "Guest list export downloaded",
    failed: "Guest list export failed. Try again.",
  },
  rsvps: {
    label: "Download RSVPs CSV",
    busy: "Exporting RSVPs…",
    done: "RSVP export downloaded",
    failed: "RSVP export failed. Try again.",
  },
  gifts: {
    label: "Download gifts CSV",
    busy: "Exporting gifts…",
    done: "Gift log downloaded",
    failed: "Gift export failed. Try again.",
  },
  "run-sheet": {
    label: "Download run sheet CSV",
    busy: "Exporting run sheet…",
    done: "Run sheet export downloaded",
    failed: "Run sheet export failed. Try again.",
  },
  "rsvp-answers": {
    label: "Every answer",
    busy: "Exporting…",
    done: "Answers downloaded",
    failed: "Answers export failed. Try again.",
  },
  catering: {
    label: "Catering list",
    busy: "Exporting…",
    done: "Catering list downloaded",
    failed: "Catering list export failed. Try again.",
  },
  "catering-totals": {
    label: "Meal totals",
    busy: "Exporting…",
    done: "Meal totals downloaded",
    failed: "Meal totals export failed. Try again.",
  },
} as const;

export type CsvExportKind = keyof typeof EXPORTS;

interface CsvDownloadOf {
  weddingId: string;
  weddingSlug?: string;
}

function createCsvDownload(props: CsvDownloadOf) {
  const { authFetch } = useAuth();
  const [busy, setBusy] = createSignal(false);
  let running = false;

  function failed(kind: CsvExportKind) {
    haptic("reject");
    toast.error(EXPORTS[kind].failed);
  }

  async function download(kind: CsvExportKind) {
    if (running) return;
    running = true;
    setBusy(true);
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, `/${kind}.csv`)));
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) return failed(kind);
      const blob = await res.blob();
      downloadBlob(`cire-${kind}-${props.weddingSlug ?? props.weddingId}.csv`, blob);
      toast.success(EXPORTS[kind].done);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      failed(kind);
    } finally {
      running = false;
      setBusy(false);
    }
  }

  return { busy, download };
}

/**
 * A {@link DownloadButton} that fetches one of the wedding's CSV exports, built
 * and formula-sanitised server-side at `GET …/<kind>.csv`, and saves it as
 * `cire-<kind>-<slug>.csv` (the wedding id where no slug is known, as the API's
 * own `Content-Disposition` names it).
 *
 * One request at a time: a second while one runs would spend another call from
 * the reader's export rate limit. The outcome goes to a toast, since a failed
 * download is a thing the reader retries; a lapsed session goes to sign-in
 * instead.
 *
 * The API gives every file but one to an owner alone (`weddingOwner()`), so a
 * call site draws those for an owner. `run-sheet` is for everyone who can read
 * the run sheet, and holds what that reader sees on it.
 */
export function CsvExportButton(
  props: CsvDownloadOf & { kind: CsvExportKind; compact?: boolean; class?: string },
) {
  const { busy, download } = createCsvDownload(props);
  const copy = () => EXPORTS[props.kind];
  return (
    <DownloadButton
      label={copy().label}
      busyLabel={copy().busy}
      busy={busy()}
      compact={props.compact}
      class={props.class}
      onClick={() => void download(props.kind)}
    />
  );
}

const ROWS = ANSWER_FILE_ROWS.toLocaleString("en");
const ANSWER_FILES = [
  { kind: "rsvp-answers", holds: `Every event, up to ${ROWS} rows` },
  { kind: "catering", holds: `Every event, up to ${ROWS} rows` },
  { kind: "catering-totals", holds: "Every event" },
] as const satisfies readonly { kind: CsvExportKind; holds: string }[];

/**
 * The Answers page's downloads behind one button drawn as {@link DownloadButton}: what guests
 * said, who eats what, and how many of each dish. Each says what it holds,
 * since the page shows one event and the files hold them all, and the API cuts
 * the two long ones without saying so. While a file is on its way the button
 * says so and the menu stays shut.
 */
export function AnswersDownloads(props: CsvDownloadOf & { compact?: boolean }) {
  const { busy, download } = createCsvDownload(props);
  const text = () => (busy() ? "Exporting…" : "Download");
  return (
    <DropdownMenu placement="bottom-end" gutter={4}>
      <DropdownMenuTrigger
        aria-disabled={busy() ? "true" : undefined}
        data-tip={props.compact ? text() : undefined}
        class="shrink-0"
        render={(attrs) => <Button {...attrs} {...look(props.compact)} />}
      >
        <DownloadFace text={text()} compact={props.compact} />
      </DropdownMenuTrigger>
      <DropdownMenuContent variant="accent" class="min-w-56" aria-label="Download">
        <For each={ANSWER_FILES}>
          {({ kind, holds }) => (
            <DropdownMenuItem onSelect={() => void download(kind)}>
              <span class="flex flex-col gap-0.5">
                <span>{EXPORTS[kind].label}</span>
                <span class="text-text-muted text-ui-xs">{holds}</span>
              </span>
            </DropdownMenuItem>
          )}
        </For>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
