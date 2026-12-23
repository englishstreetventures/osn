import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

import { formatMinor } from "../../lib/money";
import { placeInSentence } from "../../lib/place-words";
import { TIER_LABEL } from "../../lib/tiers";
import { formatMonth } from "../../lib/wedding-month";
import type { Desk } from "./scene/desk";
import { timeToGo } from "./scene/months";
import { splitTitle } from "./setup-flow";
import type { SetupSession } from "./setup-session";

const count = (n: number): string => n.toLocaleString("en-AU");

const Unseen = (props: { children: JSX.Element }) => <li class="sr-only">{props.children}</li>;

/**
 * What has been answered so far, in words. What the picture shows as well is
 * said only to a screen reader; the rest is printed, under the invitation in a
 * wide window and beside the step in a narrow one.
 */
export default function SetupFacts(props: { session: SetupSession; desk: Desk }) {
  const profile = () => props.session.profile();
  const isOn = (page: ReturnType<Desk["page"]>) => props.desk.page() === page;
  const title = () => props.session.wedding()?.displayName;
  const partner = () => {
    const handle = props.session.partner();
    return handle && (splitTitle(title() ?? "")?.[1] ?? `@${handle}`);
  };
  const month = () => (props.desk.isAt("month") ? props.desk.month() : null);
  return (
    <ul
      aria-label="Your wedding so far"
      class="sc-facts font-body text-text text-ui-sm leading-ui-snug flex-wrap"
      data-wide={isOn("plan") ? "" : undefined}
    >
      <Show when={title()}>{(words) => <Unseen>{words()}</Unseen>}</Show>
      <Show when={!isOn("country") && props.desk.isAt("month") && props.desk.country()}>
        {(country) => <Unseen>Based in {placeInSentence(country())}</Unseen>}
      </Show>
      <Show when={month()}>
        {(at) => (
          <Unseen>
            {[formatMonth(at()), timeToGo(at(), props.desk.now())].filter(Boolean).join(", ")}
          </Unseen>
        )}
      </Show>
      <Show when={!isOn("partner") && partner()}>
        {(name) => <li>{name()} is an owner too</li>}
      </Show>
      <Show when={!isOn("size") && profile()?.guestCountEstimate}>
        {(guests) => <li class="sc-own">About {count(guests())} guests</li>}
      </Show>
      <Show when={!isOn("size") && profile()?.budgetTotalMinor}>
        {(minor) => (
          <li class="sc-own">
            {formatMinor(minor(), profile()!.currency, { wholeUnits: true })} budget
          </li>
        )}
      </Show>
      <Show when={isOn("plan") && props.desk.tier() !== "ivory"}>
        <li class="sc-own">{TIER_LABEL[props.desk.tier()]} plan</li>
      </Show>
    </ul>
  );
}
