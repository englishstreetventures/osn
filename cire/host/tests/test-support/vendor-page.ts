import { fireEvent, screen } from "@tools/solid-testing";

const byPointer = { detail: 1 };

/** Opens a vendor's details from My vendors, unless they are open already. */
export function openVendor(name: string): void {
  const row = screen.getByRole("button", { name });
  if (row.getAttribute("aria-expanded") !== "true") fireEvent.click(row, byPointer);
}

/** The open vendor's details. */
export const vendorDetails = (): HTMLElement => screen.getByTestId("vendor-details");

/** Opens the form that adds a vendor, and answers its name field. */
export function openAddVendor(): HTMLInputElement {
  const opener = screen.getByRole("button", { name: "Add vendor" });
  if (opener.getAttribute("aria-expanded") !== "true") fireEvent.click(opener, byPointer);
  return screen.getByLabelText<HTMLInputElement>("Vendor name");
}

/** Presses the add form's own button. */
export const sendNewVendor = (): void => {
  fireEvent.click(screen.getByRole("button", { name: "Add to your vendors" }));
};
