import TicketEntry, { type HelpMessage, type TicketEntryProps } from "@cire/ui/help/ticket-entry";
import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";

import { type Drive, helpStory, press, SUPPORT, typeInto } from "./help-panel.tsx";

export const meta = { title: "cire/ui/TicketEntry", layout: "padded" as const };

const HOUR = 60 * 60 * 1000;
const ANSWER_MS = 600;
const AGAIN = "Thank you. Two households are still missing a postcode.";

const later = () =>
  new Promise<void>((done) => {
    setTimeout(done, ANSWER_MS);
  });

const ASKED: HelpMessage = {
  id: "asked",
  author: "customer",
  text: "I pressed Import on a file of 180 guests. It stopped at 94, and now half the households have no address.",
  createdAt: Date.now() - 27 * HOUR,
};
const ANSWERED: HelpMessage = {
  id: "answered",
  author: "support",
  text: "Row 95 of your file holds a line break inside the address, and the import stopped there.\n\nWe have fixed the import. Press Import again with the same file: the 94 guests you have are matched by name, so none is added twice.",
  createdAt: Date.now() - 2 * HOUR,
};

type Failures = Partial<Pick<TicketEntryProps, "onWriteAgain" | "onClose">>;

function Ticket(
  props: Failures & {
    status: TicketEntryProps["status"];
    messages: readonly HelpMessage[];
    about?: TicketEntryProps["about"];
  },
): JSX.Element {
  const [status, setStatus] = createSignal(() => props.status);
  const [messages, setMessages] = createSignal(() => props.messages);

  async function writeAgain(text: string) {
    await later();
    setMessages((held) => [
      ...held,
      { id: `again-${held.length}`, author: "customer", text, createdAt: Date.now() },
    ]);
    setStatus("new");
    return { ok: true } as const;
  }

  async function close() {
    await later();
    setStatus("closed");
    return { ok: true } as const;
  }

  return (
    <TicketEntry
      about={props.about ?? { page: "Guests", subject: "Rosa & Viktor" }}
      reference="CS-7K4M2Q"
      status={status()}
      messages={messages()}
      supportEmail={SUPPORT}
      onWriteAgain={props.onWriteAgain ?? writeAgain}
      onClose={props.onClose ?? close}
    />
  );
}

const writeAndSend: Drive = (panel) => {
  press(panel, "Write again");
  typeInto(panel, "textarea", AGAIN);
  press(panel, "Send");
};

export const Answered = helpStory({
  title: "TicketEntry — answered",
  intro:
    "Write again sends a message and reads Sent; That fixed it closes the request. Both answer after a moment.",
  draw: () => <Ticket status="answered" messages={[ASKED, ANSWERED]} />,
});

export const Waiting = helpStory({
  title: "TicketEntry — sent",
  intro: "No answer yet, and no promise of when.",
  draw: () => <Ticket status="new" messages={[ASKED]} />,
});

export const Closed = helpStory({
  title: "TicketEntry — closed",
  intro: "Writing again opens it.",
  draw: () => <Ticket status="closed" messages={[ASKED, ANSWERED]} />,
});

export const WritingAgain = helpStory({
  title: "TicketEntry — writing again",
  intro: "The box opens under the messages, with focus in it. Cancel keeps the draft.",
  drive: (panel) => {
    press(panel, "Write again");
    typeInto(panel, "textarea", AGAIN);
  },
  draw: () => <Ticket status="answered" messages={[ASKED, ANSWERED]} />,
});

export const WriteFailed = helpStory({
  title: "TicketEntry — not sent",
  intro: "The request holds as many messages as one can. The words stay in the box.",
  drive: writeAndSend,
  draw: () => (
    <Ticket
      status="answered"
      messages={[ASKED, ANSWERED]}
      onWriteAgain={async () => ({ ok: false, reason: "ticket_full" })}
    />
  ),
});

export const CloseFailed = helpStory({
  title: "TicketEntry — not closed",
  intro: "The status stays Answered, and the line takes focus.",
  drive: (panel) => press(panel, "That fixed it"),
  draw: () => (
    <Ticket
      status="answered"
      messages={[ASKED, ANSWERED]}
      onClose={async () => ({ ok: false, reason: "failed" })}
    />
  ),
});

export const LongWords = helpStory({
  title: "TicketEntry — long words",
  intro: "A name and a link with no space to break at, and a message written right to left.",
  draw: () => (
    <Ticket
      status="answered"
      about={{
        page: "Guests",
        subject: "Wolfeschlegelsteinhausenbergerdorff-Papadimitrakopoulos & Bartholomew-Smythe",
        reason: "You have used every message your plan holds this month",
      }}
      messages={[
        { ...ASKED, text: "הייבוא נעצר באמצע, וחצי מהמשפחות בלי כתובת." },
        { ...ANSWERED, text: `Read this page first: https://example.test/${"help-".repeat(24)}` },
      ]}
    />
  ),
});
