import Button from "@cire/ui/button";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { createSignal, For, Show } from "solid-js";

import type { BudgetItemRow, BudgetSnapshot } from "../lib/budget-store";
import { ROW_FORM_CLASS } from "../lib/form-field";
import { formatMinor } from "../lib/money";
import { categoryLabel } from "../lib/service-categories";
import { haptic } from "../lib/touch-feedback";
import { lineFigures, type LinkableLines, type QuoteGap, quoteGap } from "../lib/vendor-budget";

const NEW_LINE = "new";

/** Two quotes that differ, both said, with the press that makes the line's theirs. */
export function QuoteDifference(props: {
  gap: QuoteGap;
  currency: string;
  /** Absent for a viewer. */
  onUse?: (line: BudgetItemRow, quotedMinor: number) => void;
}) {
  const money = (minor: number) => formatMinor(minor, props.currency);
  const ours = () => {
    const { lines, ours: held } = props.gap;
    if (lines > 1) return `Their ${lines} lines come to ${money(held ?? 0)}.`;
    return held === null ? "This line has none." : `This line's is ${money(held)}.`;
  };
  return (
    <p class="text-text-muted text-ui-sm" data-testid="quote-difference">
      Their quote is {money(props.gap.theirs)}. {ours()}
      <Show when={props.onUse && props.gap.line}>
        {(line) => (
          <>
            {" "}
            <Button
              variant="link"
              type="button"
              aria-label={`Use ${money(props.gap.theirs)} as the quote for ${line().name}`}
              onClick={() => props.onUse?.(line(), props.gap.theirs)}
            >
              Use {money(props.gap.theirs)}
            </Button>
          </>
        )}
      </Show>
    </p>
  );
}

/** A vendor's lines under their row, in the Budget's own figures, and where the
 *  two quotes differ. Draws nothing for a vendor with no line. */
export function VendorBudgetFigures(props: {
  quotedMinor: number | null;
  lines: BudgetItemRow[];
  snapshot: BudgetSnapshot;
  currency: string;
  onUse?: (line: BudgetItemRow, quotedMinor: number) => void;
}) {
  return (
    <Show when={props.lines.length > 0}>
      <div class="mt-2 flex flex-col gap-1">
        <For each={props.lines}>
          {(line) => (
            <p class="text-text-muted text-ui-sm wrap-anywhere" data-testid="vendor-budget-line">
              In the budget: {line.name} · {lineFigures(line, props.snapshot, props.currency)}
            </p>
          )}
        </For>
        <Show when={quoteGap(props.quotedMinor, props.lines)}>
          {(gap) => <QuoteDifference gap={gap()} currency={props.currency} onUse={props.onUse} />}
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
  lines: LinkableLines;
  /** "A new line" is one of the answers. */
  offersNew: boolean;
  /** A new line has to be named: the vendor has one already. */
  newNeedsName: boolean;
  saving: boolean;
  onLink: (line: BudgetItemRow) => void;
  onNew: (name?: string) => void;
  onCancel: () => void;
}) {
  const [chosen, setChosen] = createSignal("");
  const [name, setName] = createSignal("");
  const [missing, setMissing] = createSignal<string | null>(null);
  const names = () => chosen() === NEW_LINE && props.newNeedsName;

  const refuse = (message: string) => {
    haptic("reject");
    setMissing(message);
  };
  const submit = (e: Event) => {
    e.preventDefault();
    if (props.saving) return;
    setMissing(null);
    if (chosen() === "") return refuse("Choose a line, or Cancel.");
    if (chosen() === NEW_LINE) {
      if (!names()) return props.onNew();
      if (!name().trim()) return refuse("A second line needs a name.");
      return props.onNew(name().trim());
    }
    const line = [...props.lines.alike, ...props.lines.other].find((it) => it.id === chosen());
    if (!line) return refuse("That line is no longer free. Choose another.");
    props.onLink(line);
  };

  const options = (lines: BudgetItemRow[]) => (
    <For each={lines}>{(line) => <option value={line.id}>{line.name}</option>}</For>
  );
  return (
    <form onSubmit={submit} class="flex flex-wrap items-start gap-3">
      <Field label="Budget line" class="w-56">
        {(field) => (
          <Select
            {...field}
            size="form-compact"
            class="grid-cols-1"
            value={chosen()}
            onChange={(e) => setChosen(e.currentTarget.value)}
          >
            <option value="">Choose…</option>
            <Show when={props.lines.alike.length > 0}>
              <optgroup label={categoryLabel(props.lines.alike[0]!.category)}>
                {options(props.lines.alike)}
              </optgroup>
            </Show>
            <Show when={props.lines.other.length > 0}>
              <optgroup label="Other categories">{options(props.lines.other)}</optgroup>
            </Show>
            <Show when={props.offersNew}>
              <option value={NEW_LINE}>A new line</option>
            </Show>
          </Select>
        )}
      </Field>
      <Show when={names()}>
        <Field label="Name" hint="It starts with no quote." class="w-56">
          {(field) => (
            <Input
              {...field}
              size="form-compact"
              maxlength={200}
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
            />
          )}
        </Field>
      </Show>
      <Show when={missing()}>
        {(message) => (
          <Notice size="inline" tone="danger" alert class="w-full">
            {message()}
          </Notice>
        )}
      </Show>
      <div class="flex w-full items-center gap-2">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          aria-disabled={props.saving ? "true" : undefined}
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
 * A vendor's budget, opened under their row: unlink a line, put them in the
 * budget, or say which line is theirs.
 */
export function VendorBudgetPanel(props: {
  vendorName: string;
  lines: BudgetItemRow[];
  linkable: LinkableLines;
  saving: boolean;
  refusal: string | null;
  onAdd: (name?: string) => void;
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
              aria-disabled={props.saving ? "true" : undefined}
              onClick={() => {
                if (!props.saving) props.onUnlink(line);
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
          aria-disabled={props.saving ? "true" : undefined}
          onClick={() => {
            if (!props.saving) props.onAdd();
          }}
        >
          {props.saving ? "Adding…" : "Add to budget"}
        </Button>
      </Show>
      <Show when={choice()}>
        <p class="text-text-muted text-ui-sm max-w-prose">
          <Show
            when={addsAtOnce()}
            fallback={
              props.lines.length > 0
                ? "Link another line, or add one."
                : "Your budget has a line this could be. Choose it, or add a new one."
            }
          >
            Or link a line you already have.
          </Show>
        </p>
        <LineChoice
          lines={props.linkable}
          offersNew={!addsAtOnce()}
          newNeedsName={props.lines.length > 0}
          saving={props.saving}
          onLink={props.onLink}
          onNew={props.onAdd}
          onCancel={props.onCancel}
        />
      </Show>
      <Show when={props.refusal}>
        {(refusal) => (
          <Notice size="inline" tone="danger" alert>
            {refusal()}
          </Notice>
        )}
      </Show>
    </fieldset>
  );
}
