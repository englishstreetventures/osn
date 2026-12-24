import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GuestEmailBox } from "../../src/components/GuestEmailBox";
import type { FamilyMember, MemberEmail, MemberMail } from "../../src/components/types";
import { description } from "../test-support/described";

const ada: FamilyMember = {
  guestId: "g-ada",
  firstName: "Ada",
  lastName: "Okafor",
  nickname: null,
  eventIds: [],
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("GuestEmailBox", () => {
  it("names the email box by the server's address refusal, and only by that", async () => {
    render(() => (
      <GuestEmailBox
        apiUrl="https://api.test"
        member={ada}
        mail={{ email: null, delivery: null }}
        onChange={() => {}}
        onMemberRequired={() => {}}
      />
    ));
    const field = screen.getByLabelText("Your email, Ada");
    fireEvent.input(field, { target: { value: "ada@" } });
    fireEvent.blur(field);
    expect(field.getAttribute("aria-describedby")?.split(" ")).toHaveLength(1);
    expect(description(field)).toMatch(/look like one email address/);
    expect(field.getAttribute("aria-invalid")).toBe("true");

    fireEvent.input(field, { target: { value: "ada@example.test" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /emails about this wedding/ }));
    expect(field.hasAttribute("aria-describedby")).toBe(false);
    expect(field.hasAttribute("aria-invalid")).toBe(false);

    fetchMock.mockResolvedValueOnce(Response.json({ error: "invalid_email" }, { status: 400 }));
    fireEvent.click(screen.getByRole("button", { name: "Add email" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/look like one email address/),
    );
    expect(description(field)).toMatch(/look like one email address/);
    expect(field.getAttribute("aria-invalid")).toBe("true");

    fireEvent.input(field, { target: { value: "ada@" } });
    fireEvent.blur(field);
    expect(field.getAttribute("aria-describedby")?.split(" ")).toHaveLength(2);
    fireEvent.input(field, { target: { value: "ada@example.test" } });

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    fireEvent.click(screen.getByRole("button", { name: "Add email" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/Couldn’t save your email/),
    );
    expect(field.hasAttribute("aria-describedby")).toBe(false);
    expect(field.hasAttribute("aria-invalid")).toBe(false);
  });

  describe("after the RSVP deadline", () => {
    const hostsAdded: MemberEmail = { address: "ada@example.test", source: "organiser_attested" };

    it("offers removal of a stored address and no way to change it", async () => {
      const onChange = vi.fn();
      render(() => (
        <GuestEmailBox
          apiUrl="https://api.test"
          member={ada}
          mail={{ email: hostsAdded, delivery: null }}
          closed
          onChange={onChange}
          onMemberRequired={() => {}}
        />
      ));
      expect(screen.getByText("ada@example.test")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Change email" })).toBeNull();
      expect(screen.queryByLabelText("Your email, Ada")).toBeNull();
      expect(screen.getByRole("status").textContent).toMatch(/RSVPs have closed/);
      expect(document.body.textContent).not.toMatch(/Change it if/);
      expect(document.body.textContent).toMatch(/Remove it to stop wedding emails to it/);

      fetchMock.mockResolvedValueOnce(Response.json({ email: null }));
      fireEvent.click(screen.getByRole("button", { name: "Remove email" }));
      await waitFor(() => expect(onChange).toHaveBeenCalledWith({ email: null, delivery: null }));
      expect(screen.getByRole("status").textContent).toMatch(/won’t email that address/);
      expect(screen.getByRole("status").textContent).not.toMatch(/add it again/);
      expect(screen.getByRole("status").textContent).toMatch(/RSVPs have closed/);
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading")));
    });

    it("offers the removed address back, and no other", async () => {
      const [mail, setMail] = createSignal<MemberMail>({ email: hostsAdded, delivery: null });
      render(() => (
        <GuestEmailBox
          apiUrl="https://api.test"
          member={ada}
          mail={mail()}
          closed
          onChange={setMail}
          onMemberRequired={() => {}}
        />
      ));
      fetchMock.mockResolvedValueOnce(Response.json({ email: null }));
      fireEvent.click(screen.getByRole("button", { name: "Remove email" }));
      const field = await screen.findByLabelText<HTMLInputElement>("Your email, Ada");
      expect(field.value).toBe("ada@example.test");
      expect(field.readOnly).toBe(true);

      fireEvent.click(screen.getByRole("checkbox", { name: /emails about this wedding/ }));
      fetchMock.mockResolvedValueOnce(
        Response.json({ email: { address: "ada@example.test", source: "guest" } }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Put it back" }));
      await waitFor(() =>
        expect(mail()).toEqual({
          email: { address: "ada@example.test", source: "guest" },
          delivery: null,
        }),
      );
      expect(screen.queryByLabelText("Your email, Ada")).toBeNull();
      expect(screen.getByText("ada@example.test")).toBeTruthy();
      expect(fetchMock.mock.calls.at(-1)![1]).toMatchObject({ method: "PUT" });
    });

    it("closes the form under a guest who is typing and moves focus to the heading", async () => {
      const [closed, setClosed] = createSignal(false);
      render(() => (
        <GuestEmailBox
          apiUrl="https://api.test"
          member={ada}
          mail={{ email: null, delivery: null }}
          closed={closed()}
          onChange={() => {}}
          onMemberRequired={() => {}}
        />
      ));
      const field = screen.getByLabelText("Your email, Ada");
      field.focus();
      expect(document.activeElement).toBe(field);
      setClosed(true);
      await waitFor(() => expect(screen.queryByLabelText("Your email, Ada")).toBeNull());
      expect(screen.getByRole("status").textContent).toMatch(/RSVPs have closed/);
      expect(document.activeElement).toBe(screen.getByRole("heading"));
    });

    it("moves focus to the heading only from the box or from nowhere", async () => {
      const loadedClosed = render(() => (
        <GuestEmailBox
          apiUrl="https://api.test"
          member={ada}
          mail={{ email: null, delivery: null }}
          closed
          onChange={() => {}}
          onMemberRequired={() => {}}
        />
      ));
      expect(document.activeElement).not.toBe(screen.getByRole("heading"));
      loadedClosed.unmount();

      const [closed, setClosed] = createSignal(false);
      const elsewhere = document.createElement("button");
      document.body.append(elsewhere);
      render(() => (
        <GuestEmailBox
          apiUrl="https://api.test"
          member={ada}
          mail={{ email: null, delivery: null }}
          closed={closed()}
          onChange={() => {}}
          onMemberRequired={() => {}}
        />
      ));
      elsewhere.focus();
      setClosed(true);
      await waitFor(() => expect(screen.queryByLabelText("Your email, Ada")).toBeNull());
      expect(document.activeElement).toBe(elsewhere);
      elsewhere.remove();
    });

    it("keeps the form after a 403 that is not the deadline's", async () => {
      render(() => (
        <GuestEmailBox
          apiUrl="https://api.test"
          member={ada}
          mail={{ email: null, delivery: null }}
          onChange={() => {}}
          onMemberRequired={() => {}}
        />
      ));
      fireEvent.input(screen.getByLabelText("Your email, Ada"), {
        target: { value: "ada@example.test" },
      });
      fireEvent.click(screen.getByRole("checkbox", { name: /emails about this wedding/ }));
      fetchMock.mockResolvedValueOnce(Response.json({ error: "not_a_guest" }, { status: 403 }));
      fireEvent.click(screen.getByRole("button", { name: "Add email" }));
      await waitFor(() =>
        expect(screen.getByRole("alert").textContent).toMatch(/Couldn’t save your email/),
      );
      expect(screen.getByLabelText("Your email, Ada")).toBeTruthy();
    });

    it("closes the form when the server says RSVPs have closed", async () => {
      render(() => (
        <GuestEmailBox
          apiUrl="https://api.test"
          member={ada}
          mail={{ email: null, delivery: null }}
          onChange={() => {}}
          onMemberRequired={() => {}}
        />
      ));
      fireEvent.input(screen.getByLabelText("Your email, Ada"), {
        target: { value: "ada@example.test" },
      });
      fireEvent.click(screen.getByRole("checkbox", { name: /emails about this wedding/ }));
      fetchMock.mockResolvedValueOnce(Response.json({ error: "rsvp_closed" }, { status: 403 }));
      fireEvent.click(screen.getByRole("button", { name: "Add email" }));
      await waitFor(() => expect(screen.queryByLabelText("Your email, Ada")).toBeNull());
      expect(screen.getByRole("status").textContent).toBe(
        "RSVPs have closed, so we can’t take a new email address.",
      );
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  function renderBox(initial: MemberMail, closed = false) {
    const [mail, setMail] = createSignal(initial);
    render(() => (
      <GuestEmailBox
        apiUrl="https://api.test"
        member={ada}
        mail={mail()}
        closed={closed}
        onChange={setMail}
        onMemberRequired={() => {}}
      />
    ));
    return { mail, setMail, box: screen.getByRole("region", { name: "Wedding emails" }) };
  }
  const own: MemberEmail = { address: "ada@example.test", source: "guest" };
  const sent = () =>
    JSON.parse((fetchMock.mock.calls.at(-1)![1] as RequestInit).body as string) as unknown;

  it("says who gave the address and what it is for, and promises no email", () => {
    const { box } = renderBox({ email: own, delivery: null });
    expect(box.textContent).toMatch(/You added this\. It is for your hosts’ emails/);
    expect(box.textContent).not.toMatch(/stopped|musubi/);
    expect(screen.queryByRole("button", { name: "Start emails again" })).toBeNull();
  });

  it("says that the hosts gave the address, and what can be done with it", () => {
    const { box } = renderBox({
      email: { address: "ada@example.test", source: "organiser_attested" },
      delivery: null,
    });
    expect(box.textContent).toMatch(
      /Your hosts added this\. Change it if it’s wrong, or remove it to stop wedding emails to it\./,
    );
  });

  it("says that an address the member gave is deleted once removed", async () => {
    const { mail } = renderBox({ email: own, delivery: null });
    fetchMock.mockResolvedValueOnce(Response.json({ email: null }));
    fireEvent.click(screen.getByRole("button", { name: "Remove email" }));
    await waitFor(() => expect(mail()).toEqual({ email: null, delivery: null }));
    expect(screen.getByRole("status").textContent).toBe(
      "Removed. We’ve deleted that address from your invitation.",
    );
  });

  describe("with emails to the address stopped", () => {
    it.each([
      ["before", false],
      ["after", true],
    ])("starts them again with a fresh consent, %s RSVPs close", async (_, closed) => {
      const { mail, box } = renderBox({ email: own, delivery: "stopped" }, closed);
      expect(box.textContent).toMatch(/You added this\. Wedding emails to it are stopped\./);
      fireEvent.click(screen.getByRole("button", { name: "Start emails again" }));

      const field = await screen.findByLabelText<HTMLInputElement>("Your email, Ada");
      expect(field.value).toBe("ada@example.test");
      expect(field.readOnly).toBe(true);
      await waitFor(() => expect(document.activeElement).toBe(field));
      const start = screen.getByRole("button", { name: "Start emails again" });
      expect(start.getAttribute("aria-disabled")).toBe("true");
      expect(description(start)).toBe("To start them, tick the box above.");
      fireEvent.click(start);
      expect(fetchMock).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("checkbox", { name: /emails about this wedding/ }));
      fetchMock.mockResolvedValueOnce(Response.json({ email: own }));
      fireEvent.click(start);
      await waitFor(() => expect(mail()).toEqual({ email: own, delivery: null }));
      expect(sent()).toMatchObject({ memberGuestId: "g-ada", email: "ada@example.test" });
      expect(box.textContent).not.toMatch(/are stopped/);
      expect(screen.getByRole("status").textContent).toMatch(
        /You’ve asked for wedding emails to this address again\./,
      );
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading")));
    });

    it("keeps its form, and the guest's place in it, when RSVPs close meanwhile", async () => {
      const [closed, setClosed] = createSignal(false);
      render(() => (
        <GuestEmailBox
          apiUrl="https://api.test"
          member={ada}
          mail={{ email: own, delivery: "stopped" }}
          closed={closed()}
          onChange={() => {}}
          onMemberRequired={() => {}}
        />
      ));
      fireEvent.click(screen.getByRole("button", { name: "Start emails again" }));
      const tick = await screen.findByRole("checkbox", { name: /emails about this wedding/ });
      tick.focus();
      setClosed(true);
      await waitFor(() =>
        expect(screen.getByRole("status").textContent).toMatch(/RSVPs have closed/),
      );
      expect(document.activeElement).toBe(tick);
    });

    it("can be left as it is, with nothing sent", async () => {
      const { box } = renderBox({ email: own, delivery: "stopped" });
      fireEvent.click(screen.getByRole("button", { name: "Start emails again" }));
      fireEvent.click(await screen.findByRole("button", { name: "Keep it as it is" }));
      await waitFor(() => expect(box.textContent).toMatch(/Wedding emails to it are stopped\./));
      expect(fetchMock).not.toHaveBeenCalled();
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading")));
    });

    it.each([
      [
        "the save leaves them stopped",
        false,
        () => Response.json({ email: own, delivery: "stopped" }),
      ],
      [
        "RSVPs have closed and the stop was not this member's",
        true,
        () => Response.json({ error: "rsvp_closed" }, { status: 403 }),
      ],
    ])("says someone else has to start them when %s", async (_, closed, answer) => {
      const { mail, box } = renderBox({ email: own, delivery: "stopped" }, closed);
      fireEvent.click(screen.getByRole("button", { name: "Start emails again" }));
      fireEvent.click(await screen.findByRole("checkbox", { name: /emails about this wedding/ }));
      fetchMock.mockResolvedValueOnce(answer());
      fireEvent.click(screen.getByRole("button", { name: "Start emails again" }));
      await waitFor(() =>
        expect(screen.getByRole("status").textContent).toMatch(
          closed
            ? /^These emails are still stopped\. Someone else on your invitation stopped them\. They can start them again under their own name\./
            : /^These emails are still stopped\. Someone else on your invitation stopped them\. They can start them again under their own name, or you can use a different address\.$/,
        ),
      );
      expect(screen.queryByLabelText("Your email, Ada")).toBeNull();
      expect(box.textContent).toMatch(/Wedding emails to it are stopped\./);
      expect(mail().delivery).toBe("stopped");
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading")));
    });

    it("keeps the form and what was ticked when the save fails", async () => {
      renderBox({ email: own, delivery: "stopped" });
      fireEvent.click(screen.getByRole("button", { name: "Start emails again" }));
      fireEvent.click(await screen.findByRole("checkbox", { name: /emails about this wedding/ }));
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
      fireEvent.click(screen.getByRole("button", { name: "Start emails again" }));
      await waitFor(() =>
        expect(screen.getByRole("alert").textContent).toMatch(/Couldn’t save your email/),
      );
      expect(
        screen.getByRole<HTMLInputElement>("checkbox", { name: /emails about this wedding/ })
          .checked,
      ).toBe(true);
    });

    it("is stopped no longer once the address is removed", async () => {
      const { mail } = renderBox({ email: own, delivery: "stopped" });
      fetchMock.mockResolvedValueOnce(Response.json({ email: null }));
      fireEvent.click(screen.getByRole("button", { name: "Remove email" }));
      await waitFor(() => expect(mail()).toEqual({ email: null, delivery: null }));
    });

    it("offers a different address in an open form, and takes what the server says of it", async () => {
      const { mail } = renderBox({ email: own, delivery: "stopped" });
      fireEvent.click(screen.getByRole("button", { name: "Change email" }));
      const field = await screen.findByLabelText<HTMLInputElement>("Your email, Ada");
      expect(field.readOnly).toBe(false);
      fireEvent.input(field, { target: { value: "new@example.test" } });
      fireEvent.click(screen.getByRole("checkbox", { name: /emails about this wedding/ }));
      const next = { address: "new@example.test", source: "guest" as const };
      fetchMock.mockResolvedValueOnce(Response.json({ email: next }));
      fireEvent.click(screen.getByRole("button", { name: "Use this email" }));
      await waitFor(() => expect(mail()).toEqual({ email: next, delivery: null }));
      expect(screen.getByRole("status").textContent).toBe("Saved.");
    });
  });

  describe("with the address unsubscribed", () => {
    const NOTE =
      "We’ll ask you by email to confirm this address, once a day at most. No other wedding email comes to it until you do.";
    const LEAD =
      "These emails were stopped from a link in one, so we deleted your address. If you want them again, add it here. You’ll then need to confirm it by email.";
    const add = (address: string) => {
      fireEvent.input(screen.getByLabelText("Your email, Ada"), { target: { value: address } });
      fireEvent.click(screen.getByRole("checkbox", { name: /emails about this wedding/ }));
    };

    it.each([
      ["before", false, "Add email"],
      ["after", true, "Put it back"],
    ])("says why it is gone and takes it again, %s RSVPs close", async (_, closed, button) => {
      const { mail, box } = renderBox({ email: null, delivery: "unsubscribed" }, closed);
      expect(box.textContent).toContain(LEAD);
      expect(box.textContent).not.toMatch(/Optional/);
      expect(screen.getByLabelText<HTMLInputElement>("Your email, Ada").readOnly).toBe(false);
      add("ada@example.test");
      fetchMock.mockResolvedValueOnce(
        Response.json({ email: own, delivery: "unsubscribed", emailComing: true }),
      );
      fireEvent.click(screen.getByRole("button", { name: button }));
      await waitFor(() => expect(mail()).toEqual({ email: own, delivery: "unsubscribed" }));
      expect(sent()).toMatchObject({ memberGuestId: "g-ada", email: "ada@example.test" });
      expect(screen.getByRole("status").textContent?.startsWith(NOTE)).toBe(true);
      expect(box.textContent).toContain(
        "You added this. It was unsubscribed from these emails, so it gets none until you confirm it by email.",
      );
    });

    it("says nothing of confirming when the address given instead needs none", async () => {
      const { mail, box } = renderBox({ email: null, delivery: "unsubscribed" });
      add("new@example.test");
      const next = { address: "new@example.test", source: "guest" as const };
      fetchMock.mockResolvedValueOnce(Response.json({ email: next }));
      fireEvent.click(screen.getByRole("button", { name: "Add email" }));
      await waitFor(() => expect(mail()).toEqual({ email: next, delivery: null }));
      expect(screen.getByRole("status").textContent).toBe("Saved.");
      expect(box.textContent).not.toMatch(/confirm/);
    });

    it("says that another address is refused once RSVPs have closed, and keeps the form", async () => {
      renderBox({ email: null, delivery: "unsubscribed" }, true);
      add("new@example.test");
      fetchMock.mockResolvedValueOnce(Response.json({ error: "rsvp_closed" }, { status: 403 }));
      fireEvent.click(screen.getByRole("button", { name: "Put it back" }));
      await waitFor(() =>
        expect(screen.getByRole("alert").textContent).toContain(
          "RSVPs have closed, so we can only take back the address you had.",
        ),
      );
      expect(screen.getByLabelText<HTMLInputElement>("Your email, Ada").value).toBe(
        "new@example.test",
      );
    });

    it("moves focus to the heading when RSVPs close on a guest whose address is held", async () => {
      const [closed, setClosed] = createSignal(false);
      render(() => (
        <GuestEmailBox
          apiUrl="https://api.test"
          member={ada}
          mail={{ email: own, delivery: "unsubscribed" }}
          closed={closed()}
          onChange={() => {}}
          onMemberRequired={() => {}}
        />
      ));
      const inside = screen.getAllByRole("button")[0]!;
      inside.focus();
      expect(document.activeElement).toBe(inside);
      setClosed(true);
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading")));
    });

    it("keeps its form, and the guest's place in it, when RSVPs close meanwhile", async () => {
      const [closed, setClosed] = createSignal(false);
      render(() => (
        <GuestEmailBox
          apiUrl="https://api.test"
          member={ada}
          mail={{ email: null, delivery: "unsubscribed" }}
          closed={closed()}
          onChange={() => {}}
          onMemberRequired={() => {}}
        />
      ));
      const field = screen.getByLabelText("Your email, Ada");
      field.focus();
      setClosed(true);
      await waitFor(() =>
        expect(screen.getByRole("status").textContent).toMatch(/RSVPs have closed/),
      );
      expect(document.activeElement).toBe(field);
    });

    it("asks again when its guest starts the emails, and says what comes", async () => {
      const { mail } = renderBox({ email: own, delivery: "unsubscribed" });
      fireEvent.click(screen.getByRole("button", { name: "Start emails again" }));
      fireEvent.click(await screen.findByRole("checkbox", { name: /emails about this wedding/ }));
      fetchMock.mockResolvedValueOnce(
        Response.json({ email: own, delivery: "unsubscribed", emailComing: true }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Start emails again" }));
      await waitFor(() => expect(screen.getByRole("status").textContent).toBe(NOTE));
      expect(mail()).toEqual({ email: own, delivery: "unsubscribed" });
      expect(sent()).toMatchObject({ email: "ada@example.test" });
    });
  });

  describe("with the member's musubi account linked", () => {
    const toAccount =
      /While your musubi account is linked, any wedding emails go to its email address\./;

    it("says the emails go to the account, not to the stored address", async () => {
      const { mail, box } = renderBox({ email: own, delivery: "account" });
      expect(box.textContent).toMatch(toAccount);
      expect(box.textContent).toMatch(/We use this one only if we have none for that account\./);
      expect(screen.queryByRole("button", { name: "Start emails again" })).toBeNull();
      fetchMock.mockResolvedValueOnce(Response.json({ email: null }));
      fireEvent.click(screen.getByRole("button", { name: "Remove email" }));
      await waitFor(() => expect(mail()).toEqual({ email: null, delivery: "account" }));
    });

    it("says it to a member with no address too, as soon as they link", async () => {
      const { box, setMail } = renderBox({ email: null, delivery: null });
      expect(box.textContent).not.toMatch(/musubi/);
      setMail({ email: null, delivery: "account" });
      await waitFor(() => expect(box.textContent).toMatch(toAccount));
      expect(box.textContent).toMatch(
        /An address you add here is used only if we have none for that account\./,
      );
      expect(box.textContent).not.toMatch(/Optional\. Add your email/);
    });
  });
});
