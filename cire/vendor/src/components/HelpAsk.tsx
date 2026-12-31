import Button from "@cire/ui/button";
import Card from "@cire/ui/card";
import type { SendOutcome } from "@cire/ui/help/help-form";
import { HelpFormOutline, HelpWait } from "@cire/ui/help/help-outline";
import lazyPart from "@cire/ui/lazy-part";
import type { NewSupportRequest } from "@cire/ui/lib/support-requests";
import { LEGAL_ENTITY } from "@shared/legal";
import type { JSX } from "@solidjs/web";
import { createSignal, createUniqueId, flush, Loading, onSettled, Show } from "solid-js";

import { HELP_PAGE, type VendorHelpPlace } from "../lib/help";
import { helpPageWords } from "../lib/help-words";
import type { ListingNames } from "../lib/listing-names";
import { PANE_HEADING } from "./PaneParts";

const HelpForm = lazyPart(() => import("@cire/ui/help/help-form"), {
  what: "The Help form",
  size: "sm",
  supportEmail: LEGAL_ENTITY.supportEmail,
});

/** A control that takes focus under it stops clear of the top bar, which sticks to the window. */
export const CLEAR_OF_TOP_BAR =
  "[&_:is(button,input,textarea,a,[tabindex])]:scroll-mt-20 [&_:is(button,input,textarea,a,[tabindex])]:scroll-mb-4";

function Arrived(props: { onArrive: () => void; children: JSX.Element }) {
  onSettled(() => props.onArrive());
  return <>{props.children}</>;
}

/**
 * The way to ask for help from a view: a quiet button, and the form that takes
 * its place on the page when it is pressed. Each opening puts focus on the
 * form's heading, and a close gives it back to the button.
 *
 * What the form is about is the view it was opened on, even if the vendor looks
 * at another meanwhile. The words stay through a close and through a change of
 * view. Once a request is sent and the form has been closed on its reference,
 * the next opening starts afresh; one that is sent after a close shows its
 * reference on the next opening.
 */
export default function HelpAsk(props: {
  label: string;
  /** What a press asks about. */
  place: VendorHelpPlace;
  /** The names the form shows an organisation's listing by. */
  names?: ListingNames;
  /** `foot` ends a view, under a hairline. `row` sits in a heading's row, and its form takes the row under it. */
  look?: "foot" | "row";
  /** Whether to offer the button. A form already open stays, since it may hold the vendor's words. */
  offered?: boolean;
  send: (request: NewSupportRequest) => Promise<SendOutcome>;
}) {
  const headingId = createUniqueId();
  const [asked, setAsked] = createSignal<VendorHelpPlace | null>(null);
  const [open, setOpen] = createSignal(false);
  const [round, setRound] = createSignal(1);
  let heading: HTMLHeadingElement | undefined;
  let button: HTMLButtonElement | undefined;
  let panel: HTMLElement | undefined;
  let isSent = false;
  let isDone = false;

  function warm() {
    HelpForm.warm();
    const { orgId } = props.place;
    if (orgId !== undefined) props.names?.want(orgId);
  }

  const intoView = () => {
    if (open()) panel?.scrollIntoView?.({ block: "nearest" });
  };

  function show() {
    warm();
    if (isDone) {
      isDone = false;
      isSent = false;
      setRound((n) => n + 1);
    }
    setAsked(props.place);
    setOpen(true);
    flush();
    heading?.focus({ preventScroll: true });
    intoView();
  }

  function close() {
    isDone = isSent;
    setOpen(false);
    flush();
    button?.focus();
  }

  const about = ({ page, orgId }: VendorHelpPlace) =>
    page === HELP_PAGE
      ? undefined
      : {
          page: helpPageWords(page),
          subject: orgId === undefined ? undefined : props.names?.nameOf(orgId),
          subjectId: orgId,
        };

  async function send(
    place: VendorHelpPlace,
    message: { text: string; replyTo: string | undefined; withAbout: boolean },
  ) {
    const { page, orgId } = place;
    const outcome = await props.send({
      text: message.text,
      replyTo: message.replyTo,
      about: message.withAbout ? { page, orgId } : undefined,
    });
    isSent = outcome.ok;
    return outcome;
  }

  return (
    <div
      hidden={props.offered === false && !open()}
      class={
        props.look === "row"
          ? "contents print:hidden"
          : `border-border mt-10 border-t pt-4 print:hidden ${CLEAR_OF_TOP_BAR}`
      }
    >
      <Show when={!open()}>
        <Button
          ref={(el: HTMLButtonElement) => {
            button = el;
          }}
          variant={props.look === "row" ? "primary" : "quiet"}
          size="sm"
          onPointerEnter={warm}
          onFocus={warm}
          onClick={show}
        >
          {props.label}
        </Button>
      </Show>
      <Show when={asked()}>
        {(place) => (
          <section
            ref={(el) => {
              panel = el;
            }}
            aria-labelledby={headingId}
            hidden={!open()}
            class={`panel-in w-full scroll-mt-20 scroll-mb-4 ${props.look === "row" ? "basis-full" : "max-w-xl"}`}
          >
            <Card class="gap-5">
              <header class="flex items-start justify-between gap-4 max-[20rem]:flex-wrap">
                <h2
                  ref={(el) => {
                    heading = el;
                  }}
                  id={headingId}
                  tabindex="-1"
                  class={`${PANE_HEADING} rounded-ui-sm`}
                >
                  Ask for help
                </h2>
                <Button variant="quiet" size="sm" class="shrink-0" onClick={close}>
                  Close
                </Button>
              </header>
              <Loading
                fallback={
                  <HelpWait says="Loading the form…">
                    <HelpFormOutline />
                  </HelpWait>
                }
              >
                <Show when={round()} keyed>
                  {(_round) => (
                    <Arrived onArrive={intoView}>
                      <HelpForm
                        about={about(place())}
                        address="optional"
                        supportEmail={LEGAL_ENTITY.supportEmail}
                        onSend={(message) => send(place(), message)}
                      />
                    </Arrived>
                  )}
                </Show>
              </Loading>
            </Card>
          </section>
        )}
      </Show>
    </div>
  );
}
