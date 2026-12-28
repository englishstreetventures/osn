import type { Question } from "../types";

export type Mail = { id: string; session: string; text: string };

export type Board = {
  at: number;
  lastOk: number | null;
  bare: string;
  places: readonly string[];
  needs: readonly string[];
  mail: readonly Mail[];
  question: Question | null;
};

type Stored = {
  readonly at?: unknown;
  readonly lastOk?: unknown;
  readonly bare?: unknown;
  readonly places?: unknown;
  readonly needs?: unknown;
  readonly mail?: unknown;
  readonly question?: unknown;
  readonly id?: unknown;
  readonly key?: unknown;
  readonly session?: unknown;
  readonly text?: unknown;
  readonly pull?: unknown;
  readonly waiting?: unknown;
};

const isObject = (value: unknown): value is Stored =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isNumber = (value: unknown): value is number => Number.isSafeInteger(value);
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

export const printable = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ");

const mailOf = (value: unknown): Mail[] =>
  isObject(value) && isText(value.id) && isText(value.session) && isText(value.text)
    ? [{ id: value.id, session: value.session, text: value.text }]
    : [];

const questionOf = (value: unknown): Question | null =>
  isObject(value) && isText(value.key) && isText(value.session) && isNumber(value.pull)
    ? {
        key: value.key,
        session: value.session,
        pull: value.pull,
        waiting: listOf(value.waiting).filter(isNumber),
      }
    : null;

export const boardOf = (text: string): Board | null => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(value) || !isNumber(value.at) || !isText(value.bare)) return null;
  return {
    at: value.at,
    lastOk: isNumber(value.lastOk) ? value.lastOk : null,
    bare: value.bare,
    places: [value.bare, ...listOf(value.places).filter(isText)],
    needs: listOf(value.needs).filter(isText).map(printable),
    mail: listOf(value.mail).flatMap(mailOf),
    question: questionOf(value.question),
  };
};
