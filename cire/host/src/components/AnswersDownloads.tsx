import Button from "@cire/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@shared/ui/ui/dropdown-menu";
import { For } from "solid-js";

import { ANSWER_FILE_ROWS } from "../lib/rsvp-answers-api";
import {
  createCsvDownload,
  type CsvDownloadOf,
  type CsvExportKind,
  DownloadFace,
  downloadLook,
  EXPORTS,
} from "./CsvExportButton";

const ROWS = ANSWER_FILE_ROWS.toLocaleString("en");
const ANSWER_FILES = [
  { kind: "rsvp-answers", holds: `Every event, up to ${ROWS} rows` },
  { kind: "catering", holds: `Every event, up to ${ROWS} rows` },
  { kind: "catering-totals", holds: "Every event" },
] as const satisfies readonly { kind: CsvExportKind; holds: string }[];

/**
 * The Answers page's downloads behind one button drawn as `DownloadButton`:
 * what guests said, who eats what, and how many of each dish. Each says what it
 * holds, since the page shows one event and the files hold them all, and the
 * API cuts the two long ones without saying so. While a file is on its way the
 * button says so and the menu stays shut.
 */
export default function AnswersDownloads(props: CsvDownloadOf & { compact?: boolean }) {
  const { busy, download } = createCsvDownload(props);
  const text = () => (busy() ? "Exporting…" : "Download");
  return (
    <DropdownMenu placement="bottom-end" gutter={4}>
      <DropdownMenuTrigger
        aria-disabled={busy() ? "true" : undefined}
        data-tip={props.compact ? text() : undefined}
        class="shrink-0"
        render={(attrs) => <Button {...attrs} {...downloadLook(props.compact)} />}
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
