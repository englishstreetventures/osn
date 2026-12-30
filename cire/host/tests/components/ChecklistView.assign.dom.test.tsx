import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { flush } from "solid-js";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

const { haptic } = vi.hoisted(() => ({ haptic: vi.fn() }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic }));

import ChecklistView from "../../src/components/ChecklistView";
import {
  __resetHostsCache,
  ensureHostsLoaded,
  type HostSeat,
  setFreshHosts,
} from "../../src/lib/hosts-store";
import {
  peekCachedTasks,
  __resetTasksCache,
  dropTasks,
  setCachedTasks,
  type TaskRow,
} from "../../src/lib/tasks-store";
import { taskRow } from "../test-support/checklist-server";
import { authFetchMock, redirectSpy, resetOrganiserMocks, toastError } from "../test-support/mocks";
import { chosenIn, peopleIn, personIn, pickerButton } from "../test-support/people-picker";

const noAnimations = document.createElement("style");
noAnimations.textContent = "* { animation-name: none; }";
document.head.append(noAnimations);

const row = (over: Partial<TaskRow>) => taskRow({ title: "Book venue", ...over });

const SAM: HostSeat = {
  hostId: "whost_sam",
  osnProfileId: "usr_sam",
  handle: "sam",
  displayName: "Sam Lee",
  avatarUrl: "https://photos.example/sam.jpg",
  role: "owner",
};
const JO: HostSeat = { hostId: "whost_jo", osnProfileId: "usr_jo", handle: "jo", role: "helper" };
const ANON: HostSeat = { hostId: "whost_anon", osnProfileId: "usr_anon", role: "viewer" };
const KIM: HostSeat = {
  hostId: "whost_kim",
  osnProfileId: "usr_kim",
  handle: "kimmy",
  displayName: "Kim Park",
  role: "editor",
};
const ROBIN: HostSeat = {
  hostId: "whost_robin",
  osnProfileId: "usr_robin",
  handle: "rh",
  displayName: "Robin Hart",
  role: "viewer",
};
const ALEX: HostSeat = {
  hostId: "whost_alex",
  osnProfileId: "usr_alex",
  handle: "alex",
  displayName: "Alex Moore",
  role: "editor",
};

type Route = (init: RequestInit | undefined) => Response | Promise<Response>;
interface HolderWrite {
  method: "PUT" | "DELETE";
  taskId: string;
  hostId: string;
}
type HolderRoute = (write: HolderWrite) => Response | Promise<Response>;

const HOLDER_PATH = /\/tasks\/([^/]+)\/assignees\/([^/]+)$/;

function api(routes: { hosts?: Route; tasks?: Route; holder?: HolderRoute }) {
  authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = new URL(url, "https://api.test").pathname;
    const holder = HOLDER_PATH.exec(path);
    if (holder && routes.holder) {
      return routes.holder({
        method: (init?.method ?? "GET") as "PUT" | "DELETE",
        taskId: decodeURIComponent(holder[1]!),
        hostId: decodeURIComponent(holder[2]!),
      });
    }
    if (path.endsWith("/hosts") && routes.hosts) return routes.hosts(init);
    if (path.endsWith("/tasks") && routes.tasks) return routes.tasks(init);
    if (path.endsWith("/settings") || path.endsWith("/events")) return json({}, 500);
    throw new Error(`unexpected ${init?.method ?? "GET"} ${path}`);
  });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const hostsAnswer = (hosts: HostSeat[]) => () =>
  json({ hosts, total: hosts.length, peopleLimit: null });
const stored = (assigneeHostIds: string[], over: Partial<TaskRow> = {}) =>
  json({ task: row({ id: "a", title: "Book venue", assigneeHostIds, ...over }) });

function held() {
  let answer: (res: Response) => void = () => {};
  const route: Route = () => new Promise<Response>((resolve) => (answer = resolve));
  return { route, answer: (res: Response) => answer(res) };
}

function heldEach() {
  const answers: ((res: Response | Promise<Response>) => void)[] = [];
  const route: HolderRoute = () => new Promise<Response>((resolve) => answers.push(resolve));
  return { route, answer: (k: number, res: Response | Promise<Response>) => answers[k]!(res) };
}

const calls = (suffix: string, method = "GET") =>
  authFetchMock.mock.calls.filter(
    ([url, init]) =>
      new URL(String(url), "https://api.test").pathname.endsWith(suffix) &&
      ((init as RequestInit | undefined)?.method ?? "GET") === method,
  );

const sent = () =>
  authFetchMock.mock.calls.flatMap(([url, init]) => {
    const holder = HOLDER_PATH.exec(new URL(String(url), "https://api.test").pathname);
    return holder ? [`${(init as RequestInit).method} ${holder[1]} ${holder[2]}`] : [];
  });

const taskButton = (title: string) => screen.getByRole("button", { name: title });
const rowOf = (title: string) => taskButton(title).closest("li")!;
const heldBy = (title: string) => within(rowOf(title)).queryByText(/^Held by/)?.textContent ?? null;
const heldLine = (names: string[]) =>
  `Held by ${new Intl.ListFormat("en-AU", { type: "conjunction" }).format(names)}`;
const faces = (title: string) =>
  [...rowOf(title).querySelectorAll("[data-face]")]
    .filter((el) => !el.closest("[role=combobox]"))
    .map((el) => el.getAttribute("data-face"));
const more = (title: string) => rowOf(title).querySelector("[data-more]")?.textContent ?? null;
const face = (title: string, hostId: string) =>
  rowOf(title).querySelector<HTMLElement>(`[data-face="${hostId}"]`)!;
const details = () => pickerButton("Who");

async function openTask(title: string) {
  fireEvent.click(await screen.findByRole("button", { name: title }));
  await waitFor(() => expect(people().length).toBeGreaterThan(0));
}

const people = () => peopleIn("Who");
const person = (name: string) => personIn("Who", name);
const named = (option: HTMLElement) => option.querySelector("bdi")!.textContent;
const holding = () =>
  people()
    .filter((option) => option.getAttribute("aria-selected") === "true")
    .map(named);
const settled = () => waitFor(() => expect(details()!.getAttribute("aria-busy")).toBeNull());

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  haptic.mockReset();
});

beforeEach(() => {
  __resetTasksCache();
  __resetHostsCache();
});

describe("who holds a task", () => {
  it("names every holder once the seats arrive — display name, else handle, else profile id — for a viewer too", async () => {
    setCachedTasks("wed_1", [
      row({
        id: "a",
        title: "Book venue",
        assigneeHostIds: ["whost_sam", "whost_jo", "whost_anon"],
      }),
      row({ id: "b", title: "Carry the rings", assigneeHostIds: ["whost_jo"], sortOrder: 1 }),
      row({
        id: "c",
        title: "Mind the cake",
        assigneeHostIds: ["whost_sam", "whost_jo", "whost_anon", "whost_kim", "whost_robin"],
        sortOrder: 2,
      }),
    ]);
    const seats = held();
    api({ hosts: seats.route });
    render(() => <ChecklistView weddingId="wed_1" canEdit={false} />);

    await waitFor(() => expect(heldBy("Book venue")).toBe("Held by 3 people"));
    expect(heldBy("Carry the rings")).toBe("Held by 1 person");
    expect(faces("Book venue")).toEqual(["whost_sam", "whost_jo", "whost_anon"]);
    expect(face("Book venue", "whost_sam")).not.toHaveAttribute("data-tip");
    expect(rowOf("Mind the cake").querySelector("[data-more]")).not.toHaveAttribute("data-tip");
    seats.answer(hostsAnswer([SAM, JO, ANON])());

    await waitFor(() =>
      expect(heldBy("Book venue")).toBe(heldLine(["Sam Lee", "@jo", "usr_anon"])),
    );
    expect(heldBy("Carry the rings")).toBe("Held by @jo");
    expect(calls("/hosts")).toHaveLength(1);
  });

  it("puts the reader first when they hold the task, then everyone in the order they were added", async () => {
    api({
      hosts: hostsAnswer([SAM, JO, ANON]),
      tasks: () =>
        json({
          tasks: [
            row({
              id: "a",
              title: "Book venue",
              assigneeHostIds: ["whost_jo", "whost_sam", "whost_anon"],
            }),
            row({
              id: "b",
              title: "Carry the rings",
              assigneeHostIds: ["whost_sam", "whost_jo"],
              sortOrder: 1,
            }),
          ],
          viewerHostId: "whost_anon",
        }),
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={false} />);

    await waitFor(() =>
      expect(heldBy("Book venue")).toBe(heldLine(["usr_anon", "@jo", "Sam Lee"])),
    );
    expect(faces("Book venue")).toEqual(["whost_anon", "whost_jo", "whost_sam"]);
    expect(faces("Carry the rings")).toEqual(["whost_sam", "whost_jo"]);
  });

  it("shows three faces and counts the rest", async () => {
    setCachedTasks("wed_1", [
      row({
        id: "a",
        title: "Book venue",
        assigneeHostIds: ["whost_sam", "whost_jo", "whost_anon", "whost_kim", "whost_robin"],
      }),
      row({
        id: "b",
        title: "Carry the rings",
        assigneeHostIds: ["whost_sam", "whost_jo", "whost_anon"],
        sortOrder: 1,
      }),
    ]);
    api({ hosts: hostsAnswer([SAM, JO, ANON, KIM, ROBIN]) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={false} />);

    await waitFor(() =>
      expect(heldBy("Book venue")).toBe(
        heldLine(["Sam Lee", "@jo", "usr_anon", "Kim Park", "Robin Hart"]),
      ),
    );
    expect(faces("Book venue")).toEqual(["whost_sam", "whost_jo", "whost_anon"]);
    expect(more("Book venue")).toBe("+2");
    expect(face("Book venue", "whost_sam")).toHaveAttribute("data-tip", "Sam Lee");
    expect(rowOf("Book venue").querySelector("[data-more]")).toHaveAttribute(
      "data-tip",
      "Kim Park, Robin Hart",
    );
    expect(rowOf("Book venue").querySelector("[title]")).toBeNull();
    expect(faces("Carry the rings")).toEqual(["whost_sam", "whost_jo", "whost_anon"]);
    expect(more("Carry the rings")).toBeNull();
  });

  it("shows a viewer an empty circle only on an open task nobody holds, and no way to assign", async () => {
    setCachedTasks("wed_1", [
      row({ id: "a", title: "Book venue" }),
      row({ id: "b", title: "Pick a date", status: "done", completedAt: 2, sortOrder: 1 }),
      row({ id: "c", title: "Carry the rings", assigneeHostIds: ["whost_jo"], sortOrder: 2 }),
    ]);
    api({ hosts: hostsAnswer([SAM, JO]) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={false} />);
    await waitFor(() => expect(heldBy("Carry the rings")).toBe("Held by @jo"));
    fireEvent.click(screen.getByRole("button", { name: /^Done/ }));

    const empty = within(rowOf("Book venue")).getByRole("img", { name: "Nobody assigned yet" });
    expect(empty.querySelector("svg")).toBeNull();
    expect(within(rowOf("Pick a date")).queryByRole("img")).not.toBeInTheDocument();
    expect(faces("Pick a date")).toEqual([]);
    expect(within(rowOf("Carry the rings")).queryByRole("img")).not.toBeInTheDocument();
    fireEvent.click(taskButton("Book venue"));
    expect(screen.getByText("Nobody yet", { selector: "dd" })).toBeVisible();
    expect(details()).toBeNull();
  });

  it("leaves a seat that has gone off the stack", async () => {
    setCachedTasks("wed_1", [
      row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_gone", "whost_sam"] }),
      row({ id: "b", title: "Carry the rings", assigneeHostIds: ["whost_gone"], sortOrder: 1 }),
    ]);
    api({ hosts: hostsAnswer([SAM, JO]) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={false} />);

    await waitFor(() => expect(heldBy("Book venue")).toBe("Held by Sam Lee"));
    expect(faces("Book venue")).toEqual(["whost_sam"]);
    expect(faces("Carry the rings")).toEqual([]);
    expect(heldBy("Carry the rings")).toBeNull();
    expect(
      within(rowOf("Carry the rings")).getByRole("img", { name: "Nobody assigned yet" }),
    ).toBeVisible();
  });

  it("asks for nobody's names while no task is held, until a task opens", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    api({ hosts: hostsAnswer([SAM, JO]) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText("Book venue");
    expect(calls("/hosts")).toHaveLength(0);

    await openTask("Book venue");
    expect(calls("/hosts")).toHaveLength(1);
  });
});

describe("a checklist from the API before holders", () => {
  const oldRow = (over: Partial<TaskRow>, assignedHostId: string | null = null) => {
    const task: Partial<TaskRow> & { assignedHostId: string | null } = {
      ...row(over),
      assignedHostId,
    };
    delete task.assigneeHostIds;
    return task;
  };

  it("shows a list that names no holders, and asks for nobody's names", async () => {
    api({ tasks: () => json({ tasks: [oldRow({ id: "a", title: "Book venue" })] }) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={false} />);

    await screen.findByText("Book venue");
    expect(
      within(rowOf("Book venue")).getByRole("img", { name: "Nobody assigned yet" }),
    ).toBeVisible();
    expect(calls("/hosts")).toHaveLength(0);
  });

  it("shows the one assignee that API names as the task's holder", async () => {
    api({
      hosts: hostsAnswer([SAM, JO]),
      tasks: () =>
        json({
          tasks: [
            oldRow({ id: "a", title: "Book venue" }, "whost_jo"),
            oldRow({ id: "b", title: "Carry the rings", sortOrder: 1 }),
          ],
        }),
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={false} />);

    await waitFor(() => expect(heldBy("Book venue")).toBe("Held by @jo"));
    expect(faces("Book venue")).toEqual(["whost_jo"]);
    expect(heldBy("Carry the rings")).toBeNull();
  });

  it("adds a task that API answers with, held by nobody", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    api({
      tasks: () => json({ task: oldRow({ id: "b", title: "Send invites", sortOrder: 1 }) }, 201),
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText("Book venue");

    fireEvent.click(screen.getByRole("button", { name: "Add task" }));
    const form = screen.getByRole("form", { name: "Add a task" });
    fireEvent.input(within(form).getByLabelText("Task"), { target: { value: "Send invites" } });
    fireEvent.submit(form);

    expect(await screen.findByRole("button", { name: "Send invites" })).toBeInTheDocument();
    expect(faces("Send invites")).toEqual([]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(calls("/tasks")).toHaveLength(0);
  });

  it("ticks off a task that API answers with, and keeps its holder", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_jo"] })]);
    authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = new URL(url, "https://api.test").pathname;
      if (path.endsWith("/hosts")) return hostsAnswer([SAM, JO])();
      if (path.endsWith("/tasks/a") && init?.method === "PATCH") {
        return json({
          task: oldRow(
            { id: "a", title: "Book the venue", status: "done", completedAt: 2 },
            "whost_jo",
          ),
        });
      }
      throw new Error(`unexpected ${init?.method ?? "GET"} ${path}`);
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await waitFor(() => expect(heldBy("Book venue")).toBe("Held by @jo"));

    fireEvent.click(screen.getByRole("checkbox", { name: "Book venue" }));

    await waitFor(() => expect(calls("/tasks/a", "PATCH")).toHaveLength(1));
    await waitFor(() => expect(peekCachedTasks("wed_1")![0]!.completedAt).toBe(2));
    expect(screen.getByRole("checkbox", { name: "Book venue" })).toBeChecked();
    expect(heldBy("Book venue")).toBe("Held by @jo");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(calls("/tasks")).toHaveLength(0);
  });
});

describe("a holder's face", () => {
  const silhouette = (el: HTMLElement) => el.querySelector("[data-blank-avatar]");

  it("is the photo when there is one, and the empty avatar when there is none or it is not https", async () => {
    const PLAIN: HostSeat = { ...ANON, avatarUrl: "http://photos.example/anon.jpg" };
    const GARBLED: HostSeat = { ...KIM, avatarUrl: "not a url" };
    setCachedTasks("wed_1", [
      row({
        id: "a",
        title: "Book venue",
        assigneeHostIds: ["whost_sam", "whost_jo", "whost_anon"],
      }),
      row({ id: "b", title: "Carry the rings", assigneeHostIds: ["whost_kim"], sortOrder: 1 }),
    ]);
    api({ hosts: hostsAnswer([SAM, JO, PLAIN, GARBLED]) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={false} />);
    await waitFor(() => expect(heldBy("Book venue")).toMatch(/Sam Lee/));

    const photo = face("Book venue", "whost_sam").querySelector("img")!;
    expect(photo).toHaveAttribute("src", "https://photos.example/sam.jpg");
    expect(photo).toHaveAttribute("alt", "");
    expect(photo).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(silhouette(face("Book venue", "whost_sam"))).toBeNull();
    expect(silhouette(face("Book venue", "whost_jo"))).not.toBeNull();
    expect(face("Book venue", "whost_jo").querySelector("img")).toBeNull();
    expect(face("Book venue", "whost_anon").querySelector("img")).toBeNull();
    expect(silhouette(face("Book venue", "whost_anon"))).not.toBeNull();
    expect(face("Carry the rings", "whost_kim").querySelector("img")).toBeNull();
    expect(silhouette(face("Carry the rings", "whost_kim"))).not.toBeNull();
  });

  it("falls back to the empty avatar when the photo will not load, and tries a new photo again", async () => {
    setCachedTasks("wed_1", [
      row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_sam"] }),
    ]);
    api({ hosts: hostsAnswer([SAM]) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={false} />);
    await waitFor(() => expect(heldBy("Book venue")).toBe("Held by Sam Lee"));

    fireEvent.error(face("Book venue", "whost_sam").querySelector("img")!);
    await waitFor(() => expect(silhouette(face("Book venue", "whost_sam"))).not.toBeNull());
    expect(face("Book venue", "whost_sam").querySelector("img")).toBeNull();

    setFreshHosts("wed_1", [{ ...SAM, avatarUrl: "https://photos.example/sam-2.jpg" }]);
    await waitFor(() =>
      expect(face("Book venue", "whost_sam").querySelector("img")).toHaveAttribute(
        "src",
        "https://photos.example/sam-2.jpg",
      ),
    );
  });
});

describe("the people in a task's details", () => {
  it("puts a person on and takes them off at once, and the task stays open", async () => {
    setCachedTasks("wed_1", [
      row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_sam"] }),
      row({ id: "b", title: "Carry the rings", timeframeBucket: "day_of", sortOrder: 1 }),
    ]);
    const writes: HolderWrite[] = [];
    api({
      hosts: hostsAnswer([SAM, JO, KIM]),
      holder: (write) => {
        writes.push(write);
        return json({
          task: row({
            id: "b",
            title: "Carry the rings",
            timeframeBucket: "day_of",
            sortOrder: 1,
            assigneeHostIds: write.method === "PUT" ? ["whost_kim", "whost_jo"] : ["whost_kim"],
          }),
        });
      },
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await waitFor(() => expect(heldBy("Book venue")).toBe("Held by Sam Lee"));
    await openTask("Carry the rings");
    const jo = person("@jo");
    expect(holding()).toEqual([]);

    const hostReads = calls("/hosts").length;
    fireEvent.click(person("@jo"));
    expect(holding()).toEqual(["@jo"]);
    expect(haptic).toHaveBeenLastCalledWith("commit");
    expect(faces("Carry the rings")).toContain("whost_jo");
    await waitFor(() => expect(writes).toHaveLength(1));
    const [url, init] = calls("/assignees/whost_jo", "PUT")[0]!;
    expect(new URL(String(url), "https://api.test").pathname).toBe(
      "/api/organiser/weddings/wed_1/tasks/b/assignees/whost_jo",
    );
    expect((init as RequestInit).body).toBeUndefined();
    await waitFor(() => expect(faces("Carry the rings")).toEqual(["whost_kim", "whost_jo"]));
    expect(faces("Book venue")).toEqual(["whost_sam"]);

    fireEvent.click(person("@jo"));
    expect(holding()).toEqual(["Kim Park"]);
    await waitFor(() => expect(writes.map((w) => w.method)).toEqual(["PUT", "DELETE"]));
    expect(writes[1]).toEqual({ method: "DELETE", taskId: "b", hostId: "whost_jo" });
    await waitFor(() => expect(faces("Carry the rings")).toEqual(["whost_kim"]));

    expect(calls("/hosts")).toHaveLength(hostReads);
    expect(person("@jo")).toBe(jo);
    expect(taskButton("Carry the rings")).toHaveAttribute("aria-expanded", "true");
  });

  it("offers a seat whose role this portal does not know, and puts them on", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    const PAT = { hostId: "whost_pat", osnProfileId: "usr_pat", handle: "pat", role: "planner" };
    api({
      hosts: () => json({ hosts: [PAT], total: 1, peopleLimit: null }),
      holder: () => stored(["whost_pat"]),
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await openTask("Book venue");

    fireEvent.click(person("@pat"));
    await waitFor(() => expect(sent()).toEqual(["PUT a whost_pat"]));
    await waitFor(() => expect(heldBy("Book venue")).toBe("Held by @pat"));
  });

  it("lists the reader first, and says it is them", async () => {
    api({
      hosts: hostsAnswer([SAM, JO, ANON]),
      tasks: () =>
        json({ tasks: [row({ id: "a", title: "Book venue" })], viewerHostId: "whost_jo" }),
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText("Book venue");
    await openTask("Book venue");

    expect(people().map(named)).toEqual(["@jo", "Sam Lee", "usr_anon"]);
    expect(person("@jo")).toHaveTextContent("@jo (you)");
    expect(person("Sam Lee")).toHaveTextContent("Sam Lee");
  });

  it("tells two people of one name apart by their handles, and says who is a helper", async () => {
    const TWIN: HostSeat = { ...KIM, hostId: "whost_twin", handle: "kim_2", role: "helper" };
    api({
      hosts: hostsAnswer([SAM, KIM, TWIN, JO]),
      tasks: () =>
        json({
          tasks: [row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_twin"] })],
          viewerHostId: "whost_sam",
        }),
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText("Book venue");
    await openTask("Book venue");
    const words = () => people().map((button) => button.textContent.replaceAll(/\s+/g, ""));
    expect(words()).toEqual([
      "SamLee(you)",
      "KimPark@kimmy",
      "KimPark@kim_2(helper)",
      "@jo(helper)",
    ]);
    expect(chosenIn("Who")).toBe("Kim Park @kim_2 (helper)");
    expect(personIn("Whose tasks", "Kim Park")).toHaveAccessibleName("Kim Park @kim_2, 1 to do");
  });

  it("gives a helper's handle whatever their name looks like", async () => {
    const LOOKALIKE: HostSeat = {
      ...KIM,
      hostId: "whost_like",
      handle: "kim_2",
      displayName: "K\u0456m Park",
      role: "helper",
    };
    api({
      hosts: hostsAnswer([KIM, LOOKALIKE]),
      tasks: () =>
        json({ tasks: [row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_like"] })] }),
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText("Book venue");
    await openTask("Book venue");
    expect(people().map((button) => button.textContent.replaceAll(/\s+/g, ""))).toEqual([
      "KimPark",
      "K\u0456mPark@kim_2(helper)",
    ]);
    fireEvent.click(personIn("Whose tasks", /^K\u0456m/));
    fireEvent.click(screen.getByRole("button", { name: "Add task", expanded: false }));
    expect(await screen.findByText(/^Goes to/)).toHaveTextContent(
      "Goes to K\u0456m Park @kim_2 (helper)",
    );
  });

  it("says who a new task goes to while the list is one person's", async () => {
    api({
      hosts: hostsAnswer([SAM, JO]),
      tasks: () =>
        json({
          tasks: [
            row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_sam", "whost_jo"] }),
          ],
          viewerHostId: "whost_sam",
        }),
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    const whose = (name: RegExp) => fireEvent.click(personIn("Whose tasks", name));
    await waitFor(() => expect(personIn("Whose tasks", /^@jo/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Add task", expanded: false }));
    const goesTo = () =>
      within(screen.getByRole("form", { name: "Add a task" })).queryByText(/^Goes to/)?.textContent;
    expect(goesTo()).toBeUndefined();
    whose(/^@jo/);
    await waitFor(() => expect(goesTo()).toBe("Goes to @jo (helper)"));
    whose(/^Mine/);
    await waitFor(() => expect(goesTo()).toBe("Goes to you"));
    whose(/^Nobody yet/);
    await waitFor(() => expect(goesTo()).toBeUndefined());
  });

  it("takes a person back at once and reads the seats and tasks again when they are no longer on the wedding", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    const reread = held();
    api({
      hosts: hostsAnswer([SAM, JO]),
      holder: ({ hostId }) =>
        hostId === "whost_jo" ? json({ error: "assignee_not_in_wedding" }, 422) : stored([hostId]),
      tasks: reread.route,
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await openTask("Book venue");
    const hostReadsBefore = calls("/hosts").length;

    fireEvent.click(person("@jo"));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "That person is no longer on this wedding. Pick someone else.",
      ),
    );
    expect(holding()).toEqual([]);
    expect(faces("Book venue")).toEqual([]);
    expect(calls("/tasks")).toHaveLength(1);
    await waitFor(() => expect(calls("/hosts").length).toBeGreaterThan(hostReadsBefore));
    reread.answer(json({ tasks: [row({ id: "a", title: "Book venue" })] }));

    fireEvent.click(person("Sam Lee"));
    await waitFor(() => expect(heldBy("Book venue")).toBe("Held by Sam Lee"));
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it("takes a person back and says so when the write fails", async () => {
    const before = row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_sam"] });
    setCachedTasks("wed_1", [before]);
    const reread = held();
    api({
      hosts: hostsAnswer([SAM, JO]),
      holder: () => json({ error: "Internal error" }, 500),
      tasks: reread.route,
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await openTask("Book venue");

    fireEvent.click(person("@jo"));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Couldn't change who holds that task."),
    );
    expect(holding()).toEqual(["Sam Lee"]);
    expect(faces("Book venue")).toEqual(["whost_sam"]);
    expect(calls("/tasks")).toHaveLength(1);
    expect(haptic).toHaveBeenLastCalledWith("reject");
    expect(calls("/hosts")).toHaveLength(1);
    reread.answer(json({ tasks: [before] }));
  });

  it("takes a person back and says so when the write never reaches the server", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    api({
      hosts: hostsAnswer([SAM, JO]),
      holder: () => {
        throw new TypeError("Failed to fetch");
      },
      tasks: () => json({ tasks: [row({ id: "a", title: "Book venue" })] }),
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await openTask("Book venue");

    fireEvent.click(person("@jo"));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Couldn't change who holds that task."),
    );
    expect(holding()).toEqual([]);
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("says so when the wedding's people can't be read, and clears it once they can", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    let reads = 0;
    api({
      hosts: () => {
        reads += 1;
        return reads === 1 ? json({ error: "Internal error" }, 500) : hostsAnswer([SAM, JO])();
      },
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText("Book venue");

    fireEvent.click(taskButton("Book venue"));
    expect(await screen.findByText(/^Couldn't load your co-hosts/)).toBeVisible();
    expect(details()).toBeNull();

    fireEvent.click(taskButton("Book venue"));
    await waitFor(() => expect(screen.queryByText(/^Couldn't load your co-hosts/)).toBeNull());
    expect(reads).toBe(1);
    await openTask("Book venue");
    expect(reads).toBe(2);
    expect(screen.queryByText(/^Couldn't load your co-hosts/)).toBeNull();
  });

  it("drops the notice when the co-host panel hands over the people", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    api({ hosts: () => json({ error: "Internal error" }, 500) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText("Book venue");
    fireEvent.click(taskButton("Book venue"));
    await screen.findByText(/^Couldn't load your co-hosts/);

    setFreshHosts("wed_1", [SAM, JO]);
    await waitFor(() => expect(people().map(named)).toEqual(["Sam Lee", "@jo"]));
    expect(screen.queryByText(/^Couldn't load your co-hosts/)).toBeNull();
  });

  it("says it is looking, not that it failed, while it asks again for the people", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    const retry = held();
    let reads = 0;
    api({
      hosts: (init) => {
        reads += 1;
        return reads === 1 ? json({ error: "Internal error" }, 500) : retry.route(init);
      },
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText("Book venue");
    fireEvent.click(taskButton("Book venue"));
    await screen.findByText(/^Couldn't load your co-hosts/);
    fireEvent.click(taskButton("Book venue"));

    fireEvent.click(taskButton("Book venue"));
    await waitFor(() => expect(reads).toBe(2));
    expect(screen.getByText("Finding your co-hosts…")).toHaveRole("status");
    expect(screen.queryByText(/^Couldn't load your co-hosts/)).toBeNull();
    retry.answer(hostsAnswer([SAM, JO])());
    await waitFor(() => expect(people()).toHaveLength(2));
  });
});

describe("reading the people for a task's details", () => {
  it("reads them on the first opening, and answers every later opening from that read", async () => {
    setCachedTasks("wed_1", [
      row({ id: "a", title: "Book venue" }),
      row({ id: "b", title: "Carry the rings", sortOrder: 1 }),
    ]);
    api({ hosts: hostsAnswer([SAM, JO]) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText("Book venue");
    expect(calls("/hosts")).toHaveLength(0);

    await openTask("Book venue");
    expect(calls("/hosts")).toHaveLength(1);
    fireEvent.click(taskButton("Book venue"));
    await openTask("Book venue");
    await openTask("Carry the rings");
    expect(person("@jo")).toBeTruthy();
    expect(calls("/hosts")).toHaveLength(1);
  });

  it("reads them again on the first opening when they were cached before this visit", async () => {
    await ensureHostsLoaded("wed_1", async () => [SAM]);
    setCachedTasks("wed_1", [
      row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_sam"] }),
    ]);
    api({ hosts: hostsAnswer([SAM, JO]) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await waitFor(() => expect(heldBy("Book venue")).toBe("Held by Sam Lee"));
    expect(calls("/hosts")).toHaveLength(0);

    await openTask("Book venue");
    expect(calls("/hosts")).toHaveLength(1);
    await waitFor(() => expect(person("@jo")).toBeTruthy());
    fireEvent.click(taskButton("Book venue"));
    await openTask("Book venue");
    expect(calls("/hosts")).toHaveLength(1);
  });

  it("does not read them again on opening when this visit has just read them", async () => {
    setCachedTasks("wed_1", [
      row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_sam"] }),
    ]);
    api({ hosts: hostsAnswer([SAM, JO]) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await waitFor(() => expect(heldBy("Book venue")).toBe("Held by Sam Lee"));
    expect(calls("/hosts")).toHaveLength(1);

    await openTask("Book venue");
    expect(calls("/hosts")).toHaveLength(1);
  });
});

describe("people picked while a write is out", () => {
  async function openWithHeldWrites({
    tasks,
    holders = [],
  }: { tasks?: Route; holders?: string[] } = {}) {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue", assigneeHostIds: holders })]);
    const writes = heldEach();
    api({ hosts: hostsAnswer([SAM, JO]), holder: writes.route, tasks });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await screen.findByText("Book venue");
    await openTask("Book venue");
    return writes;
  }

  it("keeps every person usable while a write is out, and says they are busy", async () => {
    const writes = await openWithHeldWrites();

    fireEvent.click(person("@jo"));
    expect(details()).toHaveAttribute("aria-busy", "true");
    for (const option of people()) expect(option).not.toHaveAttribute("aria-disabled", "true");

    writes.answer(0, stored(["whost_jo"]));
    await settled();
  });

  it("writes a person's later pick once their write is back", async () => {
    const writes = await openWithHeldWrites();

    fireEvent.click(person("@jo"));
    fireEvent.click(person("@jo"));
    expect(sent()).toEqual(["PUT a whost_jo"]);

    writes.answer(0, stored(["whost_jo"]));
    await waitFor(() => expect(sent()).toEqual(["PUT a whost_jo", "DELETE a whost_jo"]));
    writes.answer(1, stored([]));
    await settled();
    expect(holding()).toEqual([]);
    expect(faces("Book venue")).toEqual([]);
  });

  it("writes picks of different people at once, without waiting for each other", async () => {
    await openWithHeldWrites();

    fireEvent.click(person("@jo"));
    fireEvent.click(person("Sam Lee"));
    expect(sent()).toEqual(["PUT a whost_jo", "PUT a whost_sam"]);
    expect(holding()).toEqual(["Sam Lee", "@jo"]);
  });

  it("sends nothing more when a person's picks cancel out while their write is out", async () => {
    const writes = await openWithHeldWrites();

    fireEvent.click(person("@jo"));
    fireEvent.click(person("@jo"));
    fireEvent.click(person("@jo"));
    writes.answer(0, stored(["whost_jo"]));
    await settled();
    expect(sent()).toEqual(["PUT a whost_jo"]);
    expect(holding()).toEqual(["@jo"]);
  });

  it("keeps showing the latest pick when the earlier write answers", async () => {
    const writes = await openWithHeldWrites();

    fireEvent.click(person("@jo"));
    fireEvent.click(person("@jo"));
    expect(holding()).toEqual([]);

    writes.answer(0, stored(["whost_jo"]));
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(holding()).toEqual([]);
    expect(faces("Book venue")).toEqual([]);
    writes.answer(1, stored([]));
    await settled();
    expect(holding()).toEqual([]);
  });

  it("lets the later pick decide when a write it replaced is refused", async () => {
    const writes = await openWithHeldWrites();

    fireEvent.click(person("@jo"));
    fireEvent.click(person("@jo"));
    writes.answer(0, json({ error: "Internal error" }, 500));
    await settled();

    expect(toastError).not.toHaveBeenCalled();
    expect(holding()).toEqual([]);
    expect(sent()).toEqual(["PUT a whost_jo"]);
    expect(calls("/tasks")).toHaveLength(0);
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_jo"] })]);
    flush();
    expect(holding()).toEqual(["@jo"]);
  });

  it("puts back what the server last said when the last write of a run fails", async () => {
    const reread = held();
    const writes = await openWithHeldWrites({ tasks: reread.route });

    fireEvent.click(person("@jo"));
    fireEvent.click(person("@jo"));
    writes.answer(0, stored(["whost_jo"]));
    await waitFor(() => expect(sent()).toHaveLength(2));
    writes.answer(1, json({ error: "Internal error" }, 500));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Couldn't change who holds that task."),
    );
    expect(holding()).toEqual(["@jo"]);
    expect(faces("Book venue")).toEqual(["whost_jo"]);
    reread.answer(
      json({ tasks: [row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_jo"] })] }),
    );
  });

  it("takes back each refused person, and only them", async () => {
    const reread = held();
    const writes = await openWithHeldWrites({
      tasks: reread.route,
      holders: ["whost_sam"],
    });

    fireEvent.click(person("@jo"));
    fireEvent.click(person("Sam Lee"));
    expect(sent()).toEqual(["PUT a whost_jo", "DELETE a whost_sam"]);
    writes.answer(0, json({ error: "Internal error" }, 500));
    writes.answer(1, json({ error: "Internal error" }, 500));

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(2));
    expect(holding()).toEqual(["Sam Lee"]);
    expect(faces("Book venue")).toEqual(["whost_sam"]);
    reread.answer(
      json({ tasks: [row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_sam"] })] }),
    );
  });

  it("keeps a person stored while another is refused", async () => {
    const reread = held();
    const writes = await openWithHeldWrites({ tasks: reread.route });

    fireEvent.click(person("@jo"));
    fireEvent.click(person("Sam Lee"));
    writes.answer(0, stored(["whost_jo"]));
    writes.answer(1, json({ error: "Internal error" }, 500));

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(holding()).toEqual(["@jo"]);
    expect(faces("Book venue")).toEqual(["whost_jo"]);
    reread.answer(
      json({ tasks: [row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_jo"] })] }),
    );
  });

  it("keeps both people when their answers come back in the other order", async () => {
    const writes = await openWithHeldWrites();

    fireEvent.click(person("@jo"));
    fireEvent.click(person("Sam Lee"));
    writes.answer(1, stored(["whost_jo", "whost_sam"]));
    await waitFor(() => expect(calls("/assignees/whost_sam", "PUT")).toHaveLength(1));
    writes.answer(0, stored(["whost_jo"]));
    await settled();

    expect(faces("Book venue")).toEqual(["whost_jo", "whost_sam"]);
    expect(holding()).toEqual(["Sam Lee", "@jo"]);
  });

  it("keeps both people when the first answer already names the second", async () => {
    const writes = await openWithHeldWrites();

    fireEvent.click(person("@jo"));
    fireEvent.click(person("Sam Lee"));
    writes.answer(0, stored(["whost_sam", "whost_jo"]));
    await waitFor(() => expect(calls("/assignees/whost_jo", "PUT")).toHaveLength(1));
    writes.answer(1, stored(["whost_sam"]));
    await settled();

    expect(faces("Book venue")).toEqual(["whost_sam", "whost_jo"]);
  });

  it("takes a person off for good when that answer flew beside another", async () => {
    const writes = await openWithHeldWrites({ holders: ["whost_sam"] });

    fireEvent.click(person("@jo"));
    fireEvent.click(person("Sam Lee"));
    expect(sent()).toEqual(["PUT a whost_jo", "DELETE a whost_sam"]);
    writes.answer(1, stored([]));
    writes.answer(0, stored(["whost_jo"]));
    await settled();

    expect(faces("Book venue")).toEqual(["whost_jo"]);
    expect(holding()).toEqual(["@jo"]);
  });

  it("takes only its own person from an answer that flew beside another", async () => {
    setCachedTasks("wed_1", [
      row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_sam"] }),
    ]);
    const writes = heldEach();
    api({ hosts: hostsAnswer([SAM, JO, KIM, ROBIN]), holder: writes.route });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await openTask("Book venue");

    fireEvent.click(person("@jo"));
    fireEvent.click(person("Kim Park"));
    writes.answer(0, stored(["whost_sam", "whost_robin", "whost_jo"]));
    await waitFor(() => expect(calls("/assignees/whost_jo", "PUT")).toHaveLength(1));
    writes.answer(1, stored(["whost_sam", "whost_robin", "whost_jo", "whost_kim"]));
    await settled();

    expect(faces("Book venue")).toEqual(["whost_sam", "whost_jo", "whost_kim"]);
  });

  it("says nothing when the task goes while its writes are out", async () => {
    const writes = await openWithHeldWrites();

    fireEvent.click(person("@jo"));
    fireEvent.click(person("Sam Lee"));
    setCachedTasks("wed_1", []);
    writes.answer(0, stored(["whost_jo"]));
    writes.answer(1, stored(["whost_jo", "whost_sam"]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("says nothing when the checklist is put away while a write is out", async () => {
    const writes = await openWithHeldWrites();

    fireEvent.click(person("@jo"));
    dropTasks("wed_1");
    writes.answer(0, stored(["whost_jo"]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("keeps a write marked as flying beside another until the last of its task answers", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    const writes = heldEach();
    api({ hosts: hostsAnswer([SAM, JO, KIM, ALEX]), holder: writes.route });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await openTask("Book venue");

    fireEvent.click(person("@jo"));
    fireEvent.click(person("Kim Park"));
    writes.answer(0, stored(["whost_jo"]));
    await waitFor(() => expect(faces("Book venue")).toEqual(["whost_jo", "whost_kim"]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.click(person("Alex Moore"));
    expect(sent()).toEqual(["PUT a whost_jo", "PUT a whost_kim", "PUT a whost_alex"]);
    writes.answer(1, stored(["whost_jo", "whost_alex", "whost_kim"]));
    await waitFor(() => expect(calls("/assignees/whost_kim", "PUT")).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    writes.answer(2, stored(["whost_jo", "whost_alex"]));
    await settled();

    expect(faces("Book venue")).toEqual(["whost_jo", "whost_alex", "whost_kim"]);
    expect(holding()).toEqual(["@jo", "Kim Park", "Alex Moore"]);
  });

  it("reads the seats again on a 422 for a write since picked back, and says nothing", async () => {
    const writes = await openWithHeldWrites();
    const hostReadsBefore = calls("/hosts").length;

    fireEvent.click(person("@jo"));
    fireEvent.click(person("@jo"));
    writes.answer(0, json({ error: "assignee_not_in_wedding" }, 422));

    await waitFor(() => expect(calls("/hosts").length).toBe(hostReadsBefore + 1));
    await settled();
    expect(toastError).not.toHaveBeenCalled();
    expect(sent()).toEqual(["PUT a whost_jo"]);
    expect(holding()).toEqual([]);
  });

  it("takes a later answer whole when its write flew alone", async () => {
    const writes = await openWithHeldWrites();

    fireEvent.click(person("@jo"));
    writes.answer(0, stored(["whost_jo"]));
    await settled();
    fireEvent.click(person("Sam Lee"));
    writes.answer(1, stored(["whost_sam"]));
    await settled();

    expect(faces("Book venue")).toEqual(["whost_sam"]);
  });

  it.each([
    [
      "answers 401",
      (writes: ReturnType<typeof heldEach>) =>
        writes.answer(0, new Response(null, { status: 401 })),
    ],
    [
      "finds the session expired",
      (writes: ReturnType<typeof heldEach>) =>
        writes.answer(0, Promise.reject(new Error("AuthExpiredError"))),
    ],
  ])("sends nothing more once a write %s", async (_, signOut) => {
    const writes = await openWithHeldWrites();

    fireEvent.click(person("@jo"));
    fireEvent.click(person("@jo"));
    signOut(writes);
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    await settled();
    fireEvent.click(person("Sam Lee"));
    expect(sent()).toEqual(["PUT a whost_jo"]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("puts back what a finished write stored when a later pick fails", async () => {
    const reread = held();
    const writes = await openWithHeldWrites({ tasks: reread.route });

    fireEvent.click(person("@jo"));
    writes.answer(0, stored(["whost_jo"]));
    await settled();
    fireEvent.click(person("@jo"));
    writes.answer(1, json({ error: "Internal error" }, 500));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(holding()).toEqual(["@jo"]);
    expect(faces("Book venue")).toEqual(["whost_jo"]);
    reread.answer(
      json({ tasks: [row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_jo"] })] }),
    );
  });

  it("puts back what a re-read found when a later pick fails", async () => {
    let reads = 0;
    const later = held();
    const writes = await openWithHeldWrites({
      tasks: (init) => {
        reads += 1;
        return reads === 1
          ? json({ tasks: [row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_sam"] })] })
          : later.route(init);
      },
    });

    fireEvent.click(person("@jo"));
    writes.answer(0, json({ error: "Internal error" }, 500));
    await waitFor(() => expect(faces("Book venue")).toEqual(["whost_sam"]));

    fireEvent.click(person("@jo"));
    writes.answer(1, json({ error: "Internal error" }, 500));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(2));
    expect(faces("Book venue")).toEqual(["whost_sam"]);
    expect(holding()).toEqual(["Sam Lee"]);
    expect(reads).toBe(2);
    later.answer(
      json({ tasks: [row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_sam"] })] }),
    );
  });

  it("keeps a pick still out on screen when the tasks are read again, and reads once it lands", async () => {
    let joStored = false;
    const writes = await openWithHeldWrites({
      tasks: () =>
        json({
          tasks: [
            row({ id: "a", title: "Book venue", assigneeHostIds: joStored ? ["whost_jo"] : [] }),
          ],
        }),
    });

    fireEvent.click(person("@jo"));
    fireEvent.click(person("Sam Lee"));
    writes.answer(1, json({ error: "Internal error" }, 500));
    await waitFor(() => expect(calls("/tasks")).toHaveLength(1));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(holding()).toEqual(["@jo"]);
    expect(faces("Book venue")).toEqual(["whost_jo"]);
    joStored = true;
    writes.answer(0, stored(["whost_jo"]));
    await settled();
    await waitFor(() => expect(calls("/tasks")).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(faces("Book venue")).toEqual(["whost_jo"]);
  });
});

describe("a signed-out organiser", () => {
  it("is sent to sign in when the seats read answers 401", async () => {
    setCachedTasks("wed_1", [
      row({ id: "a", title: "Book venue", assigneeHostIds: ["whost_sam"] }),
    ]);
    api({ hosts: () => new Response(null, { status: 401 }) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={false} />);
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
  });

  it("is sent to sign in when a write answers 401", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    api({ hosts: hostsAnswer([SAM, JO]), holder: () => new Response(null, { status: 401 }) });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    await openTask("Book venue");

    fireEvent.click(person("@jo"));
    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("is sent to sign in when the seats read finds the session expired", async () => {
    setCachedTasks("wed_1", [row({ id: "a", title: "Book venue" })]);
    api({
      hosts: () => {
        throw new Error("AuthExpiredError");
      },
    });
    render(() => <ChecklistView weddingId="wed_1" canEdit={true} />);
    fireEvent.click(await screen.findByRole("button", { name: "Book venue" }));
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(screen.queryByText(/^Couldn't load your co-hosts/)).toBeNull();
  });
});
