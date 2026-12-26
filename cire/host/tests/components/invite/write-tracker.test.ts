import { describe, expect, it } from "vitest";

import { createWriteTracker } from "../../../src/components/invite/write-tracker";

type Outcome = "saved" | "refused" | "lost" | "unusable";

interface Step {
  name: string;
  take: () => void;
}

interface End {
  order: readonly number[];
  page: string;
  server: string;
  unsettled: boolean;
  readFailedLast: boolean;
  overlapped: boolean;
  reads: number;
}

const ROW = (changes: ReadonlySet<number>) => [...changes].toSorted().join(",");

async function turn() {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

async function play(
  outcomes: readonly Outcome[],
  failedReads: number,
  choose: (count: number) => number,
): Promise<Omit<End, "order">> {
  const server = new Set<number>();
  let page = "";
  let reads = 0;
  let readFailedLast = false;
  let overlapped = false;
  let failuresLeft = failedReads;
  let writesOut = 0;
  const ready: Step[] = [];
  const add = (name: string, act: () => void) => {
    const step: Step = {
      name,
      take: () => {
        ready.splice(ready.indexOf(step), 1);
        act();
      },
    };
    ready.push(step);
    return step;
  };

  const tracker = createWriteTracker(async (isCurrent) => {
    reads += 1;
    const answer = await new Promise<string | null>((resolve) => {
      const failure = failuresLeft > 0 ? add("read fails", () => fail()) : null;
      const fail = () => {
        failuresLeft -= 1;
        for (const step of [arrival, landing]) {
          if (step && ready.includes(step)) ready.splice(ready.indexOf(step), 1);
        }
        resolve(null);
      };
      let landing: Step | null = null;
      const arrival = add("read reaches the server", () => {
        const row = ROW(server);
        landing = add("read lands", () => {
          if (failure && ready.includes(failure)) ready.splice(ready.indexOf(failure), 1);
          resolve(row);
        });
      });
    });
    if (!isCurrent()) return false;
    readFailedLast = answer === null;
    if (answer === null) return false;
    page = answer;
    return true;
  });

  outcomes.forEach((outcome, i) => {
    add(`write ${i} starts`, () => {
      if (writesOut > 0) overlapped = true;
      writesOut += 1;
      void tracker
        .write(async (answerUnusable) => {
          const answer = await new Promise<string | null>((resolve, reject) => {
            add(`write ${i} reaches the server`, () => {
              if (outcome !== "refused") server.add(i);
              const row = ROW(server);
              add(`write ${i} answers`, () => {
                writesOut -= 1;
                if (outcome === "saved") resolve(row);
                else if (outcome === "unusable") resolve(null);
                else reject(new Error(outcome));
              });
            });
          });
          if (answer === null) answerUnusable();
          else page = answer;
        })
        .catch(() => {});
    });
  });

  while (ready.length > 0) {
    ready[choose(ready.length)]!.take();
    // oxlint-disable-next-line no-await-in-loop -- each event waits for what the last one started
    await turn();
  }
  return {
    page,
    server: ROW(server),
    unsettled: tracker.unsettled(),
    readFailedLast,
    overlapped,
    reads,
  };
}

async function everyOrder(outcomes: readonly Outcome[], failedReads = 0): Promise<End[]> {
  const ends: End[] = [];
  let next: number[] | null = [];
  while (next) {
    const path: number[] = next;
    const order: number[] = [];
    const widths: number[] = [];
    // oxlint-disable-next-line no-await-in-loop -- one run decides the next one's order
    const end = await play(outcomes, failedReads, (count) => {
      const pick = path[order.length] ?? 0;
      order.push(pick);
      widths.push(count);
      return pick;
    });
    ends.push({ ...end, order });
    let at = order.length - 1;
    while (at >= 0 && order[at]! + 1 >= widths[at]!) at -= 1;
    next = at < 0 ? null : [...order.slice(0, at), order[at]! + 1];
  }
  return ends;
}

const onNewestRow = (end: End) => end.page === end.server && !end.unsettled;

describe("createWriteTracker, in every order of starts, arrivals and answers", () => {
  it.each<{ outcomes: Outcome[]; orders: number }>([
    { outcomes: ["saved"], orders: 1 },
    { outcomes: ["unusable"], orders: 1 },
    { outcomes: ["saved", "saved"], orders: 20 },
    { outcomes: ["saved", "refused"], orders: 20 },
    { outcomes: ["saved", "unusable"], orders: 40 },
    { outcomes: ["refused", "refused"], orders: 20 },
    { outcomes: ["saved", "saved", "saved"], orders: 2760 },
    { outcomes: ["saved", "saved", "refused"], orders: 2760 },
    { outcomes: ["saved", "saved", "unusable"], orders: 6280 },
  ])("ends on the newest row for writes $outcomes", async ({ outcomes, orders }) => {
    const ends = await everyOrder(outcomes);
    expect(ends.filter((end) => !onNewestRow(end))).toEqual([]);
    expect(ends).toHaveLength(orders);
  });

  it("ends on the newest row when a saved write's answer is lost while another is out", async () => {
    const overlapped = (await everyOrder(["saved", "lost"])).filter((end) => end.overlapped);
    expect(overlapped).not.toHaveLength(0);
    expect(overlapped.filter((end) => !onNewestRow(end))).toEqual([]);
  });

  it.each<{ outcomes: Outcome[] }>([
    { outcomes: ["saved", "saved"] },
    { outcomes: ["saved", "saved", "saved"] },
  ])("is unsettled only where the last read failed, for writes $outcomes", async ({ outcomes }) => {
    const ends = await everyOrder(outcomes, 1);
    const [failed, landed] = [true, false].map((last) =>
      ends.filter((end) => end.readFailedLast === last),
    );
    expect(failed).not.toHaveLength(0);
    expect(failed!.filter((end) => !end.unsettled)).toEqual([]);
    expect(landed!.filter((end) => !onNewestRow(end))).toEqual([]);
  });

  it("reads again after two writes that start as a read's row is shown", async () => {
    let reads = 0;
    let shown!: () => void;
    const { write, unsettled } = createWriteTracker(() => {
      reads += 1;
      return new Promise((resolve) => (shown = () => resolve(true)));
    });
    await Promise.all([write(async () => {}), write(async () => {})]);
    expect(reads).toBe(1);

    shown();
    await Promise.all([write(async () => {}), write(async () => {})]);

    expect(reads).toBe(2);
    shown();
    await turn();
    expect(unsettled()).toBe(false);
  });

  it("reads at most once for each write, and never for writes that do not overlap", async () => {
    const ends = await everyOrder(["saved", "saved"]);
    expect(ends.filter((end) => end.reads > (end.overlapped ? 2 : 0))).toEqual([]);
  });
});
