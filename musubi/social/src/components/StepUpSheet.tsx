import { StepUpDialog, type StepUpCause } from "@osn/auth-ui/StepUpDialog";
import type { StepUpPurpose, StepUpToken } from "@osn/client";
import { useAuth } from "@osn/client/solid";

import { stepUpClient, totpClient } from "../lib/authClients";
import { runPasskeyCeremony } from "../lib/webauthn-ceremony";

export type StepUpSheetProps = {
  purpose: StepUpPurpose;
  title?: string;
  onToken: (token: StepUpToken) => void;
  onCancel: () => void;
} & StepUpCause;

/**
 * `@osn/auth-ui`'s step-up sheet with Musubi's clients and passkey ceremony,
 * for a screen outside Settings → Security. Its own module, loaded only when
 * a screen asks for a step-up (`createStepUp` in `lib/step-up.tsx`), so the
 * ceremony's code is fetched by those who use it.
 */
export default function StepUpSheet(props: StepUpSheetProps) {
  const { activeProfileId } = useAuth();
  return (
    <StepUpDialog
      {...props}
      profileId={activeProfileId() ?? undefined}
      client={stepUpClient}
      totpClient={totpClient}
      runPasskeyCeremony={runPasskeyCeremony}
    />
  );
}
