import type { ParentProps } from "solid-js";

import { HelpContext, type HelpPlace, HelpPlaceContext } from "../../src/lib/help";

/** The page a view under test is on, as `ModuleShell` gives it. */
export const HELP_PLACE: HelpPlace = {
  page: "host/guests/edit",
  weddingId: "wed_a",
  weddingName: "Anna & Ben",
};

/** A view under test with Help on, or off, and `ask` told what it is asked about. */
export function WithHelp(
  props: ParentProps<{ ask: (place: HelpPlace) => void; on?: boolean | null }>,
) {
  return (
    <HelpContext
      value={{
        on: () => (props.on === undefined ? true : props.on),
        ask: (place) => props.ask(place),
        warm: () => {},
      }}
    >
      <HelpPlaceContext value={() => HELP_PLACE}>{props.children}</HelpPlaceContext>
    </HelpContext>
  );
}
