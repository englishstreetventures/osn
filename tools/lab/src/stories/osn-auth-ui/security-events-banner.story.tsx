import { SecurityEventsBanner } from "@osn/auth-ui/SecurityEventsBanner";
import type { SecurityEventsClient, SecurityEventSummary } from "@osn/client";

import type { Story } from "../../lab/types.ts";
import { Gallery } from "../design-system/chrome.tsx";
import { ADDED, never, stepUpClient } from "./settings-bench.tsx";

/**
 * The banner over every signed-in page while an account has unacknowledged
 * security events: the warn edge and wash, the ink left alone, a headline of
 * its own for each kind, and the footer's link to the host's security
 * settings. The one message box the package draws by hand.
 */
export const meta = { title: "osn/auth-ui/SecurityEventsBanner", layout: "padded" as const };

const event = (kind: SecurityEventSummary["kind"], i: number): SecurityEventSummary => ({
  id: `sev_${i}`,
  kind,
  createdAt: ADDED + i * 3_600,
  uaLabel: "Firefox on Windows",
  ipHash: null,
});

const client = (events: SecurityEventSummary[]): SecurityEventsClient => ({
  list: () => Promise.resolve({ events }),
  acknowledge: () => never(),
  acknowledgeAll: () => never(),
});

const one = client([event("recovery_link_declined", 0)]);
const several = client([
  event("passkey_register", 0),
  event("totp_disabled", 1),
  event("email_changed", 2),
]);

export const Events: Story = {
  render: () => (
    <Gallery
      title="osn/auth-ui SecurityEventsBanner — one event"
      intro="A declined recovery link, and the link to the host's security settings. Acknowledge opens the step-up sheet, which holds."
    >
      <div class="w-full max-w-2xl">
        <SecurityEventsBanner
          client={one}
          stepUpClient={stepUpClient}
          productName="Musubi"
          securityHref="#security"
        />
      </div>
    </Gallery>
  ),
};

export const SeveralKinds: Story = {
  render: () => (
    <Gallery
      title="osn/auth-ui SecurityEventsBanner — three kinds"
      intro="A passkey added, the authenticator removed and the email changed: one headline each, in the one warning tone."
    >
      <div class="w-full max-w-2xl">
        <SecurityEventsBanner
          client={several}
          stepUpClient={stepUpClient}
          productName="Musubi"
          securityHref="#security"
        />
      </div>
    </Gallery>
  ),
};

export const NoLink: Story = {
  render: () => (
    <Gallery
      title="osn/auth-ui SecurityEventsBanner — no security settings"
      intro="A host that gives no securityHref: the footer names no place."
    >
      <div class="w-full max-w-2xl">
        <SecurityEventsBanner client={one} stepUpClient={stepUpClient} productName="Musubi" />
      </div>
    </Gallery>
  ),
};

export const Phone: Story = {
  render: () => (
    <Gallery
      title="osn/auth-ui SecurityEventsBanner — a 320px phone"
      intro="Three kinds, at 288px."
    >
      <div class="w-72">
        <SecurityEventsBanner
          client={several}
          stepUpClient={stepUpClient}
          productName="Musubi"
          securityHref="#security"
        />
      </div>
    </Gallery>
  ),
};
