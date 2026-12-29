import { useAuth } from "@shared/rp-auth/solid";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { createEffect, createSignal, onSettled, Show, untrack } from "solid-js";

import { clearNamePrefill, readNamePrefill, tidyName } from "../../lib/name-prefill";
import { CIRE_WEB_URL } from "../../lib/osn";
import { MAX_DISPLAY_NAME } from "../../lib/wedding-summary";
import {
  createSave,
  focusField,
  Foot,
  GoOn,
  PAGE_CLASS,
  Question,
  type SetupPageProps,
} from "./page-parts";
import { joinTitle, splitTitle } from "./setup-flow";

const MAX_NAME = 58;

const MISSING = {
  first: "Enter your name.",
  second: "Enter your partner’s name.",
  whole: "Give the wedding a name.",
} as const;

type NameField = keyof typeof MISSING;

function fieldsOf(title: string) {
  const pair = splitTitle(title);
  return pair
    ? { first: pair[0], second: pair[1], whole: null }
    : { first: "", second: "", whole: title };
}

/** Page 1: the two names, which make the wedding, its title and its invite link. */
export default function NamesPage(props: SetupPageProps) {
  const { session: account } = useAuth();
  const session = untrack(() => props.session);
  const made = untrack(session.wedding);
  const arrivedWith = made ? null : readNamePrefill(window.location.search, MAX_DISPLAY_NAME);
  const title = made?.displayName ?? arrivedWith;
  const save = createSave();
  const [names, setNames] = createSignal(
    session.drafts.names ??
      (title === null
        ? {
            first: tidyName(untrack(account)?.displayName ?? "", MAX_NAME) ?? "",
            second: "",
            whole: null,
          }
        : fieldsOf(title)),
  );
  createEffect(names, (now) => session.tell({ names: now }));
  const [missing, setMissing] = createSignal<NameField | null>(null);
  const errorsAt = (field: NameField) => (missing() === field ? [MISSING[field]] : undefined);

  onSettled(() => {
    if (arrivedWith === null) return;
    history.replaceState(history.state, "", clearNamePrefill(new URL(window.location.href)));
  });

  const type = (field: NameField) => (event: { currentTarget: HTMLInputElement }) => {
    const typed = { ...names(), [field]: event.currentTarget.value };
    session.drafts.names = typed;
    setNames(typed);
    setMissing(null);
  };

  function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
    event.preventDefault();
    const { first, second, whole } = names();
    const asked: [NameField, string][] =
      whole === null
        ? [
            ["first", first],
            ["second", second],
          ]
        : [["whole", whole]];
    const empty = asked.find(([, value]) => value.trim() === "")?.[0] ?? null;
    setMissing(empty);
    if (empty) {
      focusField(event.currentTarget, empty);
      return;
    }
    const displayName = whole === null ? joinTitle(first, second) : whole.trim();
    void save.run("go", () => {
      if (!made) return session.create(displayName);
      const answers = session.changed({ displayName }, { displayName: made.displayName });
      return session.goOn(() => session.saveAny(answers));
    });
  }

  return (
    <form class={PAGE_CLASS} novalidate onSubmit={submit}>
      <Question session={session} heading="Whose wedding is it?">
        <Show
          when={made}
          fallback={
            <p>
              Guests see these names on the invite, and your invite link is made from them. You can
              change the names later, but the link never changes.
            </p>
          }
        >
          {(wedding) => (
            <p>
              Guests see these names on the invite. Your invite link stays the same if you change
              them:{" "}
              <span class="text-text wrap-anywhere">
                {`${CIRE_WEB_URL}/cire/invite?slug=${encodeURIComponent(wedding().slug)}`}
              </span>
            </p>
          )}
        </Show>
      </Question>
      <Show
        when={names().whole === null}
        fallback={
          <Field label="Wedding name" errors={errorsAt("whole")}>
            {(field) => (
              <Input
                size="form"
                {...field}
                name="whole"
                maxlength={MAX_DISPLAY_NAME}
                autocomplete="off"
                value={names().whole ?? ""}
                onInput={type("whole")}
              />
            )}
          </Field>
        }
      >
        <div class="auto-grid items-start gap-4 [--auto-grid-min:12rem]">
          <Field label="Your name" errors={errorsAt("first")}>
            {(field) => (
              <Input
                size="form"
                {...field}
                name="first"
                maxlength={MAX_NAME}
                autocomplete="given-name"
                value={names().first}
                onInput={type("first")}
              />
            )}
          </Field>
          <Field label="Your partner’s name" errors={errorsAt("second")}>
            {(field) => (
              <Input
                size="form"
                {...field}
                name="second"
                maxlength={MAX_NAME}
                autocomplete="off"
                value={names().second}
                onInput={type("second")}
              />
            )}
          </Field>
        </div>
      </Show>
      <Foot error={save.error()}>
        <GoOn busy={save.busy() !== null} label="Continue" />
      </Foot>
    </form>
  );
}
