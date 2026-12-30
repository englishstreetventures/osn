import { type BudgetItemRow, type BudgetSnapshot, lineEstimate } from "./budget-store";
import { isVendorDeleted } from "./deleted-vendors";
import { SERVICE_CATEGORIES, type ServiceCategory } from "./service-categories";
import type { VendorRow } from "./vendors-store";

/** A service the wedding needs, and everyone in it. Each vendor is in one of the three lists. */
export interface VendorService {
  key: ServiceCategory;
  label: string;
  booked: VendorRow[];
  /** Neither booked nor declined: cheapest first, and those with no quote last. */
  choosing: VendorRow[];
  declined: VendorRow[];
  /** The service's budget items that are nobody's and have no final price, less the costs added from the list couples often miss. */
  free: BudgetItemRow[];
}

type Budgeted = Pick<BudgetSnapshot, "items" | "rsvpsClosed">;

/** The service a stored category stands for. One this page does not know is Other. */
export const serviceOf = (category: string): ServiceCategory =>
  SERVICE_CATEGORIES.find(({ key }) => key === category)?.key ?? "other";

const isFree = (item: BudgetItemRow): boolean =>
  item.extraKey == null &&
  item.actualMinor === null &&
  (item.vendorId == null || isVendorDeleted(item.vendorId));

const byQuote = (a: VendorRow, b: VendorRow): number =>
  a.quotedMinor === b.quotedMinor
    ? a.sortOrder - b.sortOrder
    : (a.quotedMinor ?? Infinity) - (b.quotedMinor ?? Infinity);

/**
 * The services a wedding needs, in the order every list of services has: each
 * one with a vendor, or with a budget item that is still nobody's. A cost added
 * from the list couples often miss is no service of its own. A budget not read
 * yet, or one that could not be, adds none.
 */
export function vendorServices(
  vendors: readonly VendorRow[],
  budget: Budgeted | null,
): VendorService[] {
  const services = new Map(
    SERVICE_CATEGORIES.map(({ key, label }): [ServiceCategory, VendorService] => [
      key,
      { key, label, booked: [], choosing: [], declined: [], free: [] },
    ]),
  );
  for (const vendor of vendors.toSorted(byQuote)) {
    const service = services.get(serviceOf(vendor.category))!;
    if (vendor.status === "booked") service.booked.push(vendor);
    else if (vendor.status === "declined") service.declined.push(vendor);
    else service.choosing.push(vendor);
  }
  for (const item of budget?.items ?? [])
    if (isFree(item)) services.get(serviceOf(item.category))!.free.push(item);
  return [...services.values()].filter(
    ({ booked, choosing, declined, free }) =>
      booked.length + choosing.length + declined.length + free.length > 0,
  );
}

const isBooked = ({ booked }: VendorService): boolean => booked.length > 0;

function rankOf({ choosing }: VendorService): number {
  if (choosing.some((vendor) => vendor.quotedMinor !== null)) return 0;
  return choosing.length > 0 ? 1 : 2;
}

/** The services with nobody booked: those with a quote to decide on first, then those with a vendor, then the rest. */
export const stillToBook = (services: readonly VendorService[]): VendorService[] =>
  services.filter((service) => !isBooked(service)).toSorted((a, b) => rankOf(a) - rankOf(b));

/** The services with a vendor booked. */
export const bookedServices = (services: readonly VendorService[]): VendorService[] =>
  services.filter(isBooked);

/** How many services are still to book. */
export const servicesToBook = (vendors: readonly VendorRow[], budget: Budgeted | null): number =>
  stillToBook(vendorServices(vendors, budget)).length;

/** Where a service still to book stands: "3 quotes, A$3,000 to A$4,800". */
export function quoteWords(
  { choosing }: Pick<VendorService, "choosing">,
  money: (minor: number) => string,
): string {
  const quotes = choosing.flatMap((vendor) => vendor.quotedMinor ?? []);
  if (choosing.length === 0) return "Nobody yet";
  if (quotes.length === 0) return "No quotes yet";
  if (quotes.length === 1) return "1 quote";
  const [least, most] = [Math.min(...quotes), Math.max(...quotes)];
  return least === most
    ? `${quotes.length} quotes, ${quotes.length === 2 ? "both" : "all"} ${money(least)}`
    : `${quotes.length} quotes, ${money(least)} to ${money(most)}`;
}

/**
 * What the couple set aside for this vendor: the estimate on the budget item
 * that booking them would write to. `null` where there is no such item, or it
 * has no estimate, or it could be one of several.
 */
export function estimateFor(vendor: VendorRow, budget: Budgeted | null): number | null {
  const items = budget?.items ?? [];
  const theirs = items.filter((item) => item.vendorId === vendor.id);
  const service = serviceOf(vendor.category);
  const free =
    service === "other"
      ? []
      : items.filter((item) => isFree(item) && serviceOf(item.category) === service);
  const could = theirs.length > 0 ? theirs : free;
  const [item] = could;
  return item && could.length === 1 ? lineEstimate(item, budget?.rsvpsClosed ?? false) : null;
}
