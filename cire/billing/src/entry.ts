import { createBillingWorker } from "@shared/billing-worker";
import { billingEntrypoints } from "@shared/billing-worker/entrypoints";

import { CIRE_BILLING } from "./catalogue";

const worker = createBillingWorker(CIRE_BILLING);
const entrypoints = billingEntrypoints(worker);

/** Every call over the binding, for cire-api. */
export class BillingService extends entrypoints.BillingService {}

/** `forget` alone, for osn-api. */
export class BillingErasure extends entrypoints.BillingErasure {}

export default worker.handler;
