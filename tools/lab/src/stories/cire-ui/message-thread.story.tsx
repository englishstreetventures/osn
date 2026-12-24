import { cardClass } from "@cire/ui/card";
import MessageThread, { type MessageThreadItem } from "@cire/ui/message-thread";
import type { JSX } from "@solidjs/web";
import { For, onSettled } from "solid-js";

import type { Story, StoryArgs } from "../../lab/types.ts";
import { Caption, Eyebrow } from "../design-system/chrome.tsx";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

export const meta = { title: "cire/ui/MessageThread", layout: "padded" as const };

type ThemeChoice = CireTheme | "both";
const THEME_OPTIONS = ["both", "dark", "light"] as const;
const themesFor = (choice: ThemeChoice): CireTheme[] =>
  choice === "both" ? ["dark", "light"] : [choice];

const MOTION: JSX.CSSProperties = {
  "--motion-scale": "1",
  "--ease-in-out": "cubic-bezier(0.65, 0, 0.35, 1)",
  "--dur-fast": "90ms",
  "--dur-base": "150ms",
  "--dur-slow": "200ms",
  "--ease-out": "cubic-bezier(0.23, 1, 0.32, 1)",
  "--ease-spring": "cubic-bezier(0.34, 1.32, 0.64, 1)",
};

/** The two grounds a thread sits on: the host's page, the vendor's card. */
type Ground = "page" | "card";

function CirePanel(props: { theme: CireTheme; ground: Ground; children: JSX.Element }) {
  return (
    <div
      class="rounded-ui-lg border-ui-hairline bg-ui-ground text-ui-ink flex min-w-0 flex-1 basis-80 flex-col gap-4 border p-5"
      style={{ ...cireStyle(props.theme), ...MOTION }}
    >
      <Eyebrow>
        cire · {props.theme} · {props.ground === "page" ? "host, on the page" : "vendor, in a card"}
      </Eyebrow>
      {props.ground === "card" ? <div class={cardClass()}>{props.children}</div> : props.children}
    </div>
  );
}

function Panels(props: { theme: ThemeChoice; ground: Ground; children: () => JSX.Element }) {
  return (
    <div class="flex flex-wrap items-start gap-6">
      <For each={themesFor(props.theme)}>
        {(theme) => (
          <CirePanel theme={theme} ground={props.ground}>
            {props.children()}
          </CirePanel>
        )}
      </For>
    </div>
  );
}

interface ThreadArgs extends StoryArgs {
  cireTheme: ThemeChoice;
  ground: Ground;
}
const controls = {
  cireTheme: { kind: "select" as const, options: THEME_OPTIONS },
  ground: { kind: "select" as const, options: ["page", "card"] as const },
};

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function daysAgo(days: number, hour: number, minute: number): number {
  const at = new Date(Date.now() - days * DAY);
  at.setHours(hour, minute, 0, 0);
  return at.getTime();
}

const THREAD: MessageThreadItem[] = [
  {
    id: "1",
    from: "me",
    body: "Hi! Are you free on 14 March? We're planning for about 120 guests.",
    sentAt: daysAgo(9, 9, 12),
  },
  {
    id: "2",
    from: "them",
    body: "We are! Could you tell me a little about the venue?",
    sentAt: daysAgo(9, 9, 40),
  },
  { id: "3", from: "me", body: "It's the garden room at Bellmont.", sentAt: daysAgo(9, 9, 52) },
  { id: "4", from: "me", body: "Ceremony at 3, dinner from 6.", sentAt: daysAgo(9, 9, 53) },
  {
    id: "5",
    from: "them",
    body: "Lovely. I'll put a quote together this afternoon.",
    sentAt: daysAgo(9, 14, 5),
  },
  {
    id: "6",
    from: "them",
    body: "Quote's in: canapés, mains and a late supper for 120.",
    sentAt: daysAgo(3, 11, 30),
  },
  { id: "7", from: "them", body: "Happy to adjust anything.", sentAt: daysAgo(3, 11, 31) },
  {
    id: "8",
    from: "me",
    body: "Thank you! Could we swap the late supper for a dessert table?",
    sentAt: daysAgo(1, 18, 20),
  },
  { id: "9", from: "them", body: "Of course. I've updated the quote.", sentAt: daysAgo(0, 10, 5) },
  { id: "10", from: "me", body: "Perfect, thank you!", sentAt: daysAgo(0, 10, 12) },
];

const FROM_VENDOR = THREAD.map((m) => ({ ...m, from: m.from === "me" ? "them" : "me" }) as const);

function Tapped(props: { children: JSX.Element }) {
  let wrap: HTMLDivElement | undefined;
  onSettled(() => {
    const rows = wrap?.querySelectorAll<HTMLElement>("[data-message-id]");
    const last = rows?.item(rows.length - 1);
    last?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    last?.dispatchEvent(new PointerEvent("click", { bubbles: true, pointerType: "touch" }));
  });
  return <div ref={wrap}>{props.children}</div>;
}

function RightClicked(props: { theme: CireTheme; children: JSX.Element }) {
  let wrap: HTMLDivElement | undefined;
  onSettled(() => {
    const lent = Object.entries({ ...cireStyle(props.theme), ...MOTION });
    for (const [name, value] of lent) document.body.style.setProperty(name, String(value));
    const target = wrap?.querySelectorAll<HTMLElement>("[data-message-id]").item(7);
    window.setTimeout(() => {
      if (!target) return;
      const box = target.getBoundingClientRect();
      target.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: box.left + 24,
          clientY: box.bottom - 4,
        }),
      );
    }, 300);
    return () => {
      for (const [name] of lent) document.body.style.removeProperty(name);
    };
  });
  return <div ref={wrap}>{props.children}</div>;
}

const noSend = () => new Promise<void>(() => {});

/** The couple's thread on the host's page: segments, runs, and the reply box. */
export const Thread: Story<ThreadArgs> = {
  args: { cireTheme: "both", ground: "page" },
  controls,
  render: (args) => (
    <Panels theme={args.cireTheme} ground={args.ground}>
      {() => (
        <MessageThread
          messages={THREAD}
          emptyHint="Your message will start the thread."
          reply={{ onSend: noSend }}
        />
      )}
    </Panels>
  ),
};

const NAMED_VENDORS: MessageThreadItem[] = [
  {
    id: "n1",
    from: "me",
    body: "Hi! Are you free on 14 March? We're planning for about 120 guests.",
    sentAt: daysAgo(0, 9, 12),
  },
  {
    id: "n2",
    from: "them",
    sender: "Priya Raman",
    body: "We are! I'll ask Tom to put a quote together.",
    sentAt: daysAgo(0, 9, 40),
  },
  {
    id: "n3",
    from: "them",
    sender: "Tom Ashby",
    body: "Hi, Tom here. Is dinner seated or shared?",
    sentAt: daysAgo(0, 9, 52),
  },
  {
    id: "n4",
    from: "them",
    sender: "Tom Ashby",
    body: "Either is fine by us.",
    sentAt: daysAgo(0, 9, 53),
  },
];

const COLLEAGUES: MessageThreadItem[] = [
  { ...NAMED_VENDORS[0]!, from: "them" },
  { ...NAMED_VENDORS[1]!, from: "me", byAnother: "A colleague" },
  { ...NAMED_VENDORS[2]!, from: "me", sender: undefined, byAnother: "A colleague" },
  { ...NAMED_VENDORS[3]!, from: "me", sender: undefined },
];

/** The vendor's side of the same thread, inside the card its portal draws it on. */
export const InCard: Story<ThreadArgs> = {
  args: { cireTheme: "both", ground: "card" },
  controls,
  render: (args) => (
    <Panels theme={args.cireTheme} ground={args.ground}>
      {() => (
        <MessageThread
          messages={FROM_VENDOR}
          emptyHint="Your reply will start the thread."
          reply={{ onSend: noSend }}
        />
      )}
    </Panels>
  ),
};

/** Several people wrote for the vendor, as each portal draws it: a run opens with a person's name, or with the words for a colleague who has none. */
export const NamedPeople: Story<ThreadArgs> = {
  args: { cireTheme: "both", ground: "page" },
  controls,
  render: (args) => (
    <Panels theme={args.cireTheme} ground={args.ground}>
      {() => (
        <MessageThread
          messages={args.ground === "card" ? COLLEAGUES : NAMED_VENDORS}
          emptyHint="Hint"
          reply={{ onSend: noSend }}
        />
      )}
    </Panels>
  ),
};

/** The conversation has ended: why stands in place of the messages and the reply box. */
export const Ended: Story<ThreadArgs> = {
  args: { cireTheme: "both", ground: "page" },
  controls,
  render: (args) => (
    <Panels theme={args.cireTheme} ground={args.ground}>
      {() => (
        <MessageThread
          messages={[]}
          emptyHint="Hint"
          ended={{
            words:
              "This conversation has ended because the person who started it deleted their Musubi account.",
          }}
        />
      )}
    </Panels>
  ),
};

/** Long words: a paragraph that wraps, line breaks as typed, and a long unbroken link. */
export const LongMessages: Story<ThreadArgs> = {
  args: { cireTheme: "both", ground: "page" },
  controls,
  render: (args) => (
    <Panels theme={args.cireTheme} ground={args.ground}>
      {() => (
        <MessageThread
          messages={[
            {
              id: "l1",
              from: "them",
              body: "Thanks for the details. A few things before I quote:\n\n1. Is there a kitchen on site?\n2. Do you need staff for the ceremony as well?\n3. Any dietary needs I should plan for?",
              sentAt: daysAgo(0, 9, 0),
            },
            {
              id: "l2",
              from: "me",
              body: "Here's the venue's kit list: https://bellmont.example/venues/garden-room/catering-equipment-and-kitchen-specifications-2026.pdf",
              sentAt: daysAgo(0, 9, 20),
            },
          ]}
          emptyHint="Your message will start the thread."
        />
      )}
    </Panels>
  ),
};

/** The newest message tapped: its time shows under it. */
export const TimeShown: Story<ThreadArgs> = {
  args: { cireTheme: "both", ground: "page" },
  controls,
  render: (args) => (
    <Panels theme={args.cireTheme} ground={args.ground}>
      {() => (
        <Tapped>
          <MessageThread messages={THREAD.slice(-3)} emptyHint="Hint" />
        </Tapped>
      )}
    </Panels>
  ),
};

/** A message right-clicked: who sent it, the whole date, Copy text. */
export const InfoMenu: Story<ThreadArgs> = {
  args: { cireTheme: "dark", ground: "page" },
  controls,
  render: (args) => (
    <Panels theme={args.cireTheme} ground={args.ground}>
      {() => (
        <RightClicked theme={args.cireTheme === "light" ? "light" : "dark"}>
          <MessageThread messages={THREAD} emptyHint="Hint" />
        </RightClicked>
      )}
    </Panels>
  ),
};

/** The couple's first message, held until the vendor has an account. */
export const Undelivered: Story<ThreadArgs> = {
  args: { cireTheme: "both", ground: "page" },
  controls,
  render: (args) => (
    <Panels theme={args.cireTheme} ground={args.ground}>
      {() => (
        <Tapped>
          <MessageThread
            messages={[
              {
                id: "pending",
                from: "me",
                body: "Hi! Are you free on 14 March?",
                sentAt: daysAgo(0, 9, 12),
                undelivered: true,
              },
            ]}
            emptyHint="Hint"
          />
        </Tapped>
      )}
    </Panels>
  ),
};

/** No messages: the quiet centred line, in the voice of the time lines. */
export const Empty: Story<ThreadArgs> = {
  args: { cireTheme: "both", ground: "card" },
  controls,
  render: (args) => (
    <Panels theme={args.cireTheme} ground={args.ground}>
      {() => (
        <MessageThread
          messages={[]}
          emptyHint="Your reply will start the thread."
          reply={{ onSend: noSend }}
        />
      )}
    </Panels>
  ),
};

/** On its way: unseen for 300ms, then a time line and a message on each side, drawn hollow. */
export const OnItsWay: Story<ThreadArgs> = {
  args: { cireTheme: "both", ground: "page" },
  controls,
  render: (args) => (
    <Panels theme={args.cireTheme} ground={args.ground}>
      {() => (
        <MessageThread
          messages={[]}
          loading
          openedBy={args.ground === "card" ? "them" : "me"}
          emptyHint="Hint"
          reply={{ onSend: noSend }}
        />
      )}
    </Panels>
  ),
};

/** A read that failed. */
export const Failed: Story<ThreadArgs> = {
  args: { cireTheme: "both", ground: "page" },
  controls,
  render: (args) => (
    <Panels theme={args.cireTheme} ground={args.ground}>
      {() => (
        <MessageThread
          messages={[]}
          error="Could not load messages. Please refresh."
          emptyHint="Hint"
        />
      )}
    </Panels>
  ),
};

/** The reply box: type into it to watch the send button spring in; a failed send's error under it. */
export const Reply: Story<ThreadArgs> = {
  args: { cireTheme: "both", ground: "page" },
  controls,
  render: (args) => (
    <Panels theme={args.cireTheme} ground={args.ground}>
      {() => (
        <div class="flex flex-col gap-6">
          <Caption name="Empty" value="No send button. Type to bring it in." />
          <MessageThread
            messages={[]}
            emptyHint="Your reply will start the thread."
            reply={{ onSend: () => new Promise((resolve) => window.setTimeout(resolve, 600)) }}
          />
          <Caption name="Failed" value="The words stay; the error shows under the box." />
          <MessageThread
            messages={[]}
            emptyHint="Your reply will start the thread."
            reply={{ onSend: noSend, error: "Your reply did not send. Try again." }}
          />
        </div>
      )}
    </Panels>
  ),
};
