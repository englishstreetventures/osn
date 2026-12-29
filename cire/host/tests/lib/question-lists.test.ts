import { describe, expect, it } from "vitest";

import { createQuestionLists } from "../../src/lib/question-lists";
import type { QuestionsApi, RsvpQuestion } from "../../src/lib/rsvp-questions-api";
import { deferred } from "../test-support/deferred";

const question = (id: string, prompt = id): RsvpQuestion => ({
  id,
  eventId: "e",
  kind: "text",
  scope: "person",
  prompt,
  sortOrder: 0,
  rev: 1,
  retired: false,
  answerCount: 0,
  retiredSelections: 0,
  options: [],
});

function held() {
  const reads: ReturnType<typeof deferred<RsvpQuestion[]>>[] = [];
  const api: Pick<QuestionsApi, "list"> = {
    list: () => {
      const read = deferred<RsvpQuestion[]>();
      reads.push(read);
      return read.promise;
    },
  };
  const lists = createQuestionLists(api as QuestionsApi);
  return { lists, reads, words: () => lists.of("e")?.map(({ prompt }) => prompt) };
}

const turn = () => new Promise((resolve) => setTimeout(resolve));

describe("the lists behind the Questions page", () => {
  it("shows the newest read, whichever comes back last", async () => {
    const { lists, reads, words } = held();
    const first = lists.read("e");
    const second = lists.read("e");
    reads[1]!.resolve([question("new")]);
    await second;
    reads[0]!.resolve([question("old")]);
    await first;
    expect(words()).toEqual(["new"]);
    expect(reads).toHaveLength(2);
  });

  it("fails only when the newest read does", async () => {
    const { lists, reads } = held();
    const first = lists.read("e");
    const second = lists.read("e");
    reads[0]!.reject(new Error("old"));
    await expect(first).resolves.toBeUndefined();
    reads[1]!.reject(new Error("new"));
    await expect(second).rejects.toThrow("new");
  });

  it("reads again when a write landed while the read was out", async () => {
    const { lists, reads, words } = held();
    lists.set("e", [question("q", "before")]);
    const read = lists.read("e");
    await lists.write("q", async () => lists.put(question("q", "after")));
    reads[0]!.resolve([question("q", "before")]);
    await turn();
    expect(words()).toEqual(["after"]);
    expect(reads).toHaveLength(2);
    reads[1]!.resolve([question("q", "after"), question("r")]);
    await read;
    expect(words()).toEqual(["after", "r"]);
  });

  const madeAgain = async () => {
    const lists = held();
    const read = lists.lists.read("e");
    await lists.lists.write("q", async () => {});
    lists.reads[0]!.resolve([question("stale")]);
    await turn();
    expect(lists.reads).toHaveLength(2);
    return { ...lists, read };
  };

  it("fails when the read it makes again does", async () => {
    const { reads, read, words } = await madeAgain();
    reads[1]!.reject(new Error("again"));
    await expect(read).rejects.toThrow("again");
    expect(words()).toBeUndefined();
  });

  it("leaves a newer read to answer when the one it makes again fails", async () => {
    const { lists, reads, read, words } = await madeAgain();
    const newer = lists.read("e");
    reads[1]!.reject(new Error("again"));
    await expect(read).resolves.toBeUndefined();
    reads[2]!.resolve([question("new")]);
    await newer;
    expect(words()).toEqual(["new"]);
  });

  it("owes a read that comes back during a write, once, when the writes are done", async () => {
    const { lists, reads, words } = held();
    const slow = deferred<void>();
    const write = lists.write("q", () => slow.promise);
    const read = lists.read("e");
    reads[0]!.resolve([question("stale")]);
    await read;
    expect(lists.takeOwed()).toEqual([]);
    expect(words()).toBeUndefined();
    slow.resolve();
    await write;
    expect(lists.takeOwed()).toEqual(["e"]);
    expect(lists.takeOwed()).toEqual([]);
  });

  it("sends writes to one question in turn, past one that was refused", async () => {
    const { lists } = held();
    const order: string[] = [];
    const slow = deferred<void>();
    const first = lists.write("q", async () => {
      await slow.promise;
      order.push("first");
      throw new Error("refused");
    });
    const second = lists.write("q", async () => order.push("second"));
    await lists.write("r", async () => order.push("other"));
    expect(order).toEqual(["other"]);
    slow.resolve();
    await expect(first).rejects.toThrow("refused");
    await second;
    expect(order).toEqual(["other", "first", "second"]);
  });

  it("puts a question in its own place, or last, and takes out one alone", () => {
    const { lists, words } = held();
    lists.put(question("a"));
    lists.put(question("b"));
    lists.put(question("a", "a reworded"));
    expect(words()).toEqual(["a reworded", "b"]);
    lists.drop(question("a"));
    expect(words()).toEqual(["b"]);
  });
});
