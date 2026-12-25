import { createHiddenRows } from "./hidden-rows";

const deleted = createHiddenRows();

/** Take an enquiry out of the inbox and its thread off the screen. */
export const hideEnquiry = deleted.hide;

/** Put an enquiry back as the cache holds it now: Undo, or a refused delete. */
export const showEnquiry = deleted.show;

/** The enquiry is being deleted, or is gone. Reactive. */
export const isEnquiryDeleted = (enquiryId: string): boolean => deleted.ids().has(enquiryId);

/** Test-only. */
export const __resetDeletedEnquiries = deleted.reset;
