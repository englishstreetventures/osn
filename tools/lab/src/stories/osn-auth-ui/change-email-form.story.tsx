import type { RunPasskeyCeremony } from "@osn/auth-ui";
import { ChangeEmailForm } from "@osn/auth-ui/ChangeEmailForm";
import {
  OsnApiError,
  type AccountClient,
  type EmailChangeRequest,
  type StepUpClient,
} from "@osn/client";
import type { JSX } from "@solidjs/web";

import type { Story } from "../../lab/types.ts";
import { Gallery, Mono } from "../design-system/chrome.tsx";
import { never, SettingsCard } from "./settings-bench.tsx";

/**
 * The change of the account's email, as musubi draws it last on Settings →
 * Security, in that tab's card. The form takes no state from outside: each
 * story starts on the address, and its clients decide where a press leads.
 * Type any address and press <Mono>Send a link</Mono>. The step-up is the real
 * sheet, which portals to `<body>`; its passkey prompt answers at once here.
 * The colours are musubi's, the lab's own mapping, so the **light · dark**
 * toggle is the theme check.
 *
 * Nothing reaches an issuer: the clients are fixed objects in this file, and
 * every value they hand over is a placeholder.
 */
export const meta = { title: "osn/auth-ui/ChangeEmailForm", layout: "padded" as const };

const REQUEST: EmailChangeRequest = {
  requestId: "fixture-change-request",
  claimSecret: "fixture-claim-secret",
  pairingCode: "42",
  expiresAt: 1_900_000_000,
};

const LONG_EMAIL = "alexandria.whitfield-oduya.newsletters@mail.subdomain.example.com";

const stepUpClient: StepUpClient = {
  passkeyBegin: () => Promise.resolve({ options: { challenge: "Zml4dHVyZQ" } }),
  passkeyComplete: () => Promise.resolve({ token: "fixture-step-up-token", expiresIn: 300 }),
  emailBegin: () => never(),
  emailStatus: () => never(),
  emailResend: () => never(),
  totpComplete: () => never(),
};

const passingCeremony: RunPasskeyCeremony = () =>
  Promise.resolve({
    id: "fixture-credential",
    rawId: "fixture-credential",
    response: {
      clientDataJSON: "Zml4dHVyZQ",
      authenticatorData: "Zml4dHVyZQ",
      signature: "Zml4dHVyZQ",
    },
    clientExtensionResults: {},
    type: "public-key",
  });

function after<T>(ms: number, value: () => T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value()), ms));
}

function account(answers: Partial<AccountClient>): AccountClient {
  return {
    changeEmailBegin: () => Promise.resolve(REQUEST),
    changeEmailStatus: () => never(),
    changeEmailResend: () => never(),
    changeEmailComplete: () => never(),
    deleteAccount: () => never(),
    cancelAccountDeletion: () => never(),
    getAccountDeletionStatus: () => never(),
    getAccountDeletionPreview: () => never(),
    exportAccount: () => never(),
    sendDataLink: () => never(),
    ...answers,
  };
}

function state(
  title: string,
  intro: JSX.Element,
  client: () => AccountClient,
  options: { phone?: boolean } = {},
): Story {
  return {
    name: title,
    render: () => (
      <Gallery title={`osn/auth-ui ChangeEmailForm — ${title}`} intro={intro}>
        <SettingsCard phone={options.phone}>
          <ChangeEmailForm
            accountClient={client()}
            stepUpClient={stepUpClient}
            runPasskeyCeremony={passingCeremony}
          />
        </SettingsCard>
      </Gallery>
    ),
  };
}

export const Waiting = state(
  "the address, then the wait",
  <>
    The heading, the new address and <Mono>Send a link</Mono>, disabled while the field is empty.
    Send, and the wait shows the request's number; the link is never confirmed here, so it waits.
  </>,
  () => account({}),
);

export const Phone = state(
  "the address, in a phone's column",
  <>
    The same in the column a 320px screen leaves the Security card. Its heights follow the window,
    not the card: narrow the window below <Mono>md</Mono> to see <Mono>Send a link</Mono> at 40px,
    as every Security action is there.
  </>,
  () => account({}),
  { phone: true },
);

export const SendRefused = state(
  "a send refused",
  <>
    The send answers a rate limit: the line under the field says to wait, tied to it, and the
    address stays.
  </>,
  () =>
    account({
      changeEmailBegin: () => Promise.reject(new OsnApiError("fixture", 429, "rate_limited")),
    }),
);

export const Changed = state(
  "confirmed, stepped up, changed",
  <>
    The link counts as confirmed at the first poll, two seconds after Send, so the step-up sheet
    opens; <Mono>Use passkey</Mono> answers at once. Then "Changing your email…" for a second and a
    half, then the address the change answered. Each of those two lines takes focus as it appears.
  </>,
  () =>
    account({
      changeEmailStatus: () => Promise.resolve({ status: "confirmed" }),
      changeEmailComplete: () => after(1500, () => ({ email: "ada.new@example.com" })),
    }),
);

export const ChangedToALongAddress = state(
  "changed, to a long address",
  <>
    As above, to an address of 65 characters with no space in it. In the phone column the done line
    breaks it anywhere, as the wait does, and nothing runs past the card.
  </>,
  () =>
    account({
      changeEmailStatus: () => Promise.resolve({ status: "confirmed" }),
      changeEmailComplete: () => after(1500, () => ({ email: LONG_EMAIL })),
    }),
  { phone: true },
);

export const RefusedThenChanged = state(
  "a change refused, then made",
  <>
    The first change is refused, as osn-api refuses a step-up token it will not take: the form stays
    on the confirmed step with the new address still confirmed, shows the error notice, and puts
    focus on the confirmed line. Press <Mono>Try again</Mono> to reopen the step-up sheet, and a new
    passkey step-up makes the change, or <Mono>Start again</Mono> to return to the address.
  </>,
  () => {
    let tries = 0;
    return account({
      changeEmailStatus: () => Promise.resolve({ status: "confirmed" }),
      changeEmailComplete: () => {
        tries += 1;
        return tries === 1
          ? Promise.reject(new OsnApiError("fixture", 400, "invalid_request"))
          : after(1500, () => ({ email: "ada.new@example.com" }));
      },
    });
  },
);

export const StepUpCancelled = state(
  "confirmed, step-up cancelled",
  <>
    The link confirms and opens the step-up sheet; close or cancel the sheet to see the confirmed
    state with <Mono>Confirm it&apos;s you</Mono> and <Mono>Start again</Mono>, keeping the
    confirmed request in memory instead of looping back to the wait.
  </>,
  () =>
    account({
      changeEmailStatus: () => Promise.resolve({ status: "confirmed" }),
      changeEmailComplete: () => after(1500, () => ({ email: "ada.new@example.com" })),
    }),
);
