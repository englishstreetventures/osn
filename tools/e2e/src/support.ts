import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { ORIGINS } from "./config";

const CALL_LIMIT_MS = 30_000;

interface Answer {
  readonly ok: boolean;
  readonly id?: string;
  readonly reference?: string;
}

async function call(path: string, args: readonly unknown[]): Promise<Answer> {
  const response = await fetch(`${ORIGINS.support}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(CALL_LIMIT_MS),
  }).catch((cause: unknown) => {
    throw new Error(`support ${path} gave no answer`, { cause });
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`support ${path} answered ${response.status}: ${text}`);
  const answer = JSON.parse(text) as Answer;
  if (!answer.ok) throw new Error(`support ${path} refused: ${text}`);
  return answer;
}

/** Today in UTC on the real clock, which is the support Worker's; the suite clock is behind it. */
export const supportDay = (): string => new Date().toISOString().slice(0, 10);

/** A ticket a host has sent from cire: what `open` takes, less the sender and the keys, which are made here. */
export interface HostTicket {
  /** Who sends it. A new profile unless given. */
  readonly profile?: string;
  readonly text: string;
  readonly page: string;
  readonly wedding?: string;
  /** A UTC day whose `cire_mail` limit the ticket cites. */
  readonly limitDay?: string;
  readonly replyTo?: string;
}

/** A ticket that has been sent, and the profile that can write on it again. */
export interface SentTicket {
  readonly id: string;
  readonly reference: string;
  readonly profile: string;
}

// WARNING: the inbox orders tickets of one millisecond by their random ids, so two sends must not share one.
async function clockMoved(): Promise<void> {
  const from = Date.now();
  // oxlint-disable-next-line no-await-in-loop -- each look waits for the one before
  while (Date.now() <= from) await sleep(1);
}

/** Sends a ticket as a host, through the binding cire-api calls. */
export async function sendTicket(ticket: HostTicket): Promise<SentTicket> {
  const profile = ticket.profile ?? `usr_${randomUUID()}`;
  const { id = "", reference = "" } = await call("cire/open", [
    {
      sendKey: randomUUID(),
      profile,
      sender: "host",
      text: ticket.text,
      replyTo: ticket.replyTo,
      begunAt: Date.now(),
      about: {
        page: ticket.page,
        subject: ticket.wedding && { id: `wed_${randomUUID()}`, name: ticket.wedding },
        limit: ticket.limitDay && { kind: "cire_mail", day: ticket.limitDay },
      },
    },
  ]);
  await clockMoved();
  return { id, reference, profile };
}

/** Adds a message to a ticket, as the person who sent it. */
export async function writeAgain(ticket: SentTicket, text: string): Promise<void> {
  await call("cire/writeAgain", [
    {
      sendKey: randomUUID(),
      profile: ticket.profile,
      ticket: ticket.id,
      text,
    },
  ]);
}

/** Tells the owner that cire's emails for `day` are used up. */
export async function raiseMailLimit(day: string): Promise<void> {
  await call("cire/raiseLimit", [{ kind: "cire_mail", day, cap: 100 }]);
}
