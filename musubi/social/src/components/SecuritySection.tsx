import { ChangeEmailForm } from "@osn/auth-ui/ChangeEmailForm";
import { PasskeysView } from "@osn/auth-ui/PasskeysView";
import { RecoveryCodesView, type UnsavedCodes } from "@osn/auth-ui/RecoveryCodesView";
import { SessionsView } from "@osn/auth-ui/SessionsView";
import { TotpView } from "@osn/auth-ui/TotpView";
import { useAuth } from "@osn/client/solid";

import { PRODUCT_NAME } from "../lib/auth";
import {
  accountClient,
  passkeysClient,
  recoveryClient,
  sessionsClient,
  stepUpClient,
  totpClient,
} from "../lib/authClients";
import { invalidatePages } from "../lib/page-cache";
import { PAGE_DATA } from "../lib/page-names";
import { markRecoveryCodesSaved } from "../lib/recovery-codes-prompt";
import {
  authenticatorStatus,
  passkeyList,
  recoveryCodesStatus,
  sessionList,
  useSettingsRead,
} from "../lib/security-data";
import { signOut } from "../lib/sign-out";
import { runPasskeyCeremony } from "../lib/webauthn-ceremony";
import { runPasskeyRegistration } from "../lib/webauthn-registration";

/**
 * Security section of the Settings page — passkey list / add / rename /
 * delete, then the authenticator app, then recovery codes, then the account's
 * sessions (the owner's D19 A), then the change of the account's email. Lives in its own
 * module so the Settings route can code-split the `@simplewebauthn/browser`
 * dependency; visitors who never open the Security tab don't pay the parse
 * cost.
 *
 * The first three are step-up gated and share one ceremony runner, so they
 * belong together. They are also the whole answer to "how do I get back in":
 * a passkey is how you get in, and an authenticator app and recovery codes are
 * the two independent ways back when every passkey is gone.
 *
 * Order is deliberate. Passkeys first because they are the thing in daily use;
 * the authenticator next because it is the recovery factor a user is most
 * likely to set up; recovery codes because they are the fallback for when
 * even that is gone. The sessions follow: where a person signs out a device
 * they lost, or every other device at once. A device signed out there that
 * turns out to be this one signs the page out as the account menu's Sign out
 * does, with its toast or its line (`lib/sign-out.ts`).
 * Changing the account's email comes last: a link to the new address, then a
 * step-up for `email_change`. A change signs every other device out, and a
 * passkey step-up moves that passkey's "Last used", so both lists are read
 * again behind the rows on screen; the new address goes up through
 * `onEmailChanged`, since the page's token still names the old one.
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
  /** The account's address once a change has moved it (`ChangeEmailForm.onChanged`). */
  onEmailChanged?: (email: string) => void;
}

export default function SecuritySection(props: SecuritySectionProps) {
  const passkeys = useSettingsRead(passkeyList, { alsoChanges: [PAGE_DATA.sessions] });
  const authenticator = useSettingsRead(authenticatorStatus);
  const recoveryCodes = useSettingsRead(recoveryCodesStatus);
  const sessions = useSettingsRead(sessionList);
  const { logout } = useAuth();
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
          profileId={props.profileId}
          runPasskeyCeremony={runPasskeyCeremony}
          read={authenticator}
        />
      </section>

      <section class="flex flex-col gap-4 border-t pt-8">
        <RecoveryCodesView
          client={recoveryClient}
          stepUpClient={stepUpClient}
          profileId={props.profileId}
          runPasskeyCeremony={runPasskeyCeremony}
          totpClient={totpClient}
          productName={PRODUCT_NAME}
          read={recoveryCodes}
          onSaved={() => markRecoveryCodesSaved(props.profileId)}
          onUnsavedChange={(unsaved) => props.onUnsavedCodesChange?.(unsaved)}
        />
      </section>

      <section class="flex flex-col gap-4 border-t pt-8">
        <SessionsView
          client={sessionsClient}
          read={sessions}
          onSignedOutHere={() => void signOut(logout)}
        />
      </section>

      <section class="flex flex-col gap-4 border-t pt-8">
        <ChangeEmailForm
          accountClient={accountClient}
          stepUpClient={stepUpClient}
          profileId={props.profileId}
          runPasskeyCeremony={runPasskeyCeremony}
          onChanged={(email) => {
            invalidatePages(PAGE_DATA.sessions, PAGE_DATA.passkeys);
            props.onEmailChanged?.(email);
          }}
        />
      </section>
    </div>
  );
}
