import { expect } from "bun:test";

import { OPERATOR } from "../../../src/access";
import { type EmailMessage, recipientsOf } from "../../../src/email";
import { DEFAULTS } from "../../../src/runner";

/** All a reader sees of an email. */
export const contentOf = ({ subject, text = "", html = "" }: EmailMessage): string =>
  [subject, text, html].join("\n");

/** Those of `messages` that go to the owner. */
export const toOwner = (messages: readonly EmailMessage[]): readonly EmailMessage[] =>
  messages.filter((message) => recipientsOf(message).includes(OPERATOR));

/** Checks an email to the owner: to them alone, naming the tier and linking to the inbox, with none of `hidden` in it. */
export function expectOwnerEmail(
  message: EmailMessage | undefined,
  hidden: readonly string[],
): void {
  expect(message, "no email went to the owner").toBeDefined();
  if (message === undefined) return;
  expect(recipientsOf(message)).toEqual([OPERATOR]);
  expect(message.subject).toContain(DEFAULTS.OSN_ENV);
  expect(contentOf(message)).toContain(DEFAULTS.SUPPORT_INBOX_ORIGIN);
  expect(hidden.filter((word) => contentOf(message).includes(word))).toEqual([]);
}
