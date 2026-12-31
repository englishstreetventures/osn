import HelpForm, { type HelpFormProps } from "@cire/ui/help/help-form";
import type { JSX } from "@solidjs/web";

import { type Drive, helpStory, press, SUPPORT, typeInto } from "./help-panel.tsx";

export const meta = { title: "cire/ui/HelpForm", layout: "padded" as const };

const QUESTION =
  "I pressed Import on a file of 180 guests. It stopped at 94, and now half the households have no address.";
const ADDRESS = "rosa@example.test";
const ANSWER_MS = 600;

const answer =
  (outcome: Awaited<ReturnType<HelpFormProps["onSend"]>>): HelpFormProps["onSend"] =>
  () =>
    new Promise((done) => {
      setTimeout(() => done(outcome), ANSWER_MS);
    });

const sent = answer({ ok: true, reference: "CS-7K4M2Q" });

const fill =
  (text: string, address: string): Drive =>
  (panel) => {
    typeInto(panel, "textarea", text);
    typeInto(panel, "input", address);
  };

const fillAndSend =
  (text: string, address: string): Drive =>
  (panel) => {
    fill(text, address)(panel);
    press(panel, "Send");
  };

function state(
  title: string,
  intro: JSX.Element,
  over: Partial<HelpFormProps> = {},
  drive?: Drive,
) {
  return helpStory({
    title: `HelpForm — ${title}`,
    intro,
    drive,
    draw: () => (
      <HelpForm
        about={{ page: "Guests", subject: "Rosa & Viktor", reason: "Your plan is full" }}
        onRemoveAbout={() => {}}
        address="optional"
        supportEmail={SUPPORT}
        onSend={sent}
        {...over}
      />
    ),
  });
}

export const SignedIn = state(
  "signed in",
  "What it is about can be removed, and the address is optional and empty. Send is answered after a moment.",
);

export const SignedOut = state(
  "signed out",
  "The address is required, since the answer goes nowhere else.",
  { address: "required", about: { page: "Sign in" } },
);

export const AboutNothing = state(
  "about nothing in particular",
  "Asked from the Help page itself, so there is no box to say what it is about, and nothing to remove.",
  { about: undefined },
);

export const NearTheLimit = state(
  "near the limit",
  "The count shows over the last 400 characters, and turns red past 4,000.",
  {},
  fill(`${QUESTION} `.repeat(36), ""),
);

export const PastTheLimit = state(
  "past the limit",
  "Nothing is cut: the words say what to do, and focus goes to the box.",
  {},
  fillAndSend(`${QUESTION} `.repeat(39), ""),
);

export const Sending = state(
  "sending",
  "Both fields hold still, and a second press does nothing.",
  { onSend: () => new Promise(() => {}) },
  fillAndSend(QUESTION, ADDRESS),
);

export const Failed = state(
  "failed",
  "The words and the address stay. Focus goes to the line, which ends on the support address.",
  { onSend: answer({ ok: false, reason: "failed" }) },
  fillAndSend(QUESTION, ADDRESS),
);

export const TooMany = state(
  "too many today",
  "A warning, since tomorrow clears it.",
  { onSend: answer({ ok: false, reason: "too_many" }) },
  fillAndSend(QUESTION, ADDRESS),
);

export const SignedOutMidway = state(
  "signed out midway",
  "The session ended while the message was being written.",
  { onSend: answer({ ok: false, reason: "signed_out" }) },
  fillAndSend(QUESTION, ADDRESS),
);

export const BadAddress = state(
  "a bad address",
  "The words sit by the address field, which takes focus.",
  {},
  fillAndSend(QUESTION, "rosa@example.test, viktor@example.test"),
);

export const Sent = state(
  "sent",
  "The reference takes the form's place, and focus.",
  {},
  fillAndSend(QUESTION, ADDRESS),
);

export const SentSignedOut = state(
  "sent, signed out",
  "The address is repeated, so a typing mistake shows.",
  { address: "required", about: { page: "Sign in" } },
  fillAndSend(QUESTION, ADDRESS),
);
