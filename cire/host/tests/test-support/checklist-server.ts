import type { EventRow } from "../../src/lib/events-store";
import type { HostSeat } from "../../src/lib/hosts-store";
import type { WeddingSettings } from "../../src/lib/settings-store";
import type { TaskRow } from "../../src/lib/tasks-store";

export const WEDDING = "wed_1";

export const taskRow = (over: Partial<TaskRow> = {}): TaskRow => ({
  id: "tsk_1",
  weddingId: WEDDING,
  title: "Book the venue",
  notes: null,
  timeframeBucket: "12m",
  dueAt: null,
  status: "open",
  sortOrder: 0,
  createdAt: 1,
  completedAt: null,
  templateItem: null,
  assigneeHostIds: [],
  runAt: null,
  runTimezone: null,
  eventId: null,
  runOffsetMinutes: null,
  anchored: false,
  eventRemoved: false,
  ...over,
});

export const seat = (name: string, over: Partial<HostSeat> = {}): HostSeat => ({
  hostId: `whost_${name.toLowerCase()}`,
  osnProfileId: `usr_${name.toLowerCase()}`,
  handle: name.toLowerCase(),
  displayName: name,
  role: "editor",
  ...over,
});

export const eventRow = (id: string, name: string, startAt: string): EventRow =>
  ({
    id,
    name,
    startAt,
    endAt: null,
    timezone: "Australia/Sydney",
    sortOrder: 0,
  }) as unknown as EventRow;

export interface SentRequest {
  method: string;
  /** The path under the wedding, `/tasks/tsk_1`. */
  path: string;
  body: unknown;
  keepalive: boolean;
}

type Answer = Response | Promise<Response>;

const PREFIX = `/api/organiser/weddings/${WEDDING}`;
const json = (body: unknown, status = 200) => Response.json(body, { status });

/**
 * cire-api's checklist for one wedding, held in memory: what is written is what
 * the next read answers. `answer` takes the next request to a path in hand, to
 * refuse it or to keep it waiting; anything it lets by is served as usual.
 */
export function createChecklistServer(tasks: TaskRow[] = []) {
  const state = {
    tasks: tasks.map((task) => ({ ...task })),
    hosts: [] as HostSeat[],
    viewerHostId: null as string | null,
    events: [] as EventRow[],
    settings: {
      id: WEDDING,
      slug: "w",
      displayName: "Rosa & Theo",
      weddingMonth: null,
      weddingDate: null,
      guestCountEstimate: null,
      currency: "AUD",
      budgetTotalMinor: null,
      rsvpDeadline: null,
      rsvpDeadlineTimezone: null,
    } as WeddingSettings,
  };
  const sent: SentRequest[] = [];
  let made = 0;
  let answer: ((request: SentRequest) => Answer | undefined) | undefined;

  const one = (id: string) => state.tasks.find((task) => task.id === id);
  const change = (id: string, patch: Partial<TaskRow>) => {
    state.tasks = state.tasks.map((task) => (task.id === id ? { ...task, ...patch } : task));
    return json({ task: one(id) });
  };

  const served = ({ method, path, body }: SentRequest): Response => {
    if (method === "GET") {
      if (path === "/tasks") {
        return json({ tasks: state.tasks, viewerHostId: state.viewerHostId });
      }
      if (path === "/hosts") {
        return json({ hosts: state.hosts, total: state.hosts.length, peopleLimit: null });
      }
      if (path === "/events") return json(state.events);
      if (path === "/settings") return json({ wedding: state.settings });
    }
    if (method === "POST" && path === "/tasks") {
      made += 1;
      const task = taskRow({
        ...(body as Partial<TaskRow>),
        id: `tsk_new_${made}`,
        sortOrder: 100 + made,
      });
      state.tasks = [...state.tasks, task];
      return json({ task });
    }
    const [, , id = "", under, hostId = ""] = path.split("/");
    if (!one(id)) return json({ error: "not_found" }, 404);
    if (under === "assignees") {
      const others = one(id)!.assigneeHostIds.filter((held) => held !== hostId);
      return change(id, { assigneeHostIds: method === "PUT" ? [...others, hostId] : others });
    }
    if (method === "PATCH") {
      const patch = body as Partial<TaskRow>;
      return change(id, {
        ...patch,
        ...(patch.status && { completedAt: patch.status === "done" ? 1_800_000_000_000 : null }),
      });
    }
    state.tasks = state.tasks.filter((task) => task.id !== id);
    return json({ ok: true });
  };

  return {
    state,
    sent,
    writes: () =>
      sent
        .filter((request) => request.method !== "GET")
        .map((request) => [`${request.method} ${request.path}`, request.body]),
    answer: (next: typeof answer) => {
      answer = next;
    },
    authFetch: async (url: string, init?: RequestInit): Promise<Response> => {
      const request: SentRequest = {
        method: init?.method ?? "GET",
        path: decodeURIComponent(new URL(url, "https://api.test").pathname).slice(PREFIX.length),
        body: init?.body ? JSON.parse(String(init.body)) : null,
        keepalive: init?.keepalive === true,
      };
      sent.push(request);
      return (await answer?.(request)) ?? served(request);
    },
  };
}

export type ChecklistServer = ReturnType<typeof createChecklistServer>;
