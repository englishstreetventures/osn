import type { SupportBinding, SupportOpenInput } from "../../src/lib/support-worker";

/** The methods cire-api's routes call. */
export type SupportMethod = "open" | "list" | "read" | "writeAgain" | "close" | "unread";

/** One call the stand-in took. */
export interface SupportCall {
  readonly method: SupportMethod;
  readonly input: unknown;
}

interface Held {
  readonly profile: string;
  readonly sender: "host" | "vendor";
  readonly ticket: Readonly<Record<string, unknown>> & { readonly id: string };
  readonly messages: readonly Readonly<Record<string, unknown>>[];
}

/** When the first ticket the stand-in holds was begun, in Unix milliseconds. */
export const BEGUN = 1_800_000_000_000;

/**
 * A stand-in for the Musubi support Worker that keeps its contract: a ticket is
 * its writer's alone, listed under the portal it was sent from, and one that is
 * someone else's answers as one that does not exist. `answers` replaces a
 * method's answer, to refuse, throw or answer outside the contract.
 */
export function fakeSupportWorker(answers: Partial<Record<SupportMethod, () => unknown>> = {}) {
  const calls: SupportCall[] = [];
  const held: Held[] = [];

  const mine = (input: { profile: string; ticket: string }) =>
    held.find(({ profile, ticket }) => profile === input.profile && ticket.id === input.ticket);
  const missing = { ok: false, error: "not_found" };

  const own: Record<SupportMethod, (input: never) => unknown> = {
    open: ({ profile, sender, about, text, begunAt }: SupportOpenInput) => {
      const id = `ticket_${held.length + 1}`;
      const reference = `CS-22222${held.length + 2}`;
      held.push({
        profile,
        sender,
        ticket: {
          id,
          reference,
          sender,
          status: "new",
          about,
          createdAt: begunAt,
          lastMessageAt: begunAt + 5,
        },
        messages: [{ id: `msg_${id}`, author: "customer", text, createdAt: begunAt + 5 }],
      });
      return { ok: true, id, reference };
    },
    list: (input: { profile: string; sender: string }) => ({
      ok: true,
      tickets: held
        .filter(({ profile, sender }) => profile === input.profile && sender === input.sender)
        .map(({ ticket }) => ({ ...ticket, unread: true })),
    }),
    read: (input: { profile: string; ticket: string }) => {
      const found = mine(input);
      return found ? { ok: true, ticket: found.ticket, messages: found.messages } : missing;
    },
    writeAgain: (input: { profile: string; ticket: string }) =>
      mine(input) ? { ok: true } : missing,
    close: (input: { profile: string; ticket: string }) => (mine(input) ? { ok: true } : missing),
    unread: (input: { profile: string; sender: string }) => ({
      ok: true,
      count: held.filter(
        ({ profile, sender }) => profile === input.profile && sender === input.sender,
      ).length,
    }),
  };

  const answer = (method: SupportMethod) => async (input: never) => {
    calls.push({ method, input });
    const replaced = answers[method];
    return replaced === undefined ? own[method](input) : replaced();
  };
  const binding = {
    open: answer("open"),
    list: answer("list"),
    read: answer("read"),
    writeAgain: answer("writeAgain"),
    close: answer("close"),
    unread: answer("unread"),
  } as unknown as SupportBinding;

  return { binding, calls };
}
