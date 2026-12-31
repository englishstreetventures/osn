import Button from "@cire/ui/button";
import Card from "@cire/ui/card";
import type { SendOutcome } from "@cire/ui/help/help-form";
import type { NewSupportRequest } from "@cire/ui/lib/support-requests";
import { LEGAL_ENTITY } from "@shared/legal";
import type { JSX } from "@solidjs/web";
import { createSignal, createUniqueId, flush, lazy, Loading, onSettled, Show } from "solid-js";

import { type HelpPlace, helpPageWords } from "../lib/help-pages";
import HollowWait from "./HollowWait";
import { PANE_HEADING, PaneBody } from "./PaneParts";

const loadForm = () => import("@cire/ui/help/help-form");
const HelpForm = lazy(loadForm);

function Arrived(props: { onArrive: () => void; children: JSX.Element }) {
  onSettled(() => props.onArrive());
  return <>{props.children}</>;
}

/**
 * The way to ask for help from a view: a quiet button, and the form that takes
 * its place on the page when it is pressed.
 *
 * What the form is about is the view it was opened on, even if the vendor looks
 * at another meanwhile. The words stay through a close and through a change of
 * view; after a request is sent, the next opening starts afresh.
 */
export default function HelpAsk(props: {
  label: string;
  /** What a press asks about. */
  place: HelpPlace;
  /** `foot` ends a view, under a hairline. `row` sits in a heading's row, and its form takes the row under it. */
  look?: "foot" | "row";
  /** Whether to offer the button. A form already open stays, since it may hold the vendor's words. */
  offered?: boolean;
  send: (request: NewSupportRequest) => Promise<SendOutcome>;
}) {
  const headingId = createUniqueId();
  const [asked, setAsked] = createSignal<HelpPlace | null>(null);
  const [open, setOpen] = createSignal(false);
  const [round, setRound] = createSignal(1);
  let heading: HTMLHeadingElement | undefined;
  let button: HTMLButtonElement | undefined;
  let panel: HTMLElement | undefined;
  let isSent = false;

  const warm = () => void loadForm().catch(() => {});

  const intoView = () => {
    if (open()) panel?.scrollIntoView?.({ block: "nearest" });
  };

  function show() {
    if (isSent) {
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
    setOpen(false);
    flush();
    button?.focus();
  }

  async function send(
    place: HelpPlace,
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
      class={props.look === "row" ? "contents" : "border-border mt-10 border-t pt-4"}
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
            <Card>
              <div class="flex items-start justify-between gap-4 max-[20rem]:flex-wrap">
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
              </div>
              <Loading
                fallback={
                  <HollowWait says="Loading the form…">
                    <PaneBody view="enquiry" />
                  </HollowWait>
                }
              >
                <Show when={round()} keyed>
                  {(_round) => (
                    <Arrived onArrive={intoView}>
                      <HelpForm
                        about={
                          place().page === "vendor/help"
                            ? undefined
                            : { page: helpPageWords(place().page), subject: place().name }
                        }
                        onRemoveAbout={() => {}}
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
