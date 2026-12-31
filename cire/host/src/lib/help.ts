import type { SupportPlace } from "@cire/ui/lib/support-requests";
import { type Accessor, createContext, useContext } from "solid-js";

import type { Module } from "./dashboard-route";

/** What a request for help is about: a page, and the wedding it was open on. */
export interface HostHelpPlace extends Pick<SupportPlace, "page" | "weddingId" | "reason"> {
  readonly weddingName?: string | undefined;
}

export interface HostHelp {
  /** Whether support answers here. `null` until it is known. Draw Help only when it is `true`. */
  readonly on: Accessor<boolean | null>;
  /** Opens the form over the page, about `place`. */
  readonly ask: (place: HostHelpPlace) => void;
  /** Fetches the form's code before it is asked for. */
  readonly warm: () => void;
}

/** The portal's Help. With no provider, as in a view rendered on its own, it is closed. */
export const HelpContext = createContext<HostHelp>({
  on: () => null,
  ask: () => {},
  warm: () => {},
});

export const useHelp = (): HostHelp => useContext(HelpContext);

/** The page the views under it are on, and its wedding. */
export const HelpPlaceContext = createContext<Accessor<HostHelpPlace | null>>(() => null);

export const useHelpPlace = (): Accessor<HostHelpPlace | null> => useContext(HelpPlaceContext);

/** The key support knows a page by. */
export const helpPageKey = (module: Module, sub: string): string => `host/${module}/${sub}`;

/** The key of a request about no page. */
export const HELP_PAGE = "host/help";
