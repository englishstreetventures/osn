import { emailEscape } from "./button";

/**
 * What every email to a wedding's guest carries, whatever it is about. cire's
 * guest comms pipeline fills it for each address; a guest template's data
 * extends it.
 */
export interface GuestMailFrame {
  /** The wedding as the couple named it, e.g. "Ama & Jonah". */
  readonly weddingName: string;
  /**
   * A link that stops this wedding's emails to this address without signing
   * in. Also named in `List-Unsubscribe` and `List-Unsubscribe-Post`
   * (RFC 8058), so a mail client can offer one-click unsubscribe.
   */
  readonly unsubscribeUrl: string;
  /** Cire's guest privacy notice. */
  readonly privacyNoticeUrl: string;
  /**
   * The wedding's hosts gave this address, not the guest: the email says so
   * and links the notice (GDPR Art. 14).
   */
  readonly hostAdded: boolean;
}

/** The fields of {@link GuestMailFrame}, which the pipeline fills. */
export const GUEST_FRAME_FIELDS = [
  "weddingName",
  "unsubscribeUrl",
  "privacyNoticeUrl",
  "hostAdded",
] as const satisfies readonly (keyof GuestMailFrame)[];

/** `text` with every line break turned into a space. */
export const oneLine = (text: string): string => text.replaceAll(/[\r\n]+/g, " ");

const SHOWN_NAME_MAX = 60;
const SHOWN_DIGITS_MAX = 4;
const SHOWN_HAN_NUMERALS_MAX = 4;

const NEVER_SHOWN =
  /[\p{C}\p{Default_Ignorable_Code_Point}\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}⃣]/gu;
const PLAIN_NAME = /^(?:[\p{L}\p{M}\p{Nd} &+'’\-–,()]|\.(?= |$))+$/u;
const STOP_LETTER =
  /[\u{1d16d}\u{302e}\u{302f}\u{887}\u{971}\u{119e}\u{11a2}\u{1427}\u{18df}\u{4e36}\u{a4f8}-\u{a4fd}\u{a78f}\u{1bc84}\u{1bc94}]/u;
const WORD = /[\p{L}\p{M}\p{N}]+/gu;
const LATIN_WORD =
  /^(?:\p{Script=Latin}|\p{Script=Han}|\p{Script_Extensions=Hiragana}|\p{Script_Extensions=Katakana}|[가-힣ʻʼʾʿ0-9]|\p{Mn})+$/u;
const HAN_NUMERAL = "[零一二三四五六七八九壹贰貳叁參参肆伍陆陸柒捌玖]";
const HAN_NUMERALS = new RegExp(HAN_NUMERAL, "gu");
const NAME_LETTER = String.raw`(?:(?!${HAN_NUMERAL})\p{Script=Han}|(?=\p{Lo})[\p{Script=Hiragana}\p{Script=Katakana}])`;
const DIGITS = new RegExp(
  String.raw`(?:\p{Nd}|${HAN_NUMERAL}){2,}|\p{Nd}|(?<!${NAME_LETTER})${HAN_NUMERAL}(?!${NAME_LETTER})`,
  "gu",
);
const OTHER_DIGIT = /[^\P{Nd}0-9]/u;
const digitsIn = (name: string): number => [...(name.match(DIGITS) ?? []).join("")].length;
const mixesScripts = (word: string): boolean =>
  (/\p{Script=Latin}/u.test(word) && !LATIN_WORD.test(word)) ||
  (OTHER_DIGIT.test(word) && !/^\p{Nd}+$/u.test(word));

/**
 * The wedding's name as an email may show it to someone who may not know the
 * wedding, or null when it is not a plain one.
 *
 * Emoji and characters nobody sees are taken out of the name first, and what is
 * left is both what is judged and what is shown. It is plain when it holds only
 * letters of any script, digits, spaces and `& + ' ’ - – , . ( )`, with a full
 * stop only at the end of a word and no letter or mark shaped as one, at most 4
 * digits, 4 Han numerals and 60 characters, and at least one letter. A Han numeral
 * counts as a digit too, unless it is a letter of a name, as in 一郎 or 三ツ矢: next
 * to a Han character that is no numeral or to a kana letter, and to no digit or
 * numeral. The length mark ー is no kana letter. A word with a Latin letter holds
 * otherwise only ASCII digits, accents, Han, kana, Hangul syllables, and four
 * modifier letters: the ʻokina, the modifier apostrophe, and ʾ and ʿ. A digit
 * outside 0-9 stands only in a word made wholly of digits, since some are drawn as
 * a full stop. That is to keep an address to follow, write to or ring out of it.
 */
export function plainName(weddingName: string): string | null {
  const name = weddingName
    .normalize("NFKC")
    .replaceAll(/\s+/gu, " ")
    .replaceAll(NEVER_SHOWN, "")
    .replaceAll(/ {2,}/g, " ")
    .trim();
  const plain =
    PLAIN_NAME.test(name) &&
    !STOP_LETTER.test(name) &&
    /\p{L}/u.test(name) &&
    [...name].length <= SHOWN_NAME_MAX &&
    digitsIn(name) <= SHOWN_DIGITS_MAX &&
    (name.match(HAN_NUMERALS) ?? []).length <= SHOWN_HAN_NUMERALS_MAX &&
    !(name.match(WORD) ?? []).some(mixesScripts);
  return plain ? name : null;
}

/** Why a {@link guestFooter} says the email came, for a wedding whose {@link plainName} is `name`. */
export const plainFooterReason = (name: string | null): string =>
  name === null
    ? "This email is for a guest of a wedding on Cire."
    : `This email is for a guest of ${name}, which sends its news through Cire Weddings.`;

const MUTED = "color:#666;font-size:14px";

/** The footer every guest email ends with, and its unsubscribe headers. */
export interface GuestFooter {
  /** The footer's lines of plain text. */
  readonly text: readonly string[];
  /** The footer as HTML. */
  readonly html: string;
  /** `List-Unsubscribe` and `List-Unsubscribe-Post`. */
  readonly headers: Readonly<Record<string, string>>;
}

/**
 * The footer every guest email ends with, as text lines and HTML, and the
 * unsubscribe headers. URLs lose any line break first, so no value can start
 * a new header. `why` says why this address gets the email. By default it speaks
 * of a guest, not the reader: nobody has checked that the two are the same.
 */
export function guestFooter(
  frame: GuestMailFrame,
  why = `This email is for a guest of ${oneLine(frame.weddingName)}, which sends its news through Cire Weddings.`,
): GuestFooter {
  const unsubscribeUrl = frame.unsubscribeUrl.replaceAll(/[\r\n]+/g, "");
  const privacyNoticeUrl = frame.privacyNoticeUrl.replaceAll(/[\r\n]+/g, "");
  const added = "The hosts added this address.";
  const text = [
    "--",
    why,
    ...(frame.hostAdded ? [added] : []),
    `Stop emails about this wedding: ${unsubscribeUrl}`,
    `How Cire uses your address: ${privacyNoticeUrl}`,
    "",
    "Cire Weddings",
  ];
  const html =
    `<hr style="border:none;border-top:1px solid #ddd;margin:24px 0">` +
    `<p style="${MUTED}">${emailEscape(why)}${frame.hostAdded ? ` ${emailEscape(added)}` : ""}</p>` +
    `<p style="${MUTED}"><a href="${emailEscape(unsubscribeUrl)}">Stop emails about this wedding</a></p>` +
    `<p style="${MUTED}"><a href="${emailEscape(privacyNoticeUrl)}">How Cire uses your address</a></p>` +
    `<p style="${MUTED}">Cire Weddings</p>`;
  return {
    text,
    html,
    headers: {
      "List-Unsubscribe": `<${unsubscribeUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
