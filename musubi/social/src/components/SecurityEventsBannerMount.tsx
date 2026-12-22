import { SecurityEventsBanner } from "@osn/auth-ui/SecurityEventsBanner";

import { PRODUCT_NAME } from "../lib/auth";
import { securityEventsClient, stepUpClient, totpClient } from "../lib/authClients";
import { runPasskeyCeremony } from "../lib/webauthn-ceremony";

/**
 * Wires the shared `SecurityEventsBanner` to this app's clients.
 *
 * Its own module, reached only through the lazy import in `AccountBanners`, so
 * `@simplewebauthn/browser` — which the step-up ceremony pulls in — stays out
 * of the entry chunk. This module imports the assertion ceremony and must
 * never import the enrolment one: the banner mounts on every route a signed-in
 * user sees, while enrolment only ever runs from the Security tab.
 *
 * Mounting it is what makes security events reach the user inside the
 * application, rather than only in an email that a filter or an attacker
 * holding the mailbox can swallow. Its footer links to Settings → Security,
 * where a device can be signed out and a factor removed.
 */
export default function SecurityEventsBannerMount(props: {
  /** Whose alerts these are: an emailed step-up link is waited on only under it. */
  profileId: string;
  onVisibleCountChange?: (count: number) => void;
}) {
  return (
    <SecurityEventsBanner
      client={securityEventsClient}
      stepUpClient={stepUpClient}
      runPasskeyCeremony={runPasskeyCeremony}
      totpClient={totpClient}
      profileId={props.profileId}
      productName={PRODUCT_NAME}
      securityHref="/settings#security"
      onVisibleCountChange={props.onVisibleCountChange}
    />
  );
}
