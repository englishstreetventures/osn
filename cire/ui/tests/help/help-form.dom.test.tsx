import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { HelpAbout } from "../../src/help/about";
import HelpForm, { type HelpFormProps, type SendOutcome } from "../../src/help/help-form";
import { deferred } from "../test-support/deferred";

afterEach(cleanup);

const SUPPORT = "support@example.test";
const REFERENCE = "CS-7K4M2Q";
const TEXT = "My import stopped halfway.";
const ADDRESS = "ana@example.test";
const NOT_SENT = "We couldn't send this. Your message is still here.";
const SENT: SendOutcome = { ok: true, reference: REFERENCE };

const box = () => screen.getByLabelText<HTMLTextAreaElement>("How can we help?");
const addressField = () => screen.getByLabelText<HTMLInputElement>(/^Your email address/);
const sendButton = () => screen.getByRole("button", { name: /^Send/ });
const waiting = () => screen.queryByRole("button", { name: "Sending…" });
const elsewhere = () => screen.getByRole("button", { name: "Elsewhere" });
const type = (field: HTMLElement, value: string) => fireEvent.input(field, { target: { value } });

function described(field: HTMLElement): string {
  const ids = field.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}

const announced = () =>
  within(document.body)
    .getAllByRole("status")
    .map((el) => el.textContent)
    .join("");

function form(over: Partial<HelpFormProps> = {}) {
  const onSend = vi.fn<HelpFormProps["onSend"]>(async () => SENT);
  render(() => (
    <>
      <HelpForm
        about={{ page: "Guests", subject: "Rosa & Viktor", reason: "Our plan is full" }}
        address="optional"
        supportEmail={SUPPORT}
        onSend={onSend}
        {...over}
      />
      <button type="button">Elsewhere</button>
    </>
  ));
  return { onSend };
}

const supportLink = () => screen.getByRole("link", { name: SUPPORT });

describe("sending", () => {
  it("makes one call for two presses, and takes another once the first has failed", async () => {
    const first = deferred<SendOutcome>();
    const onSend = vi.fn<HelpFormProps["onSend"]>(() => first.promise);
    form({ onSend });
    type(box(), TEXT);
    fireEvent.click(sendButton());
    fireEvent.click(sendButton());
    expect(fireEvent.submit(box().form!)).toBe(false);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(waiting()).not.toBeNull();

    first.resolve({ ok: false, reason: "failed" });
    await screen.findByRole("alert");
    expect(waiting()).toBeNull();
    fireEvent.click(sendButton());
    expect(onSend).toHaveBeenCalledTimes(2);
  });

  it("sends the words trimmed, what they are about, and no address when none was typed", () => {
    const { onSend } = form();
    expect(addressField().value).toBe("");
    expect(addressField().getAttribute("autocomplete")).toBe("email");
    expect(box().getAttribute("autocomplete")).toBe("off");
    expect(described(box())).toContain("Please leave out card numbers and health details.");
    type(box(), `  ${TEXT}\n`);
    fireEvent.click(sendButton());
    expect(onSend).toHaveBeenCalledWith({ text: TEXT, replyTo: undefined, withAbout: true });
  });

  it("sends the address trimmed", () => {
    const { onSend } = form();
    type(box(), TEXT);
    type(addressField(), ` ${ADDRESS} `);
    fireEvent.click(sendButton());
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ replyTo: ADDRESS }));
  });

  it("leaves what it is about out once removed, and moves focus to the box", () => {
    const { onSend } = form();
    const remove = screen.getByRole("button", { name: "Remove" });
    expect(described(remove)).toContain("Our plan is full");
    fireEvent.click(remove);
    expect(screen.queryByText("Our plan is full")).toBeNull();
    expect(document.activeElement).toBe(box());
    type(box(), TEXT);
    fireEvent.click(sendButton());
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ withAbout: false }));
  });

  describe("once what it is about is removed", () => {
    const GUESTS = { page: "Guests", subject: "Rosa & Viktor", subjectId: "wed_a" };
    const UNNAMED = { page: "Guests", subjectId: "wed_a" };

    function removed(from: HelpAbout) {
      const [about, setAbout] = createSignal<HelpAbout | undefined>(from);
      const { onSend } = form({
        get about() {
          return about();
        },
      });
      type(box(), TEXT);
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
      const move = (next: HelpAbout | undefined) => {
        setAbout(next);
        flush();
      };
      return { onSend, move };
    }

    it.each([
      ["page", { ...GUESTS, page: "Budget" }],
      ["reason", { ...GUESTS, reason: "Our plan is full" }],
      ["subject", { ...GUESTS, subject: "Anna & Ben", subjectId: "wed_b" }],
      ["subject of the same name", { ...GUESTS, subjectId: "wed_b" }],
      ["subject whose name is not read yet", { page: "Guests", subjectId: "wed_b" }],
    ])("shows, and sends, another %s, with the words kept", (_what, next) => {
      const { onSend, move } = removed(GUESTS);
      move(next);
      expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
      expect(box().value).toBe(TEXT);
      fireEvent.click(sendButton());
      expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ withAbout: true }));
    });

    it("keeps it out while the same is asked, when its name arrives, and when it changes", () => {
      const { onSend, move } = removed(UNNAMED);
      move({ ...UNNAMED });
      move(GUESTS);
      move({ ...GUESTS, subject: "Rosa and Viktor" });
      expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
      fireEvent.click(sendButton());
      expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ withAbout: false }));
    });
  });

  it("says nothing of what it is about when it is about nothing, and sends that", () => {
    const { onSend } = form({ about: undefined });
    expect(screen.queryByText("What this is about")).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    type(box(), TEXT);
    fireEvent.click(sendButton());
    expect(onSend).toHaveBeenCalledWith({ text: TEXT, replyTo: undefined, withAbout: false });
  });

  it("holds what is being sent still until the answer comes", async () => {
    const first = deferred<SendOutcome>();
    form({ onSend: () => first.promise });
    type(box(), TEXT);
    fireEvent.click(sendButton());
    expect(box().readOnly).toBe(true);
    expect(addressField().readOnly).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText("Our plan is full")).toBeTruthy();
    first.resolve({ ok: false, reason: "failed" });
    await screen.findByRole("alert");
    expect(box().readOnly).toBe(false);
    expect(addressField().readOnly).toBe(false);
  });

  it.each([
    ["sent", SENT, "Your message is sent."],
    ["not sent", { ok: false, reason: "failed" }, ""],
    ["an address refused", { ok: false, reason: "bad_address" }, ""],
  ] as const)("leaves focus where the person has moved it: %s", async (_, outcome, said) => {
    const answer = deferred<SendOutcome>();
    form({ onSend: () => answer.promise });
    type(box(), TEXT);
    type(addressField(), ADDRESS);
    fireEvent.click(sendButton());
    elsewhere().focus();
    answer.resolve(outcome);
    await waitFor(() => expect(waiting()).toBeNull());
    expect(document.activeElement).toBe(elsewhere());
    expect(announced()).toBe(said);
  });
});

describe("what the form says of itself", () => {
  it.each([
    ["optional", true],
    ["required", false],
  ] as const)("tells only a signed-in person that no one else sees it: %s", (address, alone) => {
    form({ address });
    expect(document.body.textContent).toContain("A person reads every request.");
    expect(document.body.textContent?.includes("Only you can see this one.")).toBe(alone);
    expect(addressField().getAttribute("aria-required")).toBe(alone ? null : "true");
    expect(screen.queryByLabelText("Your email address (optional)") !== null).toBe(alone);
    expect(described(addressField())).toMatch(
      alone ? /^We'll email you when there's an answer\./ : /it's the only way we can reach you\.$/,
    );
  });
});

describe("a send that fails", () => {
  const FAILURES: readonly (readonly [string, HelpFormProps["onSend"], RegExp, RegExp])[] = [
    ["failed", async () => ({ ok: false, reason: "failed" }), /^Error/, /still here\.$/],
    ["too many", async () => ({ ok: false, reason: "too_many" }), /^Warning/, /today\.$/],
    ["signed out", async () => ({ ok: false, reason: "signed_out" }), /^Error/, /signed out/],
    ["off", async () => ({ ok: false, reason: "off" }), /^Error/, /closed for now/],
    ["a send that throws", () => Promise.reject(new Error("offline")), /^Error/, /still here\.$/],
  ];

  it.each(FAILURES)(
    "keeps the words and the address, says why, takes focus and shows where to write: %s",
    async (_, onSend, mark, why) => {
      form({ onSend });
      type(box(), TEXT);
      type(addressField(), ADDRESS);
      fireEvent.click(sendButton());
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(NOT_SENT);
      expect(alert.textContent).toMatch(mark);
      expect(alert.textContent).toMatch(why);
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement?.contains(alert)).toBe(true);
      expect(document.activeElement?.contains(supportLink())).toBe(true);
      expect(supportLink().getAttribute("href")).toBe(`mailto:${SUPPORT}`);
      expect(box().value).toBe(TEXT);
      expect(addressField().value).toBe(ADDRESS);
    },
  );

  it("says the same failure again, and takes focus again", async () => {
    form({ onSend: async () => ({ ok: false, reason: "failed" }) });
    type(box(), TEXT);
    fireEvent.click(sendButton());
    const first = await screen.findByRole("alert");
    sendButton().focus();
    fireEvent.click(sendButton());
    await waitFor(() => expect(screen.getByRole("alert")).not.toBe(first));
    expect(document.activeElement?.contains(screen.getByRole("alert"))).toBe(true);
  });

  it("takes its line away once the next press is stopped at a field", async () => {
    form({ onSend: async () => ({ ok: false, reason: "failed" }) });
    type(box(), TEXT);
    fireEvent.click(sendButton());
    await screen.findByText(NOT_SENT, { exact: false });
    type(addressField(), "nobody");
    fireEvent.click(sendButton());
    expect(screen.queryByText(NOT_SENT, { exact: false })).toBeNull();
    expect(described(addressField())).toContain("We can't write to this address.");
  });

  it("takes its line away once the service refuses the address", async () => {
    const onSend = vi.fn<HelpFormProps["onSend"]>();
    onSend.mockResolvedValueOnce({ ok: false, reason: "failed" });
    onSend.mockResolvedValueOnce({ ok: false, reason: "bad_address" });
    form({ onSend });
    type(box(), TEXT);
    type(addressField(), ADDRESS);
    fireEvent.click(sendButton());
    await screen.findByText(NOT_SENT, { exact: false });
    fireEvent.click(sendButton());
    await waitFor(() => expect(addressField().getAttribute("aria-invalid")).toBe("true"));
    expect(screen.queryByText(NOT_SENT, { exact: false })).toBeNull();
  });
});

describe("a send that goes through", () => {
  it("puts focus on the reference, in place of the form", async () => {
    form();
    type(box(), TEXT);
    fireEvent.click(sendButton());
    const reference = await screen.findByText(REFERENCE);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(reference)).toBe(true);
    expect(announced()).toBe("");
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: `Your message is sent. Your reference is ${REFERENCE}` }),
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(/We'll email/)).toBeNull();
  });

  it.each([
    ["optional", `We'll email ${ADDRESS} when there's an answer.`],
    ["required", `We'll email the answer to ${ADDRESS}.`],
  ] as const)("repeats the address so a typing mistake shows: %s", async (address, words) => {
    form({ address });
    type(box(), TEXT);
    type(addressField(), ADDRESS);
    fireEvent.click(sendButton());
    const reference = await screen.findByText(REFERENCE);
    const said = reference.closest("section");
    expect(said?.textContent).toContain(words);
    expect(said?.textContent?.includes("account menu")).toBe(address === "optional");
  });

  it("goes on saying where the answer is when the person is signed out after sending", async () => {
    const [address, setAddress] = createSignal<HelpFormProps["address"]>("optional");
    form({
      get address() {
        return address();
      },
    });
    type(box(), TEXT);
    fireEvent.click(sendButton());
    const reference = await screen.findByText(REFERENCE);
    setAddress("required");
    flush();
    expect(reference.closest("section")?.textContent).toContain("account menu");
    expect(screen.queryByText(/We'll email/)).toBeNull();
  });
});

describe("what is not sent", () => {
  it.each([
    ["an empty message", " \n ", "Write your message first."],
    [
      "a message past the limit",
      "a".repeat(4001),
      "Your message is too long. Shorten it to 4,000 characters.",
    ],
  ])("%s, whose words sit by the box, which takes focus", (_, text, words) => {
    const { onSend } = form();
    type(box(), text);
    fireEvent.click(sendButton());
    expect(onSend).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box());
    expect(box().getAttribute("aria-invalid")).toBe("true");
    expect(described(box())).toContain(words);
    expect(box().value).toBe(text);

    type(box(), TEXT);
    expect(box().getAttribute("aria-invalid")).toBeNull();
  });

  const BAD = "We can't write to this address. Check it for a typing mistake.";
  it.each([
    ["a mistyped address", "optional", "ana@one@two.test", BAD],
    ["a missing address", "required", "", "Enter your email address, so we can answer you."],
  ] as const)(
    "%s, whose words sit by the address, which takes focus",
    (_, address, typed, words) => {
      const { onSend } = form({ address });
      type(box(), TEXT);
      type(addressField(), typed);
      fireEvent.click(sendButton());
      expect(onSend).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(addressField());
      expect(described(addressField())).toContain(words);
      expect(supportLink().getAttribute("href")).toBe(`mailto:${SUPPORT}`);
      expect(box().value).toBe(TEXT);
      expect(box().getAttribute("aria-invalid")).toBeNull();

      type(addressField(), ADDRESS);
      expect(addressField().getAttribute("aria-invalid")).toBeNull();
      expect(screen.queryByRole("link", { name: SUPPORT })).toBeNull();
    },
  );

  it("both fields, when both are wrong: focus goes to the first", () => {
    const { onSend } = form({ address: "required" });
    fireEvent.click(sendButton());
    expect(onSend).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box());
    expect(described(box())).toContain("Write your message first.");
    expect(described(addressField())).toContain("Enter your email address, so we can answer you.");
  });

  it.each([
    ["the message", "", ""],
    ["the address", TEXT, "nobody"],
  ])("says why again at a second Enter with nothing changed: %s", (_, text, address) => {
    form();
    type(box(), text);
    type(addressField(), address);
    fireEvent.submit(box().form!);
    const first = screen.getByRole("alert");
    fireEvent.submit(box().form!);
    expect(screen.getByRole("alert")).not.toBe(first);
    expect(screen.getByRole("alert").textContent).toBe(first.textContent);
  });

  it("an address the service refuses is marked the same way, and stays", async () => {
    form({ onSend: async () => ({ ok: false, reason: "bad_address" }) });
    type(box(), TEXT);
    type(addressField(), ADDRESS);
    fireEvent.click(sendButton());
    await waitFor(() => expect(addressField().getAttribute("aria-invalid")).toBe("true"));
    expect(document.activeElement).toBe(addressField());
    expect(described(addressField())).toContain(BAD);
    expect(supportLink().getAttribute("href")).toBe(`mailto:${SUPPORT}`);
    expect(addressField().value).toBe(ADDRESS);
    expect(box().value).toBe(TEXT);
  });
});

describe("the room left", () => {
  it.each([
    [3599, null, ""],
    [3600, "400 characters left.", "400 characters or fewer left"],
    [3899, "101 characters left.", "400 characters or fewer left"],
    [3900, "100 characters left.", "100 characters or fewer left"],
    [3999, "1 character left.", "100 characters or fewer left"],
    [4000, "0 characters left.", "100 characters or fewer left"],
    [4001, "1 character too many.", "Your message is too long"],
  ])("at %i characters", (length, shown, said) => {
    form();
    type(box(), `${"a".repeat(length)}  `);
    expect(described(box()).match(/\d+ character.*/)?.[0] ?? null).toBe(shown);
    expect(announced()).toBe(said);
  });
});
