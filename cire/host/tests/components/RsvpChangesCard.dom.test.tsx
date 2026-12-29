import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import RsvpChangesCard from "../../src/components/RsvpChangesCard";
import { createRsvpChanges } from "../../src/lib/rsvp-changes";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

function Harness(props: { onNavigate: (module: "guests", sub: string) => void }) {
  const [changes, setChanges] = createRsvpChanges(authFetchMock, () => "wed_a");
  return (
    <RsvpChangesCard
      weddingId="wed_a"
      changes={changes}
      setChanges={setChanges}
      onNavigate={props.onNavigate}
    />
  );
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const FEED = {
  households: 2,
  truncated: false,
  items: [
    {
      familyId: "f1",
      familyName: "Sharma",
      kinds: ["reply_new", "plus_one_added"],
      at: epochMillisecondsToIso(epochMilliseconds() - 2 * 60 * 60 * 1000),
    },
    {
      familyId: "f2",
      familyName: "Jones",
      kinds: ["reply_edited"],
      at: epochMillisecondsToIso(epochMilliseconds()),
    },
  ],
  digest: { available: true, enabled: true },
};

function routeFetch(feed: unknown, feedStatus = 200, digestStatus = 200) {
  authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url.endsWith("/rsvp-changes/digest")) {
      return Promise.resolve(
        json({ enabled: JSON.parse(String(init?.body)).enabled }, digestStatus),
      );
    }
    if (url.endsWith("/rsvp-changes")) return Promise.resolve(json(feed, feedStatus));
    return Promise.resolve(json({}, 404));
  });
}

describe("RsvpChangesCard", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
  });

  it("counts the households and names the latest with what they changed", async () => {
    routeFetch(FEED);
    render(() => <Harness onNavigate={() => {}} />);
    expect(await screen.findByText("RSVP changes since your last visit")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("households changed their RSVPs")).toBeInTheDocument();
    expect(screen.getByText("Sharma")).toBeInTheDocument();
    expect(screen.getByText(/replied, added a plus-one/)).toBeInTheDocument();
    expect(screen.getByText(/2 h ago/)).toBeInTheDocument();
    expect(screen.getByText("Jones")).toBeInTheDocument();
  });

  it("says when the count is a floor", async () => {
    routeFetch({ ...FEED, households: 500, truncated: true });
    render(() => <Harness onNavigate={() => {}} />);
    expect(await screen.findByText("500+")).toBeInTheDocument();
  });

  it("sends the organiser to the RSVP table", async () => {
    routeFetch(FEED);
    const onNavigate = vi.fn();
    render(() => <Harness onNavigate={onNavigate} />);
    fireEvent.click(await screen.findByRole("button", { name: /See the RSVP table/ }));
    expect(onNavigate).toHaveBeenCalledWith("guests", "rsvps");
  });

  it("says plainly when nothing changed", async () => {
    routeFetch({ ...FEED, markSeq: 0, households: 0, items: [], rows: [] });
    render(() => <Harness onNavigate={() => {}} />);
    expect(await screen.findByText("Nothing new since your last visit.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /See the RSVP table/ })).toBeNull();
  });

  it("holds nothing else on the page back while the feed is still being read", async () => {
    authFetchMock.mockImplementation(() => new Promise<Response>(() => {}));
    render(() => (
      <>
        <p>Rest of the overview</p>
        <Harness onNavigate={() => {}} />
      </>
    ));
    expect(await screen.findByText("Rest of the overview")).toBeInTheDocument();
    expect(screen.queryByText("RSVP changes since your last visit")).toBeNull();
  });

  it("renders nothing when the feed cannot be read", async () => {
    routeFetch(FEED);
    const good = render(() => <Harness onNavigate={() => {}} />);
    await screen.findByText("Sharma");
    good.unmount();

    let answered = false;
    authFetchMock.mockImplementation(async () => {
      answered = true;
      return json({ error: "boom" }, 500);
    });
    const { container } = render(() => <Harness onNavigate={() => {}} />);
    await waitFor(() => expect(answered).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it("uses the singular for one household, and can turn the digest back on", async () => {
    routeFetch({
      ...FEED,
      households: 1,
      items: [FEED.items[0]],
      digest: { available: true, enabled: false },
    });
    render(() => <Harness onNavigate={() => {}} />);
    expect(await screen.findByText("household changed their RSVP")).toBeInTheDocument();
    const box = screen.getByRole("switch", { name: "Email me a daily summary" });
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    await waitFor(() => expect(box).toBeChecked());
    const put = authFetchMock.mock.calls.find(([url]) => String(url).endsWith("/digest"));
    expect(put?.[1]).toMatchObject({ body: JSON.stringify({ enabled: true }) });
  });

  it("offers the digest switch only when the API says this organiser gets one", async () => {
    routeFetch({ ...FEED, digest: { available: false, enabled: true } });
    render(() => <Harness onNavigate={() => {}} />);
    await screen.findByText("Sharma");
    expect(screen.queryByRole("switch", { name: "Email me a daily summary" })).toBeNull();
  });

  it("saves the switch, and puts it back when the save fails", async () => {
    routeFetch(FEED);
    render(() => <Harness onNavigate={() => {}} />);
    const box = await screen.findByRole("switch", { name: "Email me a daily summary" });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await waitFor(() => expect(box).not.toBeChecked());
    const put = authFetchMock.mock.calls.find(([url]) => String(url).endsWith("/digest"));
    expect(put?.[1]).toMatchObject({ method: "PUT", body: JSON.stringify({ enabled: false }) });

    cleanup();
    routeFetch(FEED, 200, 500);
    render(() => <Harness onNavigate={() => {}} />);
    const again = await screen.findByRole("switch", { name: "Email me a daily summary" });
    fireEvent.click(again);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save");
    expect(again).toBeChecked();
  });
});
