import { createSignal, onSettled, Show, untrack } from "solid-js";

import ConfirmOwner from "../ConfirmOwner";
import HandleSearch from "../HandleSearch";
import {
  createSave,
  focusField,
  Foot,
  GoOn,
  PAGE_CLASS,
  Question,
  type SetupPageProps,
  Skip,
} from "./page-parts";
import { splitTitle } from "./setup-flow";

const LONGEST_ON_BUTTON = 20;

/** Page 2: the partner's handle. They are an owner at once, so it asks first. */
export default function PartnerPage(props: SetupPageProps) {
  const session = untrack(() => props.session);
  const save = createSave();
  const [handle, setHandle] = createSignal(session.drafts.partner ?? "");
  const [wrong, setWrong] = createSignal<string | null>(null);
  const [asking, setAsking] = createSignal<string | null>(null);

  const name = () => splitTitle(session.wedding()?.displayName ?? "")?.[1];
  const added = session.partner;
  const errors = () => {
    const message = wrong();
    return message ? [message] : undefined;
  };
  const addLabel = () => {
    const called = name();
    return `Add ${called && called.length <= LONGEST_ON_BUTTON ? called : "your partner"}`;
  };

  onSettled(() => {
    void session.readPartner();
  });

  function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
    event.preventDefault();
    if (save.busy()) return;
    if (added()) {
      void save.run("go", () => session.goOn());
      return;
    }
    const typed = handle().trim().replace(/^@+/, "");
    if (typed === "") {
      setWrong("Enter a Musubi handle, like @alice.");
      focusField(event.currentTarget, "musubiHandle");
      return;
    }
    setAsking(typed);
  }

  function add(typed: string) {
    setAsking(null);
    void save.run("go", () =>
      session.goOn(async () => {
        const refused = await session.addPartner(typed);
        if (refused === null) return null;
        setWrong(refused);
        return "stay";
      }),
    );
  }

  return (
    <>
      <form class={PAGE_CLASS} novalidate onSubmit={submit}>
        <Question session={session} heading="Planning together?">
          <Show
            when={added()}
            fallback={
              <>
                <p>
                  Add {name() ?? "your partner"} as an owner, able to do everything you can and to
                  finish this setup too.
                </p>
                <p>
                  {name() ?? "Your partner"} needs a Musubi account. If there isn’t one yet, skip
                  this and add {name() ?? "your partner"} later from Settings.
                </p>
              </>
            }
          >
            {(seated) => (
              <p>
                @{seated()} is an owner of this wedding, and can finish this setup too. You can
                change that later in Settings.
              </p>
            )}
          </Show>
        </Question>
        <Show when={!added()}>
          <HandleSearch
            label={`${name() ?? "Your partner"}’s Musubi handle`}
            value={handle()}
            onValue={(value) => {
              session.drafts.partner = value;
              setHandle(value);
              setWrong(null);
            }}
            errors={errors()}
          />
        </Show>
        <Foot error={save.error()}>
          <GoOn
            busy={save.busy() === "go"}
            label={added() ? "Continue" : addLabel()}
            busyLabel={added() ? undefined : "Adding…"}
          />
          <Show when={!added()}>
            <Skip
              session={session}
              busy={save.busy() === "skip"}
              onPress={() => void save.run("skip", () => session.goOn())}
            >
              Skip for now
            </Skip>
          </Show>
        </Foot>
      </form>
      <ConfirmOwner handle={asking()} onConfirm={add} onCancel={() => setAsking(null)} />
    </>
  );
}
