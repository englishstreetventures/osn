import { type Accessor, createSignal } from "solid-js";

import { type AuthFetch, redirectToLogin } from "./api";
import { belowSmallestUnitError, minorToInput, parseMinor } from "./money";
import { refreshSettings, settingsAccessor } from "./settings-store";
import { needsSignIn } from "./wedding-read";

/** A quote read back out of its field, or why it was not, `null` when the page is leaving for sign-in. */
export type QuoteRead = { minor: number | null } | { refused: string | null };

/** A vendor's quote as it is typed, tied to the currency it was typed in. */
export interface QuoteEntry {
  /** What the field shows: the typed words, else the stored quote once the currency is known. */
  text: Accessor<string>;
  type: (text: string) => void;
  /**
   * The quote in minor units, checked against the wedding's currency as settings
   * at most a minute old have it ({@link refreshSettings}). A quote nobody changed is given back as it is stored, unchecked.
   */
  read: (next: "add the vendor" | "save") => Promise<QuoteRead>;
}

export function createQuoteEntry(options: {
  weddingId: string;
  authFetch: AuthFetch;
  /** The wedding's currency, `null` until it is read. */
  currency: Accessor<string | null>;
  /** The quote the vendor already has. */
  stored: number | null;
}): QuoteEntry {
  const { weddingId, authFetch, currency, stored } = options;
  const settings = settingsAccessor(weddingId);
  const [typed, setTyped] = createSignal<string | null>(null);
  const [typedIn, setTypedIn] = createSignal<string | null>(null);

  const storedText = () => {
    const shownIn = currency();
    return stored === null || shownIn === null ? "" : minorToInput(stored, shownIn);
  };
  const text = () => typed() ?? storedText();

  const currencyNow = async (): Promise<string | null | "signed_out"> => {
    try {
      const checked = await refreshSettings(weddingId, authFetch);
      return checked ? (settings()?.currency ?? null) : null;
    } catch (err) {
      return needsSignIn(err) ? "signed_out" : null;
    }
  };

  return {
    text,
    type(next) {
      if (!typed()) setTypedIn(currency());
      setTyped(next);
    },
    async read(next) {
      const words = text().trim();
      if (words === storedText()) return { minor: stored };
      if (words === "") return { minor: null };
      const wroteIn = typedIn();
      const now = await currencyNow();
      if (now === "signed_out") {
        redirectToLogin();
        return { refused: null };
      }
      if (now === null) {
        return { refused: "Couldn't check your wedding's currency. Try again." };
      }
      if (now !== wroteIn) {
        setTypedIn(now);
        return {
          refused: `Your wedding's currency is now ${now}. Check the quote, then ${next}.`,
        };
      }
      const minor = parseMinor(words, now);
      if (minor === null) {
        return {
          refused: belowSmallestUnitError(words, now) ?? "Quote must be a positive amount.",
        };
      }
      return { minor };
    },
  };
}
