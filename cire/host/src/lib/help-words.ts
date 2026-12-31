import { isModule, isSubOf } from "./dashboard-route";
import type { MODULE_SUBS, Module } from "./dashboard-route";
import { HELP_PAGE } from "./help";
import { moduleDef } from "./module-nav";

type Tabs = { readonly [M in Module]?: Readonly<Record<(typeof MODULE_SUBS)[M][number], string>> };

const TAB = {
  vendors: { index: "My vendors", browse: "Browse", enquiries: "Enquiries" },
  registry: { list: "Gift list", gifts: "Gifts received", settings: "Settings" },
  guests: {
    list: "Households",
    edit: "Edit",
    rsvps: "RSVPs",
    questions: "Questions",
    answers: "Answers",
  },
  seating: { list: "List", floor: "Floor" },
  invite: { template: "Template", style: "Style", content: "Content", codes: "Codes" },
  settings: { wedding: "Profile", hosts: "Co-hosts", export: "Export" },
} as const satisfies Tabs;

const TAB_WORDS = new Map<string, string>(
  Object.entries(TAB).flatMap(([module, tabs]) =>
    Object.entries(tabs).map(([sub, word]) => [`${module}/${sub}`, word] as const),
  ),
);

const UNKNOWN = "Cire";

/**
 * A page's key in the words the portal calls the page by: "Guests: RSVPs". A
 * request outlives the page it was sent from, so a key the portal does not know
 * reads "Cire".
 */
export function helpPageWords(key: string): string {
  if (key === HELP_PAGE) return "A general question";
  const [portal, module = "", sub = ""] = key.split("/");
  if (portal !== "host" || !isModule(module) || !isSubOf(module, sub)) return UNKNOWN;
  const { label } = moduleDef(module);
  const tab = TAB_WORDS.get(`${module}/${sub}`);
  return tab === undefined ? label : `${label}: ${tab}`;
}
