import { SessionsView } from "@osn/auth-ui/SessionsView";
import type { SessionsClient, SessionSummary } from "@osn/client";

import type { Story } from "../../lab/types.ts";
import { Gallery } from "../design-system/chrome.tsx";
import { never, SettingsCard } from "./settings-bench.tsx";

/**
 * The session list in the card Settings → Security draws it in: this device
 * first, tagged and with no Sign out; each other row's Sign out named by its
 * device. "Sign out everywhere else" opens the confirm sheet, whose call holds.
 */
export const meta = { title: "osn/auth-ui/SessionsView", layout: "padded" as const };

// Counted back from when the lab opened, so each row reads in days with its
// time ("Last used today at …"), and one from a week back without.
const now = Math.floor(Date.now() / 1000);
const DAY = 86_400;

const rows: SessionSummary[] = [
  {
    id: "ses_a",
    uaLabel: "Chrome on macOS",
    signedInAt: now - 3 * DAY,
    lastUsedAt: now - 120,
    expiresAt: now + 30 * DAY,
    isCurrent: true,
  },
  {
    id: "ses_b",
    uaLabel: "Safari on iPhone",
    signedInAt: now - 9 * DAY,
    lastUsedAt: now - DAY,
    expiresAt: now + 29 * DAY,
    isCurrent: false,
  },
];

function client(list: () => Promise<{ sessions: SessionSummary[] }>): SessionsClient {
  return { list, revoke: () => never(), revokeAllOther: () => never() };
}

export const List: Story = {
  render: () => (
    <Gallery
      title="osn/auth-ui SessionsView — two sessions"
      intro="This device, tagged, and one other. Sign out everywhere else asks in a sheet first."
    >
      <SettingsCard>
        <SessionsView client={client(() => Promise.resolve({ sessions: rows }))} />
      </SettingsCard>
    </Gallery>
  ),
};

export const Phone: Story = {
  render: () => (
    <Gallery
      title="osn/auth-ui SessionsView — a 320px phone"
      intro="The card's column on a 320px screen: each row's tag or Sign out under its words."
    >
      <SettingsCard phone>
        <SessionsView client={client(() => Promise.resolve({ sessions: rows }))} />
      </SettingsCard>
    </Gallery>
  ),
};

export const Loading: Story = {
  render: () => (
    <Gallery title="osn/auth-ui SessionsView — loading" intro="The list never arrives.">
      <SettingsCard>
        <SessionsView client={client(() => never())} />
      </SettingsCard>
    </Gallery>
  ),
};
