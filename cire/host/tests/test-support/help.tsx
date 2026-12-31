import type { ParentProps } from "solid-js";

import { HelpContext, type HostHelpPlace, HelpPlaceContext } from "../../src/lib/help";

/** The page a view under test is on, as `ModuleShell` gives it. */
export const HELP_PLACE: HostHelpPlace = {
  page: "host/guests/edit",
  weddingId: "wed_a",
  weddingName: "Anna & Ben",
};

/** A view under test with Help on, or off, and `ask` told what it is asked about. */
export function WithHelp(
  props: ParentProps<{
    ask: (place: HostHelpPlace) => void;
    on?: boolean | null;
    warm?: () => void;
  }>,
) {
  return (
    <HelpContext
      value={{
        on: () => (props.on === undefined ? true : props.on),
        ask: (place) => props.ask(place),
        warm: () => props.warm?.(),
      }}
    >
      <HelpPlaceContext value={() => HELP_PLACE}>{props.children}</HelpPlaceContext>
    </HelpContext>
  );
}
