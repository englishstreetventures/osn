import { PasskeysView } from "@osn/auth-ui/PasskeysView";
import { RecoveryCodesView, type UnsavedCodes } from "@osn/auth-ui/RecoveryCodesView";
import { TotpView } from "@osn/auth-ui/TotpView";

import { PRODUCT_NAME } from "../lib/auth";
import { passkeysClient, recoveryClient, stepUpClient, totpClient } from "../lib/authClients";
import { markRecoveryCodesSaved } from "../lib/recovery-codes-prompt";
import {
  authenticatorStatus,
  passkeyList,
  recoveryCodesStatus,
  useSettingsRead,
} from "../lib/security-data";
import { runPasskeyCeremony } from "../lib/webauthn-ceremony";
import { runPasskeyRegistration } from "../lib/webauthn-registration";

/**
 * Security section of the Settings page — passkey list / add / rename /
 * delete, then the authenticator app, then recovery codes. Lives in its own
 * module so the Settings route can code-split the `@simplewebauthn/browser`
 * dependency; visitors who never open the Security tab don't pay the parse
 * cost.
 *
 * All three surfaces are step-up gated and share one ceremony runner, so they
 * belong together. They are also the whole answer to "how do I get back in":
 * a passkey is how you get in, and an authenticator app and recovery codes are
 * the two independent ways back when every passkey is gone.
 *
 * Order is deliberate. Passkeys first because they are the thing in daily use;
 * the authenticator next because it is the recovery factor a user is most
 * likely to set up; recovery codes last because they are the fallback for
 * when even that is gone.
 *
 * Each view reads through the page cache (`lib/security-data.ts`): the tab
 * shown again draws what it last had at once and reads it again behind it.
 *
 * Each view draws its own heading and intro. New recovery codes left unsaved
 * are handed up through `onUnsavedCodesChange`, so the page can ask before a
 * navigation unmounts them; a set saved clears the shell's recovery-code
 * prompt for the page.
 */
export interface SecuritySectionProps {
  profileId: string;
  /** The recovery-code view's unsaved codes, or `null` (`RecoveryCodesView.onUnsavedChange`). */
  onUnsavedCodesChange?: (unsaved: UnsavedCodes | null) => void;
}

export default function SecuritySection(props: SecuritySectionProps) {
  const passkeys = useSettingsRead(passkeyList);
  const authenticator = useSettingsRead(authenticatorStatus);
  const recoveryCodes = useSettingsRead(recoveryCodesStatus);
  return (
    <div class="flex flex-col gap-8">
      <PasskeysView
        client={passkeysClient}
        stepUpClient={stepUpClient}
        profileId={props.profileId}
        runPasskeyCeremony={runPasskeyCeremony}
        runPasskeyRegistration={runPasskeyRegistration}
        totpClient={totpClient}
        read={passkeys}
      />

      <section class="flex flex-col gap-4 border-t pt-8">
        <TotpView
          client={totpClient}
          stepUpClient={stepUpClient}
          runPasskeyCeremony={runPasskeyCeremony}
          read={authenticator}
        />
      </section>

      <section class="flex flex-col gap-4 border-t pt-8">
        <RecoveryCodesView
          client={recoveryClient}
          stepUpClient={stepUpClient}
          runPasskeyCeremony={runPasskeyCeremony}
          totpClient={totpClient}
          productName={PRODUCT_NAME}
          read={recoveryCodes}
          onSaved={() => markRecoveryCodesSaved(props.profileId)}
          onUnsavedChange={(unsaved) => props.onUnsavedCodesChange?.(unsaved)}
        />
      </section>
    </div>
  );
}
