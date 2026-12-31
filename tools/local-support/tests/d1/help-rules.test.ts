import { expect, setDefaultTimeout, test } from "bun:test";

import { replyToProblem } from "@shared/email";

import {
  ADDRESS_LIMIT,
  isReplyAddress,
  TEXT_LIMIT,
  textProblem,
} from "../../../../cire/ui/src/help/rules";
import { scenario } from "./support/scenario";

setDefaultTimeout(240_000);

const long = (length: number) => "a".repeat(length);
const TEXTS = [
  "",
  " \n\t ",
  "\u00a0",
  "a",
  long(TEXT_LIMIT),
  ` ${long(TEXT_LIMIT)}\n`,
  long(TEXT_LIMIT + 1),
];

const DOMAIN = "@example.test";
const ADDRESSES = [
  "",
  "ana@example.test",
  "ana@one@two.test",
  "ana@example.test, ben@example.test",
  "ana@example.test\n",
  `${long(ADDRESS_LIMIT - DOMAIN.length)}${DOMAIN}`,
  `${long(ADDRESS_LIMIT - DOMAIN.length + 1)}${DOMAIN}`,
];

test("the Help form's rules take and refuse what the Worker does", () =>
  scenario("the Help form's rules", async (s) => {
    for (const [place, text] of TEXTS.entries()) {
      const answer = await s.open({ profile: `usr_text_${place}`, text });
      expect({ text: text.length, taken: answer.ok }).toEqual({
        text: text.length,
        taken: textProblem(text) === null,
      });
    }
    for (const [place, replyTo] of ADDRESSES.entries()) {
      const answer = await s.open({ profile: `usr_address_${place}`, replyTo });
      expect({ replyTo, taken: answer.ok }).toEqual({ replyTo, taken: isReplyAddress(replyTo) });
    }
  }));

test("the Help form's address rule is replyToProblem's, for each character up to U+FFFF", () => {
  const apart: string[] = [];
  for (let code = 0; code <= 0xffff; code++) {
    const c = String.fromCharCode(code);
    for (const address of [`a${c}@b.c`, `a@b${c}.c`]) {
      if (isReplyAddress(address) !== (replyToProblem(address) === null)) {
        apart.push(`U+${code.toString(16)} in ${JSON.stringify(address)}`);
      }
    }
  }
  expect(apart).toEqual([]);
});
