import Button from "@cire/ui/button";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { createSignal, createUniqueId, For, Show } from "solid-js";

import type { BudgetItemRow, BudgetSnapshot } from "../lib/budget-store";
import { ROW_FORM_CLASS } from "../lib/form-field";
import type { LineAction } from "../lib/line-panel";
import { formatMinor } from "../lib/money";
import { categoryLabel } from "../lib/service-categories";
import { haptic } from "../lib/touch-feedback";
import {
  lineFigures,
  type LinkableLines,
  OLDER_LINE_WORDS,
  type QuotesApart,
  quotesApart,
} from "../lib/vendor-budget";

const NEW_LINE = "new";

/** Two quotes that differ, both said, with the press that makes the line's theirs. */
export function QuoteDifference(props: {
  apart: QuotesApart;
  currency: string;
  /** Another write is out, so this one would not be sent. */
  busy?: boolean;
  /** Absent for a viewer. */
  onUse?: (line: BudgetItemRow, quotedMinor: number) => void;
}) {
  const money = (minor: number) => formatMinor(minor, props.currency, { wholeUnits: "exact" });
  const ours = () => {
    const { lines, ours: held } = props.apart;
    if (lines > 1) return `Their ${lines} lines come to ${money(held ?? 0)}.`;
    return held === null ? "This line has none." : `This line's is ${money(held)}.`;
  };
  return (
    <p class="text-text-muted text-ui-sm" data-testid="quote-difference">
      Their quote is {money(props.apart.theirs)}. {ours()}
      <Show when={props.onUse && props.apart.line}>
        {(line) => (
          <>
            {" "}
            <Button
              variant="link"
              type="button"
              aria-label={`Use ${money(props.apart.theirs)} as the quote for ${line().name}`}
              aria-disabled={props.busy ? "true" : undefined}
              onClick={() => {
                if (!props.busy) props.onUse?.(line(), props.apart.theirs);
              }}
            >
              Use {money(props.apart.theirs)}
            </Button>
          </>
        )}
      </Show>
    </p>
  );
}

/** A vendor's lines in their details, in the Budget's own figures, and where the
 *  two quotes differ. Draws nothing for a vendor with no line. */
export function VendorBudgetFigures(props: {
  quotedMinor: number | null;
  lines: BudgetItemRow[];
  snapshot: BudgetSnapshot;
  currency: string;
  busy: boolean;
  onUse?: (line: BudgetItemRow, quotedMinor: number) => void;
}) {
  return (
    <Show when={props.lines.length > 0}>
      <div class="flex flex-col gap-1">
        <For each={props.lines}>
          {(line) => (
            <p class="text-text-muted text-ui-sm wrap-anywhere" data-testid="vendor-budget-line">
              In the budget: {line.name} · {lineFigures(line, props.snapshot, props.currency)}
            </p>
          )}
        </For>
        <Show when={quotesApart(props.quotedMinor, props.lines)}>
          {(apart) => (
            <QuoteDifference
              apart={apart()}
              currency={props.currency}
              busy={props.busy}
              onUse={props.onUse}
            />
          )}
        </Show>
      </div>
    </Show>
  );
}

/**
 * Which budget line is this vendor's: one already there, or a new one. Nothing
 * is chosen when it opens, and nothing is sent until Save.
 */
export function LineChoice(props: {
  /** Why it is asked, read out with the list. */
  reason: string;
  lines: LinkableLines;
  /** "A new line" is one of the answers. */
  offersNew: boolean;
  /** A new line has to be named: the vendor has one already. */
  newNeedsName: boolean;
  /** It stands under Add to budget, so its Save is the second act. */
  second?: boolean;
  /** A write is out: nothing here can be sent. */
  busy: boolean;
  /** That write is this form's. */
  saving: boolean;
  /** Why the last one was refused. */
  refusal: string | null;
  onLink: (line: BudgetItemRow) => void;
  onNew: (name?: string) => void;
  onCancel: () => void;
}) {
  const [chosen, setChosen] = createSignal("");
  const [name, setName] = createSignal("");
  const [missing, setMissing] = createSignal<{ of: "line" | "name"; words: string } | null>(null);
  const names = () => chosen() === NEW_LINE && props.newNeedsName;
  const reasonId = createUniqueId();

  const missingOf = (field: "line" | "name") => {
    const now = missing();
    return now?.of === field ? [now.words] : [];
  };
  const refuse = (of: "line" | "name", words: string) => {
    haptic("reject");
    setMissing({ of, words });
  };
  const submit = (e: Event) => {
    e.preventDefault();
    if (props.busy) return;
    setMissing(null);
    if (chosen() === "") return refuse("line", "Choose a line, or Cancel.");
    if (chosen() === NEW_LINE) {
      if (!names()) return props.onNew();
      if (!name().trim()) return refuse("name", "A second line needs a name.");
      return props.onNew(name().trim());
    }
    const line = [...props.lines.alike, ...props.lines.other].find((it) => it.id === chosen());
    if (!line) return refuse("line", "That line is no longer free. Choose another.");
    props.onLink(line);
  };

  const options = (lines: BudgetItemRow[]) => (
    <For each={lines}>{(line) => <option value={line.id}>{line.name}</option>}</For>
  );
  return (
    <form onSubmit={submit} class="flex flex-col gap-3">
      <p id={reasonId} class="text-text-muted text-ui-sm max-w-prose">
        {props.reason}
      </p>
      <div class="flex flex-wrap items-start gap-3">
        <Field label="Budget line" errors={missingOf("line")} class="w-56">
          {(field) => (
            <Select
              {...field}
              aria-describedby={[field["aria-describedby"], reasonId].filter(Boolean).join(" ")}
              size="form-compact"
              class="grid-cols-1"
              value={chosen()}
              onChange={(e) => {
                setChosen(e.currentTarget.value);
                setMissing(null);
              }}
            >
              <option value="">Choose…</option>
              <Show when={props.lines.alike.length > 0}>
                <optgroup label={categoryLabel(props.lines.alike[0]!.category)}>
                  {options(props.lines.alike)}
                </optgroup>
              </Show>
              <Show when={props.lines.other.length > 0}>
                <optgroup label="Other services">{options(props.lines.other)}</optgroup>
              </Show>
              <Show when={props.offersNew}>
                <option value={NEW_LINE}>A new line</option>
              </Show>
            </Select>
          )}
        </Field>
        <Show when={names()}>
          <Field
            label="Name"
            hint="It starts with no quote."
            errors={missingOf("name")}
            class="w-56"
          >
            {(field) => (
              <Input
                {...field}
                size="form-compact"
                maxlength={200}
                value={name()}
                onInput={(e) => {
                  setName(e.currentTarget.value);
                  setMissing(null);
                }}
              />
            )}
          </Field>
        </Show>
      </div>
      <Show when={props.refusal}>
        {(refusal) => (
          <Notice size="inline" tone="danger" alert>
            {refusal()}
          </Notice>
        )}
      </Show>
      <div class="flex items-center gap-2 max-[20rem]:flex-wrap">
        <Button
          type="submit"
          variant={props.second ? "outline" : "primary"}
          size="sm"
          aria-disabled={props.busy ? "true" : undefined}
        >
          {props.saving ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="quiet" size="sm" onClick={() => props.onCancel()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * A vendor's budget, opened under their details: unlink a line, put them in the
 * budget, or say which line is theirs.
 */
export function VendorBudgetPanel(props: {
  vendorName: string;
  lines: BudgetItemRow[];
  linkable: LinkableLines;
  busy: boolean;
  /** Which of the panel's controls has a write out. */
  out: LineAction | null;
  refusal: string | null;
  /** The vendor's first line, made at one press. */
  onAdd: () => void;
  /** A new line, as the answer to the choice. */
  onNew: (name?: string) => void;
  onLink: (line: BudgetItemRow) => void;
  onUnlink: (line: BudgetItemRow) => void;
  onCancel: () => void;
}) {
  const addsAtOnce = () => props.lines.length === 0 && props.linkable.alike.length === 0;
  const choice = () => !addsAtOnce() || props.linkable.other.length > 0;
  return (
    <fieldset class={`${ROW_FORM_CLASS} m-0 flex-col border-y-0 border-r-0 py-0 pr-0`}>
      <legend class="sr-only">{props.vendorName} in the budget</legend>
      <For each={props.lines}>
        {(line) => (
          <div class="text-ui-sm flex flex-wrap items-center gap-2">
            <span class="text-text wrap-anywhere">{line.name}</span>
            <Button
              variant="link"
              type="button"
              aria-label={`Unlink ${line.name} from ${props.vendorName}`}
              aria-disabled={props.busy ? "true" : undefined}
              onClick={() => {
                if (!props.busy) props.onUnlink(line);
              }}
            >
              Unlink
            </Button>
          </div>
        )}
      </For>
      <Show when={addsAtOnce()}>
        <Button
          variant="primary"
          size="sm"
          type="button"
          aria-disabled={props.busy ? "true" : undefined}
          onClick={() => {
            if (!props.busy) props.onAdd();
          }}
        >
          {props.out === "add" ? "Adding…" : "Add to budget"}
        </Button>
      </Show>
      <Show when={choice()}>
        <LineChoice
          reason={
            addsAtOnce()
              ? "Or link a line you already have."
              : props.lines.length > 0
                ? "Link another line, or add one."
                : OLDER_LINE_WORDS
          }
          lines={props.linkable}
          offersNew={!addsAtOnce()}
          newNeedsName={props.lines.length > 0}
          second={addsAtOnce()}
          busy={props.busy}
          saving={props.out === "choose"}
          refusal={props.refusal}
          onLink={props.onLink}
          onNew={props.onNew}
          onCancel={props.onCancel}
        />
      </Show>
      <Show when={!choice() && props.refusal}>
        {(refusal) => (
          <Notice size="inline" tone="danger" alert>
            {refusal()}
          </Notice>
        )}
      </Show>
    </fieldset>
  );
}
