import { ORGANISER_EMAIL_ATTESTATION } from "@cire/guest-email";
import Button, { proseLinkClass } from "@cire/ui/button";
import { cardBoxClass, cardClass } from "@cire/ui/card";
import Disclosure from "@cire/ui/disclosure";
import Eyebrow from "@cire/ui/eyebrow";
import FileInput from "@cire/ui/file-input";
import { useAuth } from "@shared/rp-auth/solid";
import { Field } from "@shared/ui/ui/field";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  Show,
  For,
  onSettled,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { isChangeInProgress, isHeadMoved } from "../lib/change-revision";
import { downloadBlob, downloadCsv } from "../lib/download";
import { TOO_MANY_DOWNLOADS } from "../lib/download-limit";
import { invalidateEvents } from "../lib/events-store";
import { guestListChanged } from "../lib/guest-list-changed";
import { invalidateGuests } from "../lib/guests-store";
import { invalidateHouseholds } from "../lib/households-store";
import { formatImportError } from "../lib/import-errors";
import type { ImportErrorBody } from "../lib/import-errors";
import { hasSeenImportHelp, markImportHelpSeen } from "../lib/import-help";
import {
  EVENT_REQUIRED_HEADERS,
  EVENT_OPTIONAL_HEADERS,
  GUEST_OPTIONAL_HEADERS,
  GUEST_TEMPLATE_FIXED_HEADERS,
  GUEST_TEMPLATE_EXAMPLE_EVENTS,
  buildEventsTemplateCsv,
  buildGuestsTemplateCsv,
} from "../lib/import-templates";
import { CLEAR_OF_SAVE_BAR } from "../lib/save-bar";
import { scheduleChanged } from "../lib/schedule-changed";
import { haptic } from "../lib/touch-feedback";
import ChangeHistory from "./ChangeHistory";
import {
  type ApplyChangeBody,
  type RemovalCounts,
  DeletionCheck,
  type LinkedTaskPreview,
  LinkedTasksChoice,
  PlanCounts,
} from "./ChangePreview";
import EmailAttestationCheck from "./EmailAttestationCheck";
import { PlanFullHelp } from "./HelpWithPage";
import ImportColumn from "./ImportColumn";
import SectionIntro from "./SectionIntro";
import WithJoyReport, {
  NO_PICKS,
  openQuestions,
  picksBody,
  picksDiffer,
  picksOf,
  type WithJoyFile,
} from "./WithJoyReport";

const DIFF_PREVIEW_CLASS = `${cardClass({ padding: "sm", fill: "well" })} gap-4`;

interface ImportPlan {
  eventCreates: unknown[];
  eventUpdates: unknown[];
  eventRemoves: { id: string; name: string }[];
  familyCreates: { id: string; publicId: string; familyName: string }[];
  familyUpdates?: { id: string; familyName: string }[];
  familyRemoves: { id: string; familyName: string }[];
  guestCreates: { id: string; firstName: string; lastName: string }[];
  guestUpdates: { id: string; lastName: string }[];
  guestRemoves: { id: string; firstName: string }[];
  guestMoves?: number;
  eventLinkCreates: unknown[];
  eventLinkRemoves: unknown[];
  warnings: string[];
  linkedTasks?: LinkedTaskPreview[];
}

/**
 * Which half of the wedding an upload is authoritative over. Mirrors the API's
 * `ChangeScope` (`cire/api/src/schemas/import.ts`) minus its `"both"` arm: this
 * panel now lives INSIDE a module, so it only ever uploads that module's sheet
 * and the other half is left untouched by construction.
 */
export type ImportKind = "events" | "guests";

interface PreviewResponse {
  changeId: string;
  plan: ImportPlan;
  warnings: string[];
  scope?: ImportKind | "both";
  emailAttestations?: number;
  clears?: RemovalCounts | null;
  invitationRemoves?: number;
  eventsChanged?: number;
  withJoy?: WithJoyFile;
}

interface ApplyResponse {
  summary: {
    changeId: string;
    eventsCreated: number;
    eventsUpdated: number;
    eventsRemoved: number;
    familiesCreated: number;
    familiesUpdated?: number;
    familiesRemoved: number;
    guestsCreated: number;
    guestsUpdated: number;
    guestsRemoved: number;
  };
}

type Applied = ApplyResponse["summary"] & { guestsMoved: number };

const KIND = {
  events: {
    noun: "events",
    title: null,
    fileName: "events.csv",
    templateFile: "cire-events-template.csv",
    buildTemplate: buildEventsTemplateCsv,
    templateLabel: "Download events template",
    exportLabel: "Download events to edit",
    exportHint:
      "Already have events? Download them in the same format — edit the file and upload it straight back. “Download events CSV” is a list to read, with each event's guest counts, and can't be uploaded.",
    scopeHint:
      "Events only — your schedule will be updated to match this file. Your guest list won't be touched (though guests are dropped from any event this file deletes).",
    bodyKey: "eventsCsv",
  },
  guests: {
    noun: "guests",
    title: "Import your guest list from a spreadsheet",
    fileName: "guests.csv",
    templateFile: "cire-guests-template.csv",
    buildTemplate: buildGuestsTemplateCsv,
    templateLabel: "Download guests template",
    exportLabel: "Download current guests",
    exportHint:
      "Already have guests? Download them in the same format — edit the file and upload it straight back. This is the re-importable guest list, not the RSVP report (that lives under RSVPs, and is for reading replies, not re-uploading).",
    scopeHint:
      "Guests only — your guest list and who's invited to what will be updated to match this file. Your events won't be touched.",
    bodyKey: "guestsCsv",
  },
} satisfies Record<
  ImportKind,
  {
    noun: string;
    title: string | null;
    fileName: string;
    templateFile: string;
    buildTemplate: () => string;
    templateLabel: string;
    exportLabel: string;
    exportHint: string;
    scopeHint: string;
    bodyKey: "eventsCsv" | "guestsCsv";
  }
>;

const WITHJOY_SCOPE_HINT =
  "Guests only — your guest list will be updated from this file. Your events won't be touched.";

const ROOM_FOR_THE_BAR =
  "pb-[max(9rem,var(--save-bar-h,0px))] md:pb-[max(6rem,var(--save-bar-h,0px))] max-[20rem]:pb-[40svh]";

const answerFirst = (open: number) =>
  open === 1
    ? "Answer the open question above first."
    : `Answer the ${open} open questions above first.`;
const UPDATE_FIRST = "Update the preview first.";
const tickFirst = (boxes: number) =>
  boxes === 1 ? "Tick the box above first." : "Tick both boxes above first.";
const longest = (lines: readonly string[]) =>
  lines.reduce((held, line) => (line.length > held.length ? line : held));

const ONE_MB = 1 * 1024 * 1024;

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result ?? "")));
    reader.addEventListener("error", () =>
      reject(
        new Error(
          `${file.name} couldn't be read. It may have been moved or deleted since you chose it — pick it again.`,
        ),
      ),
    );
    reader.readAsText(file);
  });
}

/**
 * The spreadsheet half of a module's edit mode: upload ONE sheet — this module's
 * — preview the diff, apply it. The other half of the wedding is left alone
 * because this panel never sends its key at all.
 *
 * Imports are authorised by the caller's OSN access JWT (attached by authFetch)
 * plus ownership of the wedding named in the path — the organiser picks the
 * target wedding upstream and every import call is scoped to it.
 */
export default function ImportPanel(props: {
  weddingId: string;
  kind: ImportKind;
  /** True for an owner. Downloading the current rows is an export, and every
   *  export is owner-only (`weddingOwner()`), so an editor imports without
   *  that button. Absent reads as not an owner. */
  canManage?: boolean;
}) {
  const { authFetch } = useAuth();
  const copy = () => KIND[props.kind];
  const importUrl = (op: string) => apiUrl(weddingPath(props.weddingId, `/changes/${op}`));
  const [file, setFile] = createSignal<File | null>(null);
  let fileInput: HTMLInputElement | undefined;
  const exportHintId = createUniqueId();
  const [busy, setBusy] = createSignal(false);
  const [exporting, setExporting] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [planFull, setPlanFull] = createSignal<string | null>(null);
  const [preview, setPreview] = createSignal<PreviewResponse | null>(null);
  const [applied, setApplied] = createSignal<Applied | null>(null);
  const [removeLinked, setRemoveLinked] = createSignal(false);
  const [attested, setAttested] = createSignal(false);
  const [deletionConfirmed, setDeletionConfirmed] = createSignal(false);
  createEffect(preview, () => {
    setAttested(false);
    setDeletionConfirmed(false);
  });
  const needsDeletionCheck = () => Boolean(preview()?.clears);
  const needsAttestation = () => (preview()?.emailAttestations ?? 0) > 0;
  const [picks, setPicks] = createSignal(NO_PICKS);
  const [updating, setUpdating] = createSignal(false);
  let sheet = "";
  let previewButton: HTMLButtonElement | undefined;
  let reportHeading: HTMLElement | undefined;
  let panel!: HTMLDivElement;
  const besideApplyId = createUniqueId();
  const ticksMissing = () =>
    Number(needsAttestation() && !attested()) +
    Number(needsDeletionCheck() && !deletionConfirmed());
  const waitsFor = createMemo((): string | null => {
    const report = preview()?.withJoy;
    const open = report ? openQuestions(report, picks()) : 0;
    if (open > 0) return answerFirst(open);
    if (report && picksDiffer(report, picks())) return UPDATE_FIRST;
    return ticksMissing() > 0 ? tickFirst(ticksMissing()) : null;
  });
  const goesWithout = (): string | null => {
    const shown = preview();
    const unpicked = shown?.withJoy?.mainEvent === null && shown.withJoy.eventOptions.length > 0;
    return unpicked && shown.plan.guestCreates.length > 0
      ? "No main event picked, so new guests aren't invited to one yet."
      : null;
  };
  const besideApply = () => waitsFor() ?? goesWithout();
  const longestBesideApply = createMemo((): string | null => {
    const report = preview()?.withJoy;
    if (!report) return null;
    const boxes = Number(needsAttestation()) + Number(needsDeletionCheck());
    const lines = [UPDATE_FIRST, goesWithout() ?? ""];
    if (report.identity.length > 0) lines.push(answerFirst(report.identity.length));
    if (boxes > 0) lines.push(tickFirst(boxes));
    return longest(lines);
  });

  function refused(status: number, body: ImportErrorBody): Error {
    const message = formatImportError(status, body);
    setPlanFull(body.error === "payment_required" ? message : null);
    return new Error(message);
  }

  async function requestPreview(asked: File) {
    const res = await authFetch(importUrl("preview"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [copy().bodyKey]: sheet, ...picksBody(picks()) }),
    });
    if (file() !== asked) return;
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as ImportErrorBody;
      throw refused(res.status, body);
    }
    const next = (await res.json()) as PreviewResponse;
    if (file() !== asked) return;
    setRemoveLinked(false);
    setPicks(next.withJoy ? picksOf(next.withJoy) : NO_PICKS);
    setPreview(next);
    haptic("commit");
  }

  function takeFocus(from: () => HTMLElement | undefined) {
    flush();
    const held = document.activeElement;
    if (held === null || held === document.body) from()?.focus();
  }

  async function updatePreview() {
    const asked = file();
    if (busy() || !asked) return;
    setError(null);
    setUpdating(true);
    setBusy(true);
    try {
      await requestPreview(asked);
      takeFocus(() => reportHeading);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      if (file() !== asked) return;
      haptic("reject");
      setPreview(null);
      setError(err instanceof Error ? err.message : "Preview failed.");
      takeFocus(() => previewButton);
    } finally {
      setUpdating(false);
      setBusy(false);
    }
  }

  async function handlePreview(e: Event) {
    e.preventDefault();
    if (busy()) return;
    setError(null);
    setApplied(null);
    setPreview(null);

    const chosen = file();
    if (!chosen) {
      haptic("reject");
      return setError(`Choose a ${copy().fileName} file.`);
    }
    if (chosen.size > ONE_MB) {
      haptic("reject");
      return setError(formatImportError(413, {}));
    }

    setBusy(true);
    try {
      const text = await readFile(chosen);
      if (file() !== chosen) return;
      sheet = text;
      await requestPreview(chosen);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      if (file() !== chosen) return;
      haptic("reject");
      setError(err instanceof Error ? err.message : "Preview failed.");
    } finally {
      setBusy(false);
    }
  }

  function applyBody(p: PreviewResponse): ApplyChangeBody {
    const body: ApplyChangeBody = { changeId: p.changeId };
    if (p.clears) body.confirmClears = p.clears;
    const linked = p.plan.linkedTasks ?? [];
    if (removeLinked() && linked.length > 0) body.removeLinkedTasks = linked.map((t) => t.id);
    if (needsAttestation() && attested()) {
      body.emailAttestation = ORGANISER_EMAIL_ATTESTATION.version;
    }
    return body;
  }

  async function handleApply() {
    const p = preview();
    if (!p || busy()) return;
    setError(null);
    setBusy(true);
    try {
      const res = await authFetch(importUrl("apply"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(applyBody(p)),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as ImportErrorBody;
        const ended = isHeadMoved(body) || body.reason === "answers_missing";
        if (res.status === 409 ? !isChangeInProgress(body) : ended) setPreview(null);
        if (isHeadMoved(body)) {
          invalidateEvents(props.weddingId);
          invalidateGuests(props.weddingId);
          invalidateHouseholds(props.weddingId);
          guestListChanged(props.weddingId);
        }
        throw refused(res.status, body);
      }
      const data = (await res.json()) as ApplyResponse;
      haptic("commit");
      setApplied({
        ...data.summary,
        eventsUpdated: p.eventsChanged ?? data.summary.eventsUpdated,
        guestsMoved: p.plan.guestMoves ?? 0,
      });
      setPreview(null);
      setFile(null);
      if (fileInput) fileInput.value = "";
      invalidateEvents(props.weddingId);
      scheduleChanged(props.weddingId);
      invalidateGuests(props.weddingId);
      invalidateHouseholds(props.weddingId);
      guestListChanged(props.weddingId);
      window.location.reload();
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      setError(err instanceof Error ? err.message : "Apply failed.");
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    haptic("dismiss");
    setPreview(null);
    setPicks(NO_PICKS);
    setApplied(null);
    setError(null);
  }

  function selectFile(next: File | null) {
    setFile(next);
    setPreview(null);
    setPicks(NO_PICKS);
    setApplied(null);
    setError(null);
    if (next === null && fileInput) fileInput.value = "";
  }

  function clearFile() {
    haptic("dismiss");
    selectFile(null);
  }

  async function downloadCurrent() {
    if (exporting()) return;
    setExporting(true);
    setError(null);
    try {
      const res = await authFetch(
        apiUrl(weddingPath(props.weddingId, `/export/${props.kind}.csv`)),
      );
      if (res.status === 401) return redirectToLogin();
      if (res.status === 429) throw new Error(TOO_MANY_DOWNLOADS);
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      downloadBlob(`cire-export-${props.kind}.csv`, await res.blob());
      haptic("commit");
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div
      ref={panel}
      class={[
        "flex flex-col gap-6",
        CLEAR_OF_SAVE_BAR,
        { [ROOM_FOR_THE_BAR]: Boolean(preview()?.withJoy) },
      ]}
    >
      <Show when={copy().title}>{(title) => <SectionIntro title={title()} />}</Show>

      <div class="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          onClick={() => downloadCsv(copy().templateFile, copy().buildTemplate())}
        >
          {copy().templateLabel}
        </Button>
        <Show when={props.canManage}>
          <Button
            variant="quiet"
            onClick={() => void downloadCurrent()}
            disabled={exporting()}
            aria-describedby={exportHintId}
          >
            {copy().exportLabel}
          </Button>
        </Show>
      </div>
      <Show when={props.canManage}>
        <p id={exportHintId} class="font-body text-text-muted text-ui-sm max-w-prose">
          {copy().exportHint}
        </p>
      </Show>

      <CsvFormatHelp kind={props.kind} />

      <form class="flex flex-col gap-4" onSubmit={handlePreview}>
        <div class="flex flex-col gap-1.5">
          <Field label={copy().fileName}>
            {(field) => (
              <FileInput
                {...field}
                accept=".csv,text/csv"
                ref={fileInput}
                onChange={(e) => selectFile(e.currentTarget.files?.[0] ?? null)}
              />
            )}
          </Field>
          <Show when={file()}>
            <span class="flex items-center gap-2 max-[20rem]:flex-wrap">
              <span class="text-text-muted text-ui-xs font-ui-mono">{file()?.name}</span>
              <Button variant="subtle" size="sm" type="button" onClick={clearFile}>
                Remove {copy().fileName}
              </Button>
            </span>
          </Show>
        </div>

        <Show when={file()}>
          <div aria-live="polite">
            <Notice tone="info" size="sm">
              {preview()?.withJoy ? WITHJOY_SCOPE_HINT : copy().scopeHint}
            </Notice>
          </div>
        </Show>

        <div class="flex flex-wrap items-center gap-3">
          <Button
            ref={(el: HTMLButtonElement) => (previewButton = el)}
            type="submit"
            variant="outline"
            disabled={file() === null}
            aria-disabled={busy() ? "true" : undefined}
          >
            {busy() ? "Working…" : "Preview"}
          </Button>
          <Show when={preview() || applied() || error()}>
            <Button variant="subtle" type="button" onClick={reset} disabled={busy()}>
              Reset
            </Button>
          </Show>
        </div>
      </form>

      <Show when={error()}>
        <Notice
          tone="danger"
          alert
          action={
            <Show when={error() === planFull()}>
              <PlanFullHelp look="line" />
            </Show>
          }
        >
          {error()}
        </Notice>
      </Show>

      <Show when={preview()}>
        {(p) => (
          <div class={DIFF_PREVIEW_CLASS} aria-busy={updating() ? "true" : undefined}>
            <h3 class="font-display text-gold-ink text-ui-md">Diff preview</h3>
            <Show when={p().scope !== undefined && p().scope !== props.kind}>
              <Notice tone="danger" alert>
                This change covers more than your {copy().noun} — the server reports a scope of “
                {p().scope}”. Check the counts below before applying; nothing is saved until you do.
              </Notice>
            </Show>
            <Show when={p().withJoy}>
              {(report) => (
                <WithJoyReport
                  report={report()}
                  picks={picks()}
                  onPick={setPicks}
                  onUpdate={() => void updatePreview()}
                  busy={busy()}
                  updating={updating()}
                  coveredBox={() => panel}
                  headingRef={(heading) => (reportHeading = heading)}
                />
              )}
            </Show>
            <PlanCounts
              plan={p().plan}
              invitationRemoves={p().invitationRemoves}
              eventsChanged={p().eventsChanged}
            />
            <Show when={p().plan.linkedTasks?.length}>
              <LinkedTasksChoice
                plan={p().plan}
                tasks={p().plan.linkedTasks ?? []}
                remove={removeLinked()}
                onChange={setRemoveLinked}
              />
            </Show>
            <Show when={p().plan.warnings.length > 0}>
              <ul class="text-text-muted text-ui-sm list-disc space-y-1 pl-5">
                <For each={p().plan.warnings}>{(w) => <li>{w}</li>}</For>
              </ul>
            </Show>
            <Show when={needsAttestation()}>
              <EmailAttestationCheck
                count={p().emailAttestations ?? 0}
                checked={attested()}
                onChange={setAttested}
                disabled={busy()}
              />
            </Show>
            <Show when={p().clears}>
              {(clears) => (
                <DeletionCheck
                  clears={clears()}
                  checked={deletionConfirmed()}
                  onChange={setDeletionConfirmed}
                  disabled={busy()}
                />
              )}
            </Show>
            <div class="flex flex-wrap items-center gap-3">
              <Button
                variant="primary"
                onClick={handleApply}
                disabled={waitsFor() !== null}
                aria-disabled={busy() ? "true" : undefined}
                aria-describedby={besideApply() !== null ? besideApplyId : undefined}
              >
                {busy() && !updating() ? "Applying…" : "Apply import"}
              </Button>
              <Show when={besideApply() !== null || longestBesideApply() !== null}>
                <div
                  class="font-body text-text-muted text-ui-sm holds-longest"
                  data-longest={longestBesideApply() ?? ""}
                >
                  <p id={besideApplyId}>{besideApply()}</p>
                </div>
              </Show>
            </div>
          </div>
        )}
      </Show>

      <Show when={applied()}>
        {(s) => (
          <Notice tone="success" alert>
            <div class="flex flex-col gap-2">
              <p class="font-display text-ui-md">Applied</p>
              <p class="text-text-muted text-ui-xs font-ui-mono">{s().changeId}</p>
              <p>
                events: +{s().eventsCreated} / ~{s().eventsUpdated} / -{s().eventsRemoved} ·
                households: +{s().familiesCreated} / ~{s().familiesUpdated ?? 0} / -
                {s().familiesRemoved} · guests: +{s().guestsCreated} / ~{s().guestsUpdated} / -
                {s().guestsRemoved}
                <Show when={s().guestsMoved > 0}> / {s().guestsMoved} moved</Show>
              </p>
            </div>
          </Notice>
        )}
      </Show>

      <ChangeHistory weddingId={props.weddingId} />
    </div>
  );
}

function KeyLegend() {
  return (
    <div class="text-ui-sm flex flex-wrap items-center gap-x-4 gap-y-1.5">
      <Eyebrow as="span">Key</Eyebrow>
      <span class="text-text-muted flex items-center gap-1.5">
        <ImportColumn required>Aa</ImportColumn> indicates mandatory fields
      </span>
      <span class="text-text-muted flex items-center gap-1.5">
        <ImportColumn>Aa</ImportColumn> indicates optional fields
      </span>
    </div>
  );
}

function FormattingTips(props: { children: JSX.Element }) {
  return (
    <Disclosure nested summary="Formatting tips">
      {props.children}
    </Disclosure>
  );
}

function StepBadge(props: { n: number }) {
  return (
    <span class="border-gold/50 text-gold-ink text-ui-sm font-ui-mono flex h-6 w-6 shrink-0 items-center justify-center rounded-full border">
      {props.n}
    </span>
  );
}

function MiniMatrix() {
  return (
    <div class="border-border/70 rounded-hair overflow-x-auto border">
      <table class="text-ui-xs font-ui-mono w-full border-collapse max-[20rem]:[&_:is(td,th)]:px-1">
        <thead>
          <tr class="bg-bg/50 text-gold-ink">
            <th class="px-2 py-1 text-left font-normal">Name</th>
            <th class="px-2 py-1 text-center font-normal">Ceremony</th>
            <th class="px-2 py-1 text-center font-normal">Reception</th>
          </tr>
        </thead>
        <tbody class="text-text-muted">
          <tr class="border-border/50 border-t">
            <td class="text-text px-2 py-1">Linh</td>
            <td class="text-gold-ink px-2 py-1 text-center">yes</td>
            <td class="text-gold-ink px-2 py-1 text-center">yes</td>
          </tr>
          <tr class="border-border/50 border-t">
            <td class="text-text px-2 py-1">Minh</td>
            <td class="text-gold-ink px-2 py-1 text-center">yes</td>
            <td class="px-2 py-1 text-center">—</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function StepCard(props: { n: number; title: string; children: JSX.Element }) {
  return (
    <li class={`${cardBoxClass({ nested: true })} flex flex-col gap-3 p-4`}>
      <div class="flex items-center gap-2.5">
        <StepBadge n={props.n} />
        <h3 class="font-display text-text text-ui-md">{props.title}</h3>
      </div>
      {props.children}
    </li>
  );
}

function EventsGuidance() {
  return (
    <div class="flex flex-col gap-3">
      <p class="text-text-muted text-ui-sm">One row per event.</p>
      <ul class="flex flex-wrap gap-1.5">
        <For each={EVENT_REQUIRED_HEADERS}>
          {(h) => (
            <li>
              <ImportColumn required>{h}</ImportColumn>
            </li>
          )}
        </For>
        <For each={EVENT_OPTIONAL_HEADERS}>
          {(h) => (
            <li>
              <ImportColumn>{h}</ImportColumn>
            </li>
          )}
        </For>
      </ul>

      <FormattingTips>
        <dl class="text-ui-sm flex flex-col gap-2.5">
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">Timestamps</dt>
            <dd class="text-text-muted">
              <ImportColumn required>Start</ImportColumn> and <ImportColumn>End</ImportColumn> as{" "}
              <span class="text-text font-ui-mono">YYYY-MM-DDTHH:MM</span> — e.g.{" "}
              <span class="text-text font-ui-mono">2026-11-14T15:00</span> is 3 pm on 14 Nov 2026.
              Give the LOCAL time; the <ImportColumn required>Timezone</ImportColumn> column says
              which clock it's on, so there's no UTC offset to work out. Leave{" "}
              <ImportColumn>End</ImportColumn> blank for an open-ended event — the invite shows just
              the start time.
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">Venue</dt>
            <dd class="text-text-muted">
              <ImportColumn>Location</ImportColumn> is the venue's name, shown above the{" "}
              <ImportColumn>Address</ImportColumn> on the invite. Without a{" "}
              <ImportColumn>Maps URL</ImportColumn>, the map searches for the address, or for the
              name when there is no address.
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">City and country</dt>
            <dd class="text-text-muted">
              <ImportColumn>City</ImportColumn> is the nearest town and{" "}
              <ImportColumn>Country</ImportColumn> its country, by name or two-letter code:{" "}
              <span class="text-text">India</span> or <span class="text-text">IN</span>. Fill in
              both, or leave both blank. They don't change the{" "}
              <ImportColumn required>Timezone</ImportColumn>, and guests don't see them.
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">Description</dt>
            <dd class="text-text-muted">
              Shown under About in the event's details. Line breaks are kept. A cell can't begin
              with <span class="text-text font-ui-mono">=</span>,{" "}
              <span class="text-text font-ui-mono">+</span>,{" "}
              <span class="text-text font-ui-mono">-</span> or{" "}
              <span class="text-text font-ui-mono">@</span>, so start a list with a word or a •.
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">Run of show</dt>
            <dd class="text-text-muted">
              <ImportColumn>Run of Show</ImportColumn> is one item per line in the cell: a 24-hour
              time, a space, then what happens — e.g.{" "}
              <span class="text-text font-ui-mono">15:30 Vows</span>. Times are the event's own{" "}
              <ImportColumn required>Timezone</ImportColumn>. Guests see the items in time order
              from the start, so a time earlier than <ImportColumn required>Start</ImportColumn>{" "}
              reads as after midnight. At most 40 items of 200 characters.
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">Getting there and guest policy</dt>
            <dd class="text-text-muted">
              <ImportColumn>Getting There</ImportColumn> is parking, transport and access, shown
              last in the event's details. <ImportColumn>Children</ImportColumn> is{" "}
              <span class="text-text">Adults only</span> or{" "}
              <span class="text-text">Children welcome</span>;{" "}
              <ImportColumn>Plus-Ones</ImportColumn> is <span class="text-text">By invitation</span>{" "}
              or <span class="text-text">Welcome</span>. Leave either blank to say nothing. Who may
              bring a plus-one is still set per guest, and the invite never tells a household
              without one that plus-ones are welcome. <ImportColumn>Guest Policy Note</ImportColumn>{" "}
              is any words to go with them.
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">Leaving a column out</dt>
            <dd class="text-text-muted">
              A sheet without a <ImportColumn>Location</ImportColumn>,{" "}
              <ImportColumn>Description</ImportColumn>, <ImportColumn>Run of Show</ImportColumn>,{" "}
              <ImportColumn>Getting There</ImportColumn>, <ImportColumn>Children</ImportColumn>,{" "}
              <ImportColumn>Plus-Ones</ImportColumn> or{" "}
              <ImportColumn>Guest Policy Note</ImportColumn> column leaves what each event already
              has. A blank cell in one clears it. <ImportColumn>City</ImportColumn> and{" "}
              <ImportColumn>Country</ImportColumn> are read together: a sheet needs both columns, or
              each event keeps the city it has.
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">Timezone</dt>
            <dd class="text-text-muted">
              An{" "}
              <a
                href="https://en.wikipedia.org/wiki/List_of_tz_database_time_zones"
                target="_blank"
                rel="noreferrer"
                class={proseLinkClass()}
              >
                IANA<span class="sr-only"> (opens in a new tab)</span>
              </a>{" "}
              name, e.g. <span class="text-text font-ui-mono">Australia/Sydney</span>.
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">URLs</dt>
            <dd class="text-text-muted">
              <ImportColumn>Pinterest URL</ImportColumn> and <ImportColumn>Maps URL</ImportColumn>{" "}
              as full links (e.g.{" "}
              <span class="text-text font-ui-mono">https://www.pinterest.com/...</span>).
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">Dress code palette</dt>
            <dd class="text-text-muted">
              <ImportColumn>Dress Code Palette</ImportColumn> as{" "}
              <span class="text-text font-ui-mono">DisplayName:#RGB</span>, e.g.{" "}
              <span class="text-text font-ui-mono">Blush:#f4c2c2</span>. Separate swatches with{" "}
              <span class="text-text font-ui-mono">|</span>.
            </dd>
          </div>
        </dl>
      </FormattingTips>
    </div>
  );
}

function GuestsGuidance() {
  return (
    <div class="flex flex-col gap-3">
      <p class="text-text-muted text-ui-sm">One row per guest.</p>
      <ul class="flex flex-wrap gap-1.5">
        <For each={GUEST_TEMPLATE_FIXED_HEADERS}>
          {(h) => (
            <li>
              <ImportColumn required>{h}</ImportColumn>
            </li>
          )}
        </For>
      </ul>
      <p class="text-text-muted text-ui-sm">
        Then <strong class="text-text">one column per event</strong>, named exactly after an event.
      </p>
      <p class="text-text-muted text-ui-sm">Optional:</p>
      <ul class="flex flex-wrap gap-1.5">
        <For each={GUEST_OPTIONAL_HEADERS}>
          {(h) => (
            <li>
              <ImportColumn>{h}</ImportColumn>
            </li>
          )}
        </For>
      </ul>
      <MiniMatrix />

      <FormattingTips>
        <dl class="text-ui-sm flex flex-col gap-2.5">
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">One row per guest</dt>
            <dd class="text-text-muted">Don't combine a couple onto one line.</dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">Group a household</dt>
            <dd class="text-text-muted">
              Repeat the same <ImportColumn required>Family Name</ImportColumn> to group guests —
              they claim &amp; RSVP together.
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">Event attendance</dt>
            <dd class="text-text-muted">
              Mark an invited guest's event column <span class="text-text font-ui-mono">yes</span>{" "}
              (or <span class="text-text font-ui-mono">true</span> /{" "}
              <span class="text-text font-ui-mono">1</span> /{" "}
              <span class="text-text font-ui-mono">x</span>); leave it{" "}
              <span class="text-text">blank</span> if not invited.
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">Guest Nickname (optional)</dt>
            <dd class="text-text-muted">
              When a code has just <strong class="text-text">one</strong> guest, their invite greets
              them by name (&ldquo;Dear Chi&rdquo;). Set a{" "}
              <ImportColumn>Guest Nickname</ImportColumn> to greet them by that instead of their
              first name. Ignored for multi-guest households (they're greeted as a family).
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-text">Guest Email (optional)</dt>
            <dd class="text-text-muted">
              The guest's own address, for wedding email. Add one only where the guest agreed:
              applying the sheet asks you to confirm it. Leave the column out and every address
              stays as it is; a blank cell removes one you added. An address a guest gave themselves
              on their invite is theirs, and a sheet never changes it.
            </dd>
          </div>
        </dl>
      </FormattingTips>
    </div>
  );
}

function CsvFormatHelp(props: { kind: ImportKind }) {
  const firstTime = !hasSeenImportHelp();
  const [touched, setTouched] = createSignal(false);

  onSettled(() => {
    if (firstTime) markImportHelpSeen();
  });

  return (
    <div class={["rounded-ui-lg", { "attention-glow": firstTime && !touched() }]}>
      <Disclosure
        open={firstTime}
        onSummaryClick={() => setTouched(true)}
        summary="How to structure your sheet — CSV format"
      >
        <ol class="auto-grid items-start [--auto-grid-min:17rem]">
          <StepCard n={1} title="New here?">
            <p class="text-text-muted text-ui-sm">
              Download the starter template above — it has the correct headers and example rows, so
              you can fill in your details and re-upload.
            </p>
            <Show when={props.kind === "guests"}>
              <p class="text-text-muted text-ui-sm">
                In the guests template, rename the{" "}
                <ImportColumn>{GUEST_TEMPLATE_EXAMPLE_EVENTS[0]}</ImportColumn> /{" "}
                <ImportColumn>{GUEST_TEMPLATE_EXAMPLE_EVENTS[1]}</ImportColumn> columns to your real
                event names.
              </p>
              <p class="text-text-muted text-ui-sm">
                <strong class="text-text">Coming from WithJoy?</strong> Upload WithJoy's template or
                its “Export All Guests” file as it is.
              </p>
            </Show>
          </StepCard>

          <StepCard n={2} title="Fill in your details">
            <p class="text-text-muted text-ui-sm">The key shows which fields are mandatory.</p>
            <KeyLegend />
            <Show when={props.kind === "events"} fallback={<GuestsGuidance />}>
              <EventsGuidance />
            </Show>
          </StepCard>

          <StepCard n={3} title="Upload & preview">
            <Show
              when={props.kind === "events"}
              fallback={
                <p class="text-text-muted text-ui-sm">
                  This sheet is authoritative for your guest list — households, guests, and who's
                  invited to what are reconciled to match it. Your events aren't touched.
                </p>
              }
            >
              <p class="text-text-muted text-ui-sm">
                This sheet is authoritative for your schedule — events are reconciled to match it.
                Your guest list isn't touched.
              </p>
            </Show>
            <Show when={props.kind === "guests"}>
              <p class="text-text-muted text-ui-sm">
                Adding a new event that guests need inviting to? Do{" "}
                <strong class="text-text">events first</strong>, then guests — each guest's event
                columns are matched to events that already exist, so the events sheet has to go in
                before the guests sheet.
              </p>
            </Show>
            <p class="text-text-muted text-ui-sm">
              <span class="text-text">Preview</span> shows a diff of what will change; nothing is
              saved until you <span class="text-text">Apply</span>.
            </p>
          </StepCard>
        </ol>
      </Disclosure>
    </div>
  );
}
