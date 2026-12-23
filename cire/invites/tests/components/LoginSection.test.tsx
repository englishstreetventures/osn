import { cleanup, fireEvent, render, waitFor } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CLAIM_SESSION_EVENT } from "../../src/components/claim-session";
import {
  returningHousehold,
  setReturningHousehold,
} from "../../src/components/returning-household";
import type { RsvpDeadlineState } from "../../src/components/rsvp-deadline";
import type {
  AccountLinkState,
  ClaimResult,
  FamilyMember,
  RsvpDeadline,
  RsvpSummary,
} from "../../src/components/types";
import { description } from "../test-support/described";
import { LOGIN_PANELS, LoginSection } from "../test-support/login-section";

vi.mock("../../src/components/PulseAccountLink", () => ({
  PulseAccountLink: (props: {
    apiUrl: string;
    member: FamilyMember;
    state: AccountLinkState;
    class?: string;
  }) => (
    <div
      data-testid="pulse-account-link-stub"
      class={props.class}
      data-api-url={props.apiUrl}
      data-member={props.member.guestId}
      data-signed-in={String(props.state.signedIn)}
      data-linked={props.state.linkedGuestIds.join(",")}
    />
  ),
}));

vi.mock("../../src/components/PlusOnePrompt", () => ({
  PlusOnePrompt: (props: {
    apiUrl: string;
    members: FamilyMember[];
    closed: boolean;
    class?: string;
    onChange: (update: (r: ClaimResult) => ClaimResult) => void;
  }) => (
    <div
      data-testid="plus-one-prompt-stub"
      class={props.class}
      data-api-url={props.apiUrl}
      data-members={props.members.map((m) => m.guestId).join(",")}
      data-closed={String(props.closed)}
    >
      <button
        type="button"
        onClick={() => props.onChange((r) => ({ ...r, familyName: "Changed" }))}
      >
        stub change
      </button>
    </div>
  ),
}));

const turnstile = vi.hoisted(() => ({
  enabled: false,
  reset: vi.fn(),
  onToken: undefined as ((token: string | null) => void) | undefined,
}));

vi.mock("../../src/components/TurnstileWidget", () => ({
  turnstileEnabled: () => turnstile.enabled,
  TurnstileWidget: (props: {
    onToken: (token: string | null) => void;
    controls?: (handle: { reset: () => void }) => void;
  }) => {
    turnstile.onToken = props.onToken;
    props.controls?.({ reset: turnstile.reset });
    return null;
  },
}));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
  turnstile.enabled = false;
  turnstile.reset.mockClear();
  turnstile.onToken = undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.cookie = "cire_claimed=; Path=/; Max-Age=0";
});

function member(firstName: string, nickname: string | null = null): FamilyMember {
  return { guestId: `g-${firstName}`, firstName, lastName: "Okafor", nickname, eventIds: [] };
}

function result(members: FamilyMember[], familyName = "Okafor"): ClaimResult {
  return { publicId: "OKAFOR-LILY-AB12CD", familyName, members, events: [], rsvps: [] };
}

function offeringLink(
  claim: ClaimResult,
  state: { signedIn: boolean; linkedGuestIds: string[] } = { signedIn: false, linkedGuestIds: [] },
): ClaimResult {
  return {
    ...claim,
    accountLink: { enabled: true, ...state },
    member: { guestId: claim.members[0]?.guestId ?? "" },
  };
}

const noop = () => {};

async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

describe("LoginSection greeting", () => {
  it("greets a multi-guest code as a family", () => {
    const { container } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={result([member("Chidi"), member("Ada")])}
        onClaimed={noop}
      />
    ));
    const text = container.textContent ?? "";
    expect(text).toContain("Welcome, the Okafor Family");
    expect(text).toContain("Chidi");
    expect(text).toContain("Ada");
    expect(text).not.toContain("Dear");
  });

  it("greets a single-guest code as an individual by first name", () => {
    const { container } = render(() => (
      <LoginSection apiUrl="http://x" result={result([member("Chidi")])} onClaimed={noop} />
    ));
    const text = container.textContent ?? "";
    expect(text).toContain("Dear");
    expect(text).toContain("Chidi");
    expect(text).not.toContain("Family");
  });

  it("greets a single guest by nickname when one is set", () => {
    const { container } = render(() => (
      <LoginSection apiUrl="http://x" result={result([member("Chidi", "Chi")])} onClaimed={noop} />
    ));
    const text = container.textContent ?? "";
    expect(text).toContain("Dear");
    expect(text).toContain("Chi");
    expect(text).not.toContain("Chidi");
    expect(text).not.toContain("Family");
  });

  it("falls back to the first name when the nickname is blank/whitespace", () => {
    const { container } = render(() => (
      <LoginSection apiUrl="http://x" result={result([member("Chidi", "   ")])} onClaimed={noop} />
    ));
    const text = container.textContent ?? "";
    expect(text).toContain("Dear");
    expect(text).toContain("Chidi");
  });

  it("shows the built-in greeting line when no override is set", () => {
    const { container } = render(() => (
      <LoginSection apiUrl="http://x" result={result([member("Chidi")])} onClaimed={noop} />
    ));
    expect(container.textContent).toContain("We are delighted to invite you to celebrate with us.");
  });

  it("renders the organiser's welcome greeting override for both family and individual codes", () => {
    const greeting = "Nau mai, haere mai — we can't wait to see you!";
    const family = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={result([member("Chidi"), member("Ada")])}
        onClaimed={noop}
        welcomeMessage={greeting}
      />
    ));
    expect(family.container.textContent).toContain(greeting);
    expect(family.container.textContent).not.toContain("We are delighted to invite you");
    cleanup();

    const individual = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={result([member("Chidi")])}
        onClaimed={noop}
        welcomeMessage={greeting}
      />
    ));
    expect(individual.container.textContent).toContain(greeting);
    expect(individual.container.textContent).not.toContain("We are delighted to invite you");
  });
});

describe("LoginSection greeting with a plus-one", () => {
  const withGuest = (inviter: FamilyMember): FamilyMember[] => [
    { ...inviter, plusOneAllowed: true, plusOneOf: null },
    { ...member("Sam"), lastName: "Park", plusOneOf: inviter.guestId },
  ];

  it("still greets a lone guest by name once they have named a guest", () => {
    const { container } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={result(withGuest(member("Chidi", "Chi")))}
        onClaimed={noop}
        onSignOut={noop}
      />
    ));
    const text = container.textContent ?? "";
    expect(text).toContain("Dear Chi");
    expect(text).not.toContain("Family");
    expect(text).toContain("Not Chi? Sign out");
  });

  it("leaves a plus-one out of the family greeting's names", () => {
    const { getByText } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={result([...withGuest(member("Chidi")), member("Ada")])}
        onClaimed={noop}
      />
    ));
    const names = getByText(/Welcome, the Okafor Family/).nextElementSibling?.nextElementSibling;
    expect(names?.textContent).toBe("Chidi, Ada");
  });
});

describe("LoginSection returning household", () => {
  const chidi: FamilyMember = { ...member("Chidi"), eventIds: ["ceremony", "party"] };
  const ada: FamilyMember = { ...member("Ada"), eventIds: ["ceremony"] };

  function reply(guestId: string, eventId: string): RsvpSummary {
    return { guestId, eventId, status: "attending", dietary: "" };
  }

  const someReplies = [reply("g-Chidi", "ceremony")];
  const allReplies = [...someReplies, reply("g-Chidi", "party"), reply("g-Ada", "ceremony")];

  function household(
    members: FamilyMember[],
    rsvps: RsvpSummary[],
    householdReplied: unknown = rsvps.length > 0,
  ): ClaimResult {
    return { ...result(members), rsvps, householdReplied };
  }

  const greeting = (container: HTMLElement) =>
    [...container.querySelectorAll("h2")].find((h) => h.textContent !== "Enter your code");

  afterEach(() => {
    setReturningHousehold(false);
  });

  it("greets a household whose only replies an organiser recorded as a first visit", () => {
    const { container } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={household([chidi, ada], someReplies, false)}
        onClaimed={noop}
        rsvpDeadlineState="open"
      />
    ));
    expect(greeting(container)?.textContent).toBe("Welcome, the Okafor Family");
    expect(container.textContent).not.toContain("You still have replies to give");
    expect(returningHousehold()).toBe(false);
  });

  it.each([
    ["absent, from an API that does not send it", { ...result([chidi, ada]), rsvps: someReplies }],
    ["a value this build does not know", household([chidi, ada], someReplies, "yes")],
  ])("greets as a first visit when the household flag is %s", (_, claim) => {
    expect(claim.rsvps).toHaveLength(1);
    const { container } = render(() => (
      <LoginSection apiUrl="http://x" result={claim} onClaimed={noop} />
    ));
    expect(greeting(container)?.textContent).toBe("Welcome, the Okafor Family");
    expect(returningHousehold()).toBe(false);
  });

  it("leaves no dangling comma when there is no name to add", () => {
    const nameless: FamilyMember = { ...member(""), eventIds: ["ceremony"] };
    const { container } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={household([nameless], [reply("g-", "ceremony")])}
        onClaimed={noop}
      />
    ));
    expect(greeting(container)?.textContent).toBe("Welcome back to your invite");
    cleanup();

    const { container: family } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={{ ...household([chidi, ada], someReplies), familyName: "  " }}
        onClaimed={noop}
      />
    ));
    expect(greeting(family)?.textContent).toBe("Welcome back to your invite");
  });

  it("welcomes back a household that has answered in part, and says replies are still owed", () => {
    const { container, getByText } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={household([chidi, ada], someReplies)}
        onClaimed={noop}
        onSignOut={noop}
        rsvpDeadlineState="open"
      />
    ));
    expect(greeting(container)?.textContent).toBe("Welcome back to your invite, the Okafor Family");
    expect(greeting(container)?.nextElementSibling?.textContent).toBe(
      "You still have replies to give",
    );
    expect(container.textContent).not.toContain("Welcome, the Okafor Family");
    expect(getByText("Chidi, Ada")).toBeTruthy();
    expect(getByText("Not Okafor? Sign out")).toBeTruthy();
    expect(returningHousehold()).toBe(true);
  });

  it("welcomes back a lone guest who has answered everything, with nothing owed", () => {
    const { container, getByText } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={household([chidi], [reply("g-Chidi", "ceremony"), reply("g-Chidi", "party")])}
        onClaimed={noop}
        onSignOut={noop}
      />
    ));
    expect(greeting(container)?.textContent).toBe("Welcome back to your invite, Chidi");
    expect(container.textContent).not.toContain("Dear");
    expect(container.textContent).not.toContain("You still have replies to give");
    expect(container.textContent).toContain("We are delighted to invite you to celebrate with us.");
    expect(getByText("Not Chidi? Sign out")).toBeTruthy();
    expect(returningHousehold()).toBe(true);
  });

  it("welcomes back a lone guest by the nickname the first-visit greeting uses", () => {
    const chi: FamilyMember = { ...member("Chidi", "Chi"), eventIds: ["ceremony"] };
    const { container } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={household([chi], [reply("g-Chidi", "ceremony")])}
        onClaimed={noop}
      />
    ));
    expect(greeting(container)?.textContent).toBe("Welcome back to your invite, Chi");
  });

  it("tells a lone guest who still owes a reply, directly under their greeting", () => {
    const { container } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={household([chidi], [reply("g-Chidi", "ceremony")])}
        onClaimed={noop}
        rsvpDeadlineState="open"
      />
    ));
    expect(greeting(container)?.textContent).toBe("Welcome back to your invite, Chidi");
    expect(greeting(container)?.nextElementSibling?.textContent).toBe(
      "You still have replies to give",
    );
  });

  it.each([
    ["open", "open"],
    ["closing soon", "closing-soon"],
    ["unknown to the page", null],
    ["absent, for a wedding with no RSVP-by date", undefined],
  ] as const)("says replies are owed while the deadline is %s", (_, state) => {
    const { container } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={household([chidi, ada], someReplies)}
        onClaimed={noop}
        rsvpDeadlineState={state}
      />
    ));
    expect(container.textContent).toContain("You still have replies to give");
  });

  it("says no replies are owed once RSVPs have closed, since none can be given", () => {
    const { container } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={household([chidi, ada], someReplies)}
        onClaimed={noop}
        rsvpDeadlineState="closed"
      />
    ));
    expect(greeting(container)?.textContent).toBe("Welcome back to your invite, the Okafor Family");
    expect(container.textContent).not.toContain("You still have replies to give");
  });

  it("keeps the first-visit greeting for an organiser's preview", () => {
    const { container } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={{ ...household([chidi, ada], someReplies), preview: true }}
        onClaimed={noop}
      />
    ));
    expect(greeting(container)?.textContent).toBe("Welcome, the Okafor Family");
    expect(container.textContent).not.toContain("You still have replies to give");
    expect(returningHousehold()).toBe(false);
  });

  it("tells an organiser previewing that nothing is saved, in a status region", () => {
    const { getByText } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={{ ...household([chidi, ada], someReplies), preview: true }}
        onClaimed={noop}
      />
    ));
    const note = getByText(/^Preview mode\. Every event is shown/);
    expect(note.closest("[role='status']")).not.toBeNull();
  });

  it("keeps a first visit a first visit after the household's first reply", () => {
    const [claim, setClaim] = createSignal<ClaimResult | null>(household([chidi, ada], []));
    const { container } = render(() => (
      <LoginSection apiUrl="http://x" result={claim()} onClaimed={noop} rsvpDeadlineState="open" />
    ));
    setClaim(household([chidi, ada], someReplies));

    expect(greeting(container)?.textContent).toBe("Welcome, the Okafor Family");
    expect(container.textContent).not.toContain("You still have replies to give");
    expect(returningHousehold()).toBe(false);
  });

  it("drops the replies line once the returning household has given its last reply", () => {
    const [claim, setClaim] = createSignal<ClaimResult | null>(
      household([chidi, ada], someReplies),
    );
    const { container } = render(() => (
      <LoginSection apiUrl="http://x" result={claim()} onClaimed={noop} rsvpDeadlineState="open" />
    ));
    expect(container.textContent).toContain("You still have replies to give");

    setClaim(household([chidi, ada], allReplies));
    flush();

    expect(greeting(container)?.textContent).toBe("Welcome back to your invite, the Okafor Family");
    expect(container.textContent).not.toContain("You still have replies to give");
  });

  it("forgets the household on sign-out, and greets it as returning when it opens again", () => {
    const [claim, setClaim] = createSignal<ClaimResult | null>(
      household([chidi, ada], someReplies),
    );
    const { container } = render(() => (
      <LoginSection apiUrl="http://x" result={claim()} onClaimed={noop} />
    ));
    expect(returningHousehold()).toBe(true);

    setClaim(null);
    flush();
    expect(returningHousehold()).toBe(false);

    setClaim(household([chidi, ada], []));
    flush();
    expect(greeting(container)?.textContent).toBe("Welcome, the Okafor Family");

    setClaim(null);
    flush();
    setClaim(household([chidi, ada], someReplies));
    flush();
    expect(greeting(container)?.textContent).toBe("Welcome back to your invite, the Okafor Family");
    expect(returningHousehold()).toBe(true);
  });

  it("tells the hero to stop welcoming back once the panel is gone", () => {
    const { unmount } = render(() => (
      <LoginSection apiUrl="http://x" result={household([chidi], someReplies)} onClaimed={noop} />
    ));
    expect(returningHousehold()).toBe(true);
    unmount();
    expect(returningHousehold()).toBe(false);
  });

  it("says nothing of returning before a claim", () => {
    const { container } = render(() => (
      <LoginSection apiUrl="http://x" result={null} onClaimed={noop} />
    ));
    expect(container.textContent).not.toContain("Welcome back");
    expect(returningHousehold()).toBe(false);
  });
});

describe("LoginSection form/welcome swap", () => {
  const panels = (container: HTMLElement) => {
    const form = container.querySelector("form")?.closest("div") as HTMLElement;
    const welcome = form.nextElementSibling as HTMLElement;
    return { form, welcome };
  };

  it("follows `revealed` in BOTH directions", () => {
    const [revealed, setRevealed] = createSignal(false);
    const { container } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={result([member("Chidi")])}
        revealed={revealed()}
        onClaimed={noop}
      />
    ));

    expect(panels(container).form.style.display).toBe("");
    expect(panels(container).welcome.style.display).toBe("none");

    setRevealed(true);
    flush();
    expect(panels(container).form.style.display).toBe("none");
    expect(panels(container).welcome.style.display).toBe("");

    setRevealed(false);
    flush();
    expect(panels(container).form.style.display).toBe("");
    expect(panels(container).welcome.style.display).toBe("none");
  });

  it("falls back to `result` when no `revealed` is passed", () => {
    const claimed = render(() => (
      <LoginSection apiUrl="http://x" result={result([member("Chidi")])} onClaimed={noop} />
    ));
    expect(panels(claimed.container).form.style.display).toBe("none");
    expect(panels(claimed.container).welcome.style.display).toBe("");
    cleanup();

    const unclaimed = render(() => (
      <LoginSection apiUrl="http://x" result={null} onClaimed={noop} />
    ));
    expect(panels(unclaimed.container).form.style.display).toBe("");
    expect(panels(unclaimed.container).welcome.style.display).toBe("none");
  });
});

describe("LoginSection sign-out control", () => {
  it("is absent without a handler", () => {
    const { queryByText } = render(() => (
      <LoginSection apiUrl="http://x" result={result([member("Chidi")])} onClaimed={noop} />
    ));
    expect(queryByText(/Sign out/)).toBeNull();
  });

  it("clears the code field and calls the sign-out handler on click", () => {
    const onSignOut = vi.fn();
    const { getByText, getByLabelText } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={result([member("Chidi")])}
        onClaimed={noop}
        onSignOut={onSignOut}
      />
    ));

    const input = getByLabelText("Invitation code") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "OKAFOR-LILY-AB12CD" } });

    fireEvent.click(getByText(/Sign out/));

    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("");
  });

  it("revokes the household session itself, so no design pack can forget to", async () => {
    document.cookie = "cire_claimed=1; Path=/";
    const { getByText } = render(() => (
      <LoginSection
        apiUrl="https://api.test"
        result={result([member("Chidi")])}
        onClaimed={noop}
        onSignOut={noop}
      />
    ));

    fireEvent.click(getByText(/Sign out/));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url]) => url === "https://api.test/api/claim/signout",
      );
      expect(call, "no sign-out request was sent").toBeTruthy();
      expect((call![1] as RequestInit).method).toBe("POST");
      expect((call![1] as RequestInit).credentials).toBe("include");
    });
    expect(document.cookie).not.toContain("cire_claimed=1");
  });

  it("ends the account-linking sign-in too, so the next household starts signed out", async () => {
    const { getByText } = render(() => (
      <LoginSection
        apiUrl="https://api.test"
        result={result([member("Chidi")])}
        onClaimed={noop}
        onSignOut={noop}
      />
    ));

    fireEvent.click(getByText(/Sign out/));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url]) => url === "https://api.test/api/auth/signout",
      );
      expect(call, "the OSN sign-in was left in place").toBeTruthy();
      expect((call![1] as RequestInit).method).toBe("POST");
      expect((call![1] as RequestInit).credentials).toBe("include");
    });
  });

  it("leaves an organiser previewing their own invite signed in to the portal", async () => {
    const { getByText } = render(() => (
      <LoginSection
        apiUrl="https://api.test"
        result={{ ...result([member("Chidi")]), preview: true }}
        onClaimed={noop}
        onSignOut={noop}
      />
    ));

    fireEvent.click(getByText(/Sign out/));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => url === "https://api.test/api/claim/signout"),
      ).toBe(true),
    );
    await settle();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/auth/"))).toBe(false);
  });

  it("moves focus to the code field once the page has swapped the form back", () => {
    const [claimed, setClaimed] = createSignal<ClaimResult | null>(result([member("Chidi")]));
    const { getByText, getByLabelText } = render(() => (
      <LoginSection
        apiUrl="https://api.test"
        result={claimed()}
        onClaimed={noop}
        onSignOut={() => setClaimed(null)}
      />
    ));

    fireEvent.click(getByText(/Sign out/));

    expect(document.activeElement).toBe(getByLabelText("Invitation code"));
  });

  it("asks Turnstile for a fresh challenge, so a second code can be claimed", () => {
    turnstile.enabled = true;
    const [claimed, setClaimed] = createSignal<ClaimResult | null>(result([member("Chidi")]));
    const { getByText, getByLabelText } = render(() => (
      <LoginSection
        apiUrl="https://api.test"
        result={claimed()}
        onClaimed={noop}
        onSignOut={() => setClaimed(null)}
      />
    ));
    turnstile.onToken?.("spent-token");

    fireEvent.click(getByText(/Sign out/));

    expect(turnstile.reset).toHaveBeenCalledTimes(1);
    fireEvent.input(getByLabelText("Invitation code"), { target: { value: "PATEL-JOY-RK97" } });
    const submit = getByText("Open invitation") as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    turnstile.onToken?.("fresh-token");
    flush();
    expect(submit.disabled).toBe(false);
  });
});

describe("LoginSection claim", () => {
  it("records the household session hint when a code is claimed", async () => {
    const claimed = result([member("Chidi")]);
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify(claimed), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const onClaimed = vi.fn();
    const claimedBeforeAnnounce: number[] = [];
    const listener = () => claimedBeforeAnnounce.push(onClaimed.mock.calls.length);
    window.addEventListener(CLAIM_SESSION_EVENT, listener);
    const { getByLabelText, getByText } = render(() => (
      <LoginSection apiUrl="https://api.test" result={null} onClaimed={onClaimed} />
    ));

    fireEvent.input(getByLabelText("Invitation code"), {
      target: { value: "OKAFOR-LILY-AB12CD" },
    });
    fireEvent.click(getByText("Open invitation"));

    await waitFor(() => expect(onClaimed).toHaveBeenCalledTimes(1));
    window.removeEventListener(CLAIM_SESSION_EVENT, listener);
    expect(onClaimed.mock.calls[0]![0]).toEqual(claimed);
    expect(document.cookie).toContain("cire_claimed=1");
    expect(claimedBeforeAnnounce).toEqual([1]);
  });

  it("names the button Checking… and disables it while the code is checked", async () => {
    const claimed = result([member("Chidi")]);
    let answerClaim: (response: Response) => void = noop;
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answerClaim = resolve)));
    const onClaimed = vi.fn();
    const { getByLabelText, getByText, getByRole } = render(() => (
      <LoginSection apiUrl="https://api.test" result={null} onClaimed={onClaimed} />
    ));

    fireEvent.input(getByLabelText("Invitation code"), {
      target: { value: "OKAFOR-LILY-AB12CD" },
    });
    fireEvent.click(getByText("Open invitation"));

    const checking = await waitFor(() => getByRole("button", { name: "Checking…" }));
    expect((checking as HTMLButtonElement).disabled).toBe(true);
    expect(onClaimed).not.toHaveBeenCalled();

    answerClaim(
      new Response(JSON.stringify(claimed), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await waitFor(() => expect(onClaimed).toHaveBeenCalledTimes(1));
  });

  it("writes no hint when the claim fails", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 401 }));
    const onClaimed = vi.fn();
    const { getByLabelText, getByText, findByRole } = render(() => (
      <LoginSection apiUrl="https://api.test" result={null} onClaimed={onClaimed} />
    ));

    fireEvent.input(getByLabelText("Invitation code"), { target: { value: "WRONG-CODE" } });
    fireEvent.click(getByText("Open invitation"));

    await findByRole("alert");
    expect(onClaimed).not.toHaveBeenCalled();
    expect(document.cookie).not.toContain("cire_claimed=1");
  });

  it("names the code field by a refused code, and only by that", async () => {
    const { getByLabelText, getByText, findByRole } = render(() => (
      <LoginSection apiUrl="https://api.test" result={null} onClaimed={noop} />
    ));
    const field = getByLabelText("Invitation code");
    expect(field.hasAttribute("aria-describedby")).toBe(false);
    expect(field.hasAttribute("aria-invalid")).toBe(false);

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
    fireEvent.input(field, { target: { value: "WRONG-CODE" } });
    fireEvent.click(getByText("Open invitation"));
    const refused = await findByRole("alert");
    expect(refused.textContent).toMatch(/That code doesn't look right/);
    expect(description(field)).toMatch(/That code doesn't look right/);
    expect(field.getAttribute("aria-invalid")).toBe("true");

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    fireEvent.click(getByText("Open invitation"));
    await waitFor(() => expect(getByText("Something went wrong. Please try again.")).toBeTruthy());
    expect(field.hasAttribute("aria-describedby")).toBe(false);
    expect(field.hasAttribute("aria-invalid")).toBe(false);
  });

  const allowed = () => [{ ...member("Chidi"), plusOneAllowed: true, plusOneOf: null }];
  it.each([
    { label: "shows the prompt", onPlusOneChange: noop, hint: "cire_claimed=plus-one" },
    { label: "takes no plus-one changes", onPlusOneChange: undefined, hint: "cire_claimed=1" },
    {
      label: "offers nobody a plus-one",
      onPlusOneChange: noop,
      members: () => [member("Chidi")],
      hint: "cire_claimed=1",
    },
    {
      label: "shows an already named plus-one",
      onPlusOneChange: noop,
      members: () => [member("Chidi"), { ...member("Sam"), plusOneOf: member("Chidi").guestId }],
      hint: "cire_claimed=plus-one",
    },
    { label: "is a host preview", onPlusOneChange: noop, preview: true, hint: "cire_claimed=1" },
  ])("records whether the claim showed the plus-one prompt when the page $label", async (c) => {
    const claimed: ClaimResult = {
      ...result((c.members ?? allowed)()),
      preview: c.preview === true,
    };
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify(claimed), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const onClaimed = vi.fn();
    const { getByLabelText, getByText } = render(() => (
      <LoginSection
        apiUrl="https://api.test"
        result={null}
        onClaimed={onClaimed}
        onPlusOneChange={c.onPlusOneChange}
      />
    ));

    fireEvent.input(getByLabelText("Invitation code"), {
      target: { value: "OKAFOR-LILY-AB12CD" },
    });
    fireEvent.click(getByText("Open invitation"));

    await waitFor(() => expect(onClaimed).toHaveBeenCalledTimes(1));
    expect(document.cookie).toContain(c.hint);
  });
});

describe("LoginSection layout", () => {
  const surface = { "--invite-section-bg": "var(--color-surface)" };

  function painted(container: HTMLElement): HTMLElement[] {
    return [...container.querySelectorAll<HTMLElement>("[style]")].filter(
      (el) => el.style.getPropertyValue("background-color") === "var(--invite-section-bg)",
    );
  }

  function boxes(root: HTMLElement): HTMLElement[] {
    return [...root.querySelectorAll<HTMLElement>("*")].filter((el) =>
      el.classList.contains("border"),
    );
  }

  it("classic: paints the tone across the whole section, on a centred column", () => {
    const { container, getByText } = render(() => (
      <LoginSection apiUrl="http://x" result={null} onClaimed={noop} themeVars={surface} />
    ));
    const section = getByText("Enter your code").closest("section") as HTMLElement;

    expect(painted(container)).toEqual([section]);
    expect(section.style.getPropertyValue("--invite-section-bg")).toBe("var(--color-surface)");
    expect(section.className).toContain("border-b");
    expect(getByText("Enter your code").closest(".text-center")).not.toBeNull();
    expect(boxes(section)).toEqual([]);
  });

  it("gala: paints only a bordered card, centred on phones and flush left from md", () => {
    const { container, getByText } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={null}
        onClaimed={noop}
        themeVars={surface}
        layout={LOGIN_PANELS.gala}
      />
    ));
    const section = getByText("Enter your code").closest("section") as HTMLElement;
    const [card] = painted(container);

    expect(painted(container)).toHaveLength(1);
    expect(card).not.toBe(section);
    expect(section.contains(card!)).toBe(true);
    expect(card!.style.getPropertyValue("--invite-section-bg")).toBe("var(--color-surface)");
    const classes = card!.className.split(/\s+/);
    expect(classes).toEqual(
      expect.arrayContaining(["border", "rounded-ui-lg", "max-w-column-xs", "md:mx-0"]),
    );
    expect(boxes(section)).toEqual([card]);
    expect(getByText("Enter your code").closest(".text-center")).toBeNull();
  });

  it.each(["classic", "gala", "atelier"] as const)(
    "%s: every heading follows the organiser's heading typography",
    (frame) => {
      const { container } = render(() => (
        <LoginSection
          apiUrl="http://x"
          result={null}
          onClaimed={noop}
          layout={LOGIN_PANELS[frame]}
        />
      ));
      const headings = [...container.querySelectorAll("h2")];
      expect(headings.length).toBeGreaterThanOrEqual(2);
      for (const h of headings) {
        expect(h.className).toContain("*var(--invite-heading-scale,1))]");
        expect(h.className).toContain("[font-weight:var(--invite-heading-weight,300)]");
        expect(h.className).toContain("[font-style:var(--invite-heading-style,normal)]");
        expect(h.className).not.toContain("font-light");
      }
    },
  );

  it("greets in the metal gold only where the heading is large text", () => {
    const band = render(() => (
      <LoginSection apiUrl="http://x" result={result([member("Chidi")])} onClaimed={noop} />
    ));
    const bandGreeting = band.getByText(/Dear Chidi/);
    expect(bandGreeting.className.split(/\s+/)).toContain("text-gold");
    cleanup();

    const panel = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={result([member("Chidi")])}
        onClaimed={noop}
        layout={LOGIN_PANELS.gala}
      />
    ));
    const classes = panel.getByText(/Dear Chidi/).className.split(/\s+/);
    expect(classes).toContain("text-gold-ink");
    expect(classes).not.toContain("text-gold");
  });
});

describe("LoginSection household controls", () => {
  it("puts the account link inside the welcome half, before the sign-out", async () => {
    const { findByTestId, getByText, container } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={offeringLink(result([member("Chidi"), member("Ada")]))}
        onClaimed={noop}
        onMemberChange={noop}
        onSignOut={noop}
      />
    ));

    const link = await findByTestId("pulse-account-link-stub");
    const welcome = getByText(/Welcome, the Okafor Family/).parentElement as HTMLElement;
    expect(welcome.contains(link)).toBe(true);
    expect(container.querySelector("form")!.contains(link)).toBe(false);
    expect(link.dataset.member).toBe("g-Chidi");
    const signOut = getByText(/Sign out/);
    expect(link.compareDocumentPosition(signOut) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ["classic", ["max-w-column-sm", "mx-auto", "mb-8"], []],
    ["gala", ["mb-8"], ["mx-auto", "max-w-column-sm"]],
    ["atelier", ["max-w-column-sm", "mx-auto", "mb-8"], []],
  ] as const)(
    "%s: places the account link on the panel's own measure",
    async (frame, expected, absent) => {
      const { findByTestId } = render(() => (
        <LoginSection
          apiUrl="http://x"
          result={offeringLink(result([member("Chidi")]))}
          onClaimed={noop}
          onMemberChange={noop}
          layout={LOGIN_PANELS[frame]}
        />
      ));
      const classes = (await findByTestId("pulse-account-link-stub")).className.split(/\s+/);
      expect(classes).toEqual(expect.arrayContaining([...expected]));
      expect(classes.filter((c) => (absent as readonly string[]).includes(c))).toEqual([]);
    },
  );

  it("points the account link at the invite's API and hands it the payload's state", async () => {
    const { findByTestId } = render(() => (
      <LoginSection
        apiUrl="https://api.test"
        result={offeringLink(result([member("Chidi"), member("Ada")]), {
          signedIn: true,
          linkedGuestIds: ["g-Ada"],
        })}
        onClaimed={noop}
        onMemberChange={noop}
      />
    ));
    const link = await findByTestId("pulse-account-link-stub");
    expect(link.dataset.apiUrl).toBe("https://api.test");
    expect(link.dataset.signedIn).toBe("true");
    expect(link.dataset.linked).toBe("g-Ada");
  });

  it.each([
    ["linking is off for the household", { enabled: false }],
    ["the payload carries no link state (an API older than the site)", undefined],
    ["the link state is malformed", { enabled: true, signedIn: "yes", linkedGuestIds: [] }],
    ["the link state is a shape this build does not know", { enabled: "partly" }],
  ])("offers no account link when %s", async (_, accountLink) => {
    const { queryByTestId, getByText } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={{ ...result([member("Chidi")]), accountLink }}
        onClaimed={noop}
      />
    ));
    await settle();
    expect(getByText(/Dear Chidi/)).toBeTruthy();
    expect(queryByTestId("pulse-account-link-stub")).toBeNull();
  });

  it("offers no account link before a claim", async () => {
    const { queryByTestId } = render(() => (
      <LoginSection apiUrl="http://x" result={null} onClaimed={noop} />
    ));
    await settle();
    expect(queryByTestId("pulse-account-link-stub")).toBeNull();
  });

  it("offers no account link in host preview — a host is not a guest seat", async () => {
    const { queryByTestId, getByText } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={{ ...offeringLink(result([member("Chidi")])), preview: true }}
        onClaimed={noop}
      />
    ));
    await settle();
    expect(getByText(/Preview mode/)).toBeTruthy();
    expect(queryByTestId("pulse-account-link-stub")).toBeNull();
  });
});

describe("LoginSection plus-one prompt", () => {
  const permitted = () => ({ ...member("Chidi"), plusOneAllowed: true, plusOneOf: null });

  it("sits before the account link and the sign-out, and hands its changes to the page", async () => {
    const onPlusOneChange = vi.fn();
    const { findByTestId, getByText } = render(() => (
      <LoginSection
        apiUrl="https://api.test"
        result={offeringLink(result([permitted(), member("Ada")]))}
        onClaimed={noop}
        onMemberChange={noop}
        onSignOut={noop}
        onPlusOneChange={onPlusOneChange}
      />
    ));
    const prompt = await findByTestId("plus-one-prompt-stub");
    const link = await findByTestId("pulse-account-link-stub");
    expect(prompt.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      prompt.compareDocumentPosition(getByText(/Sign out/)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(prompt.dataset.apiUrl).toBe("https://api.test");
    expect(prompt.dataset.members).toBe("g-Chidi,g-Ada");
    expect(prompt.dataset.closed).toBe("false");
    expect(prompt.className).toContain("mb-8");

    fireEvent.click(getByText("stub change"));
    expect(onPlusOneChange).toHaveBeenCalledTimes(1);
  });

  it("locks with the rest of the invite once RSVPs close", async () => {
    const { findByTestId } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={result([permitted()])}
        onClaimed={noop}
        onPlusOneChange={noop}
        rsvpDeadlineState="closed"
      />
    ));
    expect((await findByTestId("plus-one-prompt-stub")).dataset.closed).toBe("true");
  });

  it("appears for a named guest even once the member may no longer bring one", async () => {
    const { findByTestId } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={result([member("Chidi"), { ...member("Sam"), plusOneOf: "g-Chidi" }])}
        onClaimed={noop}
        onPlusOneChange={noop}
      />
    ));
    expect((await findByTestId("plus-one-prompt-stub")).dataset.members).toBe("g-Chidi,g-Sam");
  });

  it("stays for the household once shown, even when nothing is left to offer", async () => {
    const [current, setCurrent] = createSignal<ClaimResult>(
      result([member("Chidi"), { ...member("Sam"), plusOneOf: "g-Chidi" }]),
    );
    const { findByTestId, queryByTestId } = render(() => (
      <LoginSection apiUrl="http://x" result={current()} onClaimed={noop} onPlusOneChange={noop} />
    ));
    await findByTestId("plus-one-prompt-stub");

    setCurrent(result([member("Chidi")]));
    flush();
    expect(queryByTestId("plus-one-prompt-stub")).not.toBeNull();

    setCurrent({ ...result([member("Ada")], "Adeyemi"), publicId: "ADEYEMI-OAK-AB12" });
    flush();
    expect(queryByTestId("plus-one-prompt-stub")).toBeNull();
  });

  it("is absent when nobody may bring a guest and none is named", async () => {
    const { queryByTestId } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={result([member("Chidi")])}
        onClaimed={noop}
        onPlusOneChange={noop}
      />
    ));
    await settle();
    expect(queryByTestId("plus-one-prompt-stub")).toBeNull();
  });

  it("is absent without a handler, and in host preview", async () => {
    const { queryByTestId, unmount } = render(() => (
      <LoginSection apiUrl="http://x" result={result([permitted()])} onClaimed={noop} />
    ));
    await settle();
    expect(queryByTestId("plus-one-prompt-stub")).toBeNull();
    unmount();

    const preview = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={{ ...result([permitted()]), preview: true }}
        onClaimed={noop}
        onPlusOneChange={noop}
      />
    ));
    await settle();
    expect(preview.queryByTestId("plus-one-prompt-stub")).toBeNull();
  });
});

describe("LoginSection code field", () => {
  function codeInput() {
    const { container } = render(() => (
      <LoginSection apiUrl="http://x" result={null} onClaimed={noop} />
    ));
    const input = container.querySelector("input[type=text]");
    expect(input).not.toBeNull();
    return input as HTMLInputElement;
  }

  it("gives the field an accessible name that outlives the placeholder", () => {
    expect(codeInput().getAttribute("aria-label")).toBe("Invitation code");
  });
});

describe("LoginSection RSVP-by date", () => {
  const deadline: RsvpDeadline = {
    date: "2026-09-01",
    timezone: "Australia/Sydney",
    closesAt: "2026-09-01T13:59:59.999Z",
    closed: false,
  };

  function panel(state: RsvpDeadlineState | null, rsvpDeadline: RsvpDeadline | null = deadline) {
    const { container } = render(() => (
      <LoginSection
        apiUrl="http://x"
        result={{ ...result([member("Chidi")]), rsvpDeadline }}
        rsvpDeadlineState={state}
        onClaimed={noop}
      />
    ));
    return [...container.querySelectorAll("p")].find((p) => /RSVP/i.test(p.textContent ?? ""));
  }

  it("labels the date under the greeting once the page has a verdict", () => {
    expect(panel("open")?.textContent).toBe("RSVP by Tuesday 1 September 2026");
  });

  it("escalates with the page rather than holding a clock of its own", () => {
    expect(panel("closing-soon")?.textContent).toBe(
      "RSVP by Tuesday 1 September 2026 — closing soon",
    );
    expect(panel("closed")?.textContent).toBe("RSVPs closed on Tuesday 1 September 2026");
  });

  it("stays silent without a verdict, or without a deadline", () => {
    expect(panel(null)).toBeUndefined();
    expect(panel("open", null)).toBeUndefined();
  });

  it("never announces — the events-section notice is the only live copy", () => {
    const p = panel("closing-soon")!;
    expect(p.getAttribute("role")).toBeNull();
    expect(p.getAttribute("aria-hidden")).toBeNull();
    expect(p.id).toBe("");
  });
});
