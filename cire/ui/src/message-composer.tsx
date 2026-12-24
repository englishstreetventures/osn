import { composeControl } from "@shared/ui/ui/control";
import { Field } from "@shared/ui/ui/field";
import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";

import Button from "./button";
import { createDraftKey } from "./lib/draft-key";

const MAX_HEIGHT = "7.5rem";

/**
 * Each look's padding and corner on the box, and its button's and the shown
 * wrapper's size: one 20px line plus the padding and the 1px edge is the
 * button's height.
 */
export const COMPOSER_LOOKS = {
  field: { box: "base:py-1.5", send: "h-8.5 w-8.5", shown: "base:w-8.5" },
  pill: { box: "base:py-1.75 base:[--ui-radius-field:18px]", send: "h-9 w-9", shown: "base:w-9" },
} as const;

export type ComposerSize = keyof typeof COMPOSER_LOOKS;

/** The look both portals' threads draw. `"pill"` moves both to the 36px pill. */
export const COMPOSER_SIZE: ComposerSize = "field";

const boxClass = (size: ComposerSize) =>
  `${composeControl("form", undefined, "ground", `base:px-3 ${COMPOSER_LOOKS[size].box}`)} base:block base:min-w-0 base:flex-1 base:leading-5 base:resize-none base:overflow-y-auto`;

const SEND_WRAP_BASE =
  "base:flex base:shrink-0 base:origin-center " +
  "base:transition-[width,margin-left,scale,opacity] " +
  "base:duration-[var(--dur-slow,var(--ui-dur-slow,320ms)),var(--dur-slow,var(--ui-dur-slow,320ms)),var(--dur-slow,var(--ui-dur-slow,320ms)),var(--dur-base,var(--ui-dur-base,200ms))] " +
  "base:ease-[var(--ease-spring,var(--ease-out,var(--ui-ease-out))),var(--ease-spring,var(--ease-out,var(--ui-ease-out))),var(--ease-spring,var(--ease-out,var(--ui-ease-out))),var(--ease-out,var(--ui-ease-out))]";

const SEND_WRAP_SHOWN =
  "base:ml-2 base:scale-100 base:opacity-100 base:overflow-visible base:[clip-path:inset(calc(-2px_-_2px))]";
const SEND_WRAP_HIDDEN = "base:w-0 base:ml-0 base:scale-40 base:opacity-0 base:overflow-hidden";

export interface MessageComposerProps {
  /**
   * Resolves when the message is sent: the box clears. Rejects: the words stay,
   * and the same words sent again come with the same `key`, for the API to store
   * them once.
   */
  onSend: (text: string, key: string) => Promise<void>;
  placeholder?: string;
  /** Shown under the box, which is marked invalid while it shows. */
  error?: string | null;
  /** The look; `COMPOSER_SIZE` unless given. */
  size?: ComposerSize;
}

function SendGlyph(): JSX.Element {
  return (
    <svg
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M10 15V5M5.5 9.5 10 5l4.5 4.5" />
    </svg>
  );
}

export default function MessageComposer(props: MessageComposerProps): JSX.Element {
  const [draft, setDraft] = createSignal("");
  const [sending, setSending] = createSignal(false);
  const draftKey = createDraftKey();
  let box: HTMLTextAreaElement | undefined;

  const ready = () => draft().trim() !== "";
  const look = () => COMPOSER_LOOKS[props.size ?? COMPOSER_SIZE];

  function fit(el: HTMLTextAreaElement) {
    el.style.height = "";
    if (el.value === "") return;
    const edge = el.offsetHeight - el.clientHeight;
    el.style.height = `min(${el.scrollHeight + edge}px, ${MAX_HEIGHT})`;
  }

  async function send() {
    const text = draft().trim();
    if (text === "" || sending()) return;
    setSending(true);
    try {
      await props.onSend(text, draftKey.keyFor(text));
      draftKey.sent();
      setDraft("");
      if (box) {
        box.value = "";
        fit(box);
      }
    } catch {
    } finally {
      setSending(false);
      box?.focus();
    }
  }

  return (
    <Field label="Reply" labelHidden errors={props.error ? [props.error] : undefined}>
      {(field) => (
        <div class="base:flex base:items-end">
          <textarea
            {...field}
            ref={box}
            name="reply"
            autocomplete="off"
            rows={1}
            maxlength={8000}
            class={boxClass(props.size ?? COMPOSER_SIZE)}
            placeholder={props.placeholder ?? "Write a reply…"}
            value={draft()}
            onInput={(event) => {
              setDraft(event.currentTarget.value);
              fit(event.currentTarget);
            }}
          />
          <span
            class={`${SEND_WRAP_BASE} ${ready() ? `${SEND_WRAP_SHOWN} ${look().shown}` : SEND_WRAP_HIDDEN}`}
          >
            <Button
              variant="primary"
              size="icon"
              aria-label="Send"
              class={look().send}
              disabled={!ready() || sending()}
              aria-busy={sending() ? "true" : undefined}
              aria-hidden={ready() ? undefined : "true"}
              tabindex={ready() ? undefined : "-1"}
              onClick={() => void send()}
            >
              <SendGlyph />
            </Button>
          </span>
        </div>
      )}
    </Field>
  );
}
