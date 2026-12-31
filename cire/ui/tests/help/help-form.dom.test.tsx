import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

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
const type = (field: HTMLElement, value: string) => fireEvent.input(field, { target: { value } });

function described(field: HTMLElement): string {
  const ids = field.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}

function form(over: Partial<HelpFormProps> = {}) {
  const onSend = vi.fn<HelpFormProps["onSend"]>(async () => SENT);
  const onRemoveAbout = vi.fn();
  render(() => (
    <HelpForm
      about={{ page: "Guests", subject: "Rosa & Viktor", reason: "Our plan is full" }}
      onRemoveAbout={onRemoveAbout}
      address="optional"
      supportEmail={SUPPORT}
      onSend={onSend}
      {...over}
    />
  ));
  return { onSend, onRemoveAbout };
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
    fireEvent.submit(box().form!);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(sendButton().textContent).toBe("Sending…");

    first.resolve({ ok: false, reason: "failed" });
    await screen.findByRole("alert");
    expect(sendButton().textContent).toBe("Send");
    fireEvent.click(sendButton());
    expect(onSend).toHaveBeenCalledTimes(2);
  });

  it("sends the words trimmed, what they are about, and no address when none was typed", () => {
    const { onSend } = form();
    expect(addressField().value).toBe("");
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
    const { onSend, onRemoveAbout } = form();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(onRemoveAbout).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Our plan is full")).toBeNull();
    expect(document.activeElement).toBe(box());
    type(box(), TEXT);
    fireEvent.click(sendButton());
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ withAbout: false }));
  });

  it("holds what is being sent still until the answer comes", async () => {
    const first = deferred<SendOutcome>();
    const { onRemoveAbout } = form({ onSend: () => first.promise });
    type(box(), TEXT);
    fireEvent.click(sendButton());
    expect(box().readOnly).toBe(true);
    expect(addressField().readOnly).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(onRemoveAbout).not.toHaveBeenCalled();
    first.resolve({ ok: false, reason: "failed" });
    await screen.findByRole("alert");
    expect(box().readOnly).toBe(false);
    expect(addressField().readOnly).toBe(false);
  });
});

describe("a send that fails", () => {
  const FAILURES: readonly (readonly [string, HelpFormProps["onSend"], RegExp])[] = [
    ["failed", async () => ({ ok: false, reason: "failed" }), /still here\.$/],
    ["too many", async () => ({ ok: false, reason: "too_many" }), /today\.$/],
    ["signed out", async () => ({ ok: false, reason: "signed_out" }), /signed out/],
    ["off", async () => ({ ok: false, reason: "off" }), /closed for now/],
    ["a send that throws", () => Promise.reject(new Error("offline")), /still here\.$/],
  ];

  it.each(FAILURES)(
    "keeps the words and the address, says why, takes focus and shows where to write: %s",
    async (_, onSend, why) => {
      form({ onSend });
      type(box(), TEXT);
      type(addressField(), ADDRESS);
      fireEvent.click(sendButton());
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(NOT_SENT);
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
});

describe("a send that goes through", () => {
  it("puts focus on the reference, in place of the form", async () => {
    form();
    type(box(), TEXT);
    fireEvent.click(sendButton());
    const reference = await screen.findByText(REFERENCE);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(reference)).toBe(true);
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
    const said = reference.closest("[role=group]");
    expect(said?.textContent).toContain(words);
    expect(said?.textContent?.includes("account menu")).toBe(address === "optional");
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
  const announced = () =>
    within(document.body)
      .getAllByRole("status")
      .map((el) => el.textContent)
      .join("");

  it.each([
    [3599, null, ""],
    [3600, "400 characters left.", "Fewer than 400 characters left"],
    [3999, "1 character left.", "Fewer than 100 characters left"],
    [4000, "0 characters left.", "Fewer than 100 characters left"],
    [4001, "1 character too many.", "Your message is too long"],
  ])("at %i characters", (length, shown, said) => {
    form();
    type(box(), `${"a".repeat(length)}  `);
    expect(described(box()).match(/\d+ character.*/)?.[0] ?? null).toBe(shown);
    expect(announced()).toBe(said);
  });
});
