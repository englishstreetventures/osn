import type {
  SupportBinding,
  SupportForgetPeopleInput,
  SupportForgetSubjectsInput,
  SupportOpenInput,
  SupportOpenSignedOutInput,
} from "../../src/lib/support-worker";

/** The methods cire-api's routes call. */
export type SupportMethod =
  | "open"
  | "openSignedOut"
  | "status"
  | "list"
  | "read"
  | "writeAgain"
  | "close"
  | "unread"
  | "forgetPeople";

/** One call the stand-in took. */
export interface SupportCall {
  readonly method: SupportMethod;
  readonly input: unknown;
}

interface Held {
  readonly profile: string;
  readonly sender: "host" | "vendor";
  readonly ticket: Record<string, unknown> & { readonly id: string };
  readonly messages: Readonly<Record<string, unknown>>[];
  unread: boolean;
}

/**
 * A stand-in for the Musubi support Worker that keeps its contract: a ticket is
 * its writer's alone, listed under the portal it was sent from, and one that is
 * someone else's answers as one that does not exist. A ticket is unread from an
 * answer of support's, which `reply` writes, until its writer reads it. One from
 * someone signed out is told apart by its `sendKey` alone, and no one lists it.
 * `answers` replaces a method's answer, to refuse, throw or answer outside the
 * contract.
 */
export function fakeSupportWorker(answers: Partial<Record<SupportMethod, () => unknown>> = {}) {
  const calls: SupportCall[] = [];
  const held: Held[] = [];
  const signedOut = new Map<string, string>();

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
        unread: false,
      });
      return { ok: true, id, reference };
    },
    openSignedOut: ({ sendKey }: SupportOpenSignedOutInput) => {
      const reference = signedOut.get(sendKey) ?? `CS-22222${signedOut.size + 2}`;
      signedOut.set(sendKey, reference);
      return { ok: true, reference };
    },
    status: () => ({ ok: true, signedOutFull: false }),
    list: (input: { profile: string; sender: string }) => ({
      ok: true,
      tickets: held
        .filter(({ profile, sender }) => profile === input.profile && sender === input.sender)
        .map(({ ticket, unread }) => Object.assign({ unread }, ticket)),
    }),
    read: (input: { profile: string; ticket: string }) => {
      const found = mine(input);
      if (!found) return missing;
      found.unread = false;
      return { ok: true, ticket: found.ticket, messages: found.messages };
    },
    writeAgain: (input: { profile: string; ticket: string; text: string }) => {
      const found = mine(input);
      if (!found) return missing;
      found.messages.push({
        id: `msg_${found.messages.length}_${input.ticket}`,
        author: "customer",
        text: input.text,
        createdAt: Number(found.ticket.lastMessageAt),
      });
      return { ok: true };
    },
    close: (input: { profile: string; ticket: string }) => (mine(input) ? { ok: true } : missing),
    unread: (input: { profile: string; sender: string }) => ({
      ok: true,
      count: held.filter(
        ({ profile, sender, unread }) =>
          unread && profile === input.profile && sender === input.sender,
      ).length,
    }),
    forgetPeople: ({ people }: SupportForgetPeopleInput) => {
      const goes = ({ profile, ticket }: Held) =>
        people.some((one) => one.profile === profile && Number(ticket.createdAt) <= one.before);
      held.splice(0, held.length, ...held.filter((one) => !goes(one)));
      return { ok: true };
    },
  };

  const answer = (method: SupportMethod) => async (input: never) => {
    calls.push({ method, input });
    const replaced = answers[method];
    return replaced === undefined ? own[method](input) : replaced();
  };
  const binding = {
    open: answer("open"),
    openSignedOut: answer("openSignedOut"),
    status: answer("status"),
    list: answer("list"),
    read: answer("read"),
    writeAgain: answer("writeAgain"),
    close: answer("close"),
    unread: answer("unread"),
    forgetPeople: answer("forgetPeople"),
  } as unknown as SupportBinding;

  const reply = (id: string, text: string, createdAt: number) => {
    const found = held.find(({ ticket }) => ticket.id === id);
    if (!found) throw new Error("no such ticket");
    found.messages.push({ id: `msg_reply_${id}`, author: "support", text, createdAt });
    Object.assign(found.ticket, { status: "answered", lastMessageAt: createdAt });
    found.unread = true;
  };

  return { binding, calls, reply };
}

/** One call to forget that the stand-in took. */
export type ForgetCall =
  | { readonly method: "forgetPeople"; readonly input: SupportForgetPeopleInput }
  | { readonly method: "forgetSubjects"; readonly input: SupportForgetSubjectsInput };

/** How many people or weddings `call` names. */
export const forgetSizeOf = (call: ForgetCall): number =>
  call.method === "forgetPeople" ? call.input.people.length : call.input.ids.length;

/** A stand-in for the two calls that forget. `answer` is given each call and how many it is of its method. */
export function fakeForgetWorker(
  answer: (call: ForgetCall, nth: number) => unknown = () => ({ ok: true }),
) {
  const calls: ForgetCall[] = [];
  const take = async (call: ForgetCall) => {
    calls.push(call);
    return answer(call, calls.filter(({ method }) => method === call.method).length);
  };
  const binding = {
    forgetPeople: (input: SupportForgetPeopleInput) => take({ method: "forgetPeople", input }),
    forgetSubjects: (input: SupportForgetSubjectsInput) =>
      take({ method: "forgetSubjects", input }),
  } as unknown as SupportBinding;
  return { binding, calls };
}
