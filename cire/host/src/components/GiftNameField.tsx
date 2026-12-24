import Button from "@cire/ui/button";
import Reveal from "@cire/ui/reveal";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { flush } from "solid-js";

/**
 * A gift's name, and under it the title of the page the gift links to, offered
 * as a button while the name is empty. Nothing is filled in without the press:
 * a page's title is often wrong as a gift's name, so an empty field that says
 * so beats one that looks done.
 *
 * The title is text from a page nobody here wrote, so it is only ever drawn as
 * a text node, and it wraps rather than being cut: what is read is exactly what
 * the press puts in the field.
 */
export default function GiftNameField(props: {
  label: string;
  /** The inline editor's narrower box, in place of the add form's. */
  compact?: boolean;
  value: string;
  placeholder?: string;
  /** The page's title, when there is one to offer for the link typed now. */
  offer: string | null;
  onInput: (value: string) => void;
  /** Called as the host leaves the field, whatever it holds. */
  onLeave: () => void;
}) {
  let input: HTMLInputElement | undefined;
  const offered = () => (props.value.trim() === "" ? props.offer : null);

  const take = () => {
    const title = offered();
    if (title === null) return;
    props.onInput(title);
    flush();
    input?.focus();
    input?.setSelectionRange(title.length, title.length);
  };

  return (
    <div class="relative flex min-w-60 flex-1 flex-col max-[20rem]:min-w-[min(100%,15rem)]">
      <Field label={props.label}>
        {(field) => (
          <Input
            {...field}
            ref={input}
            size={props.compact ? "form-compact" : "form"}
            value={props.value}
            onInput={(e) => props.onInput(e.currentTarget.value)}
            onBlur={() => props.onLeave()}
            placeholder={props.placeholder}
          />
        )}
      </Field>
      <span aria-live="polite" class="sr-only">
        {offered() === null
          ? ""
          : `The page’s title is “${offered()}”. A button under the name uses it.`}
      </span>
      <Reveal when={offered() !== null}>
        <Button
          variant="tile"
          size="sm"
          class="mt-2 w-full justify-start text-left whitespace-normal"
          onClick={take}
        >
          <span class="flex min-w-0 flex-col gap-0.5">
            <span class="text-text-muted text-ui-xs font-normal">Use the page’s title</span>{" "}
            <span class="text-text text-ui-sm leading-ui-snug wrap-anywhere">{offered()}</span>
          </span>
        </Button>
      </Reveal>
    </div>
  );
}
