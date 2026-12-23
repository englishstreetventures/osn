import { describe, expect, it } from "vitest";

import {
  currencyAfterCountry,
  joinTitle,
  pagesFor,
  pageToShow,
  SETUP_PAGES,
  type SetupPage,
  splitTitle,
} from "../../../src/components/setup/setup-flow";

describe("pagesFor", () => {
  it("ends on the plan page where plans are sold", () => {
    expect(pagesFor(true)).toEqual(["names", "partner", "country", "month", "size", "plan"]);
  });

  it("ends on the size page where none are", () => {
    expect(pagesFor(false)).toEqual(["names", "partner", "country", "month", "size"]);
  });
});

describe("pageToShow", () => {
  const WITH_PLANS: Record<SetupPage, SetupPage[]> = {
    names: ["names", "names", "names", "names", "names", "names"],
    partner: ["names", "partner", "partner", "partner", "partner", "partner"],
    country: ["names", "partner", "country", "country", "country", "country"],
    month: ["names", "partner", "country", "month", "month", "month"],
    size: ["names", "partner", "country", "month", "size", "size"],
    plan: ["names", "partner", "country", "month", "size", "plan"],
  };
  const WITHOUT_PLANS: Record<SetupPage, SetupPage[]> = {
    ...WITH_PLANS,
    plan: ["names", "partner", "country", "month", "size", "size"],
  };

  const shownFor = (reached: SetupPage, sells: boolean) =>
    SETUP_PAGES.map((asked) =>
      pageToShow({ asked, reached, sells, tier: "ivory", returned: false }),
    );

  it.each(SETUP_PAGES)("shows no page past %s once that is the one reached", (reached) => {
    expect(shownFor(reached, true)).toEqual(WITH_PLANS[reached]);
  });

  it.each(SETUP_PAGES)("does the same at %s, with size for plan, where no plan is sold", (r) => {
    expect(shownFor(r, false)).toEqual(WITHOUT_PLANS[r]);
  });

  const plan = { asked: "plan", reached: "plan", sells: false } as const;

  it.each(["gold", "crimson"] as const)("shows the plan page to a wedding on %s", (tier) => {
    expect(pageToShow({ ...plan, tier, returned: false })).toBe("plan");
  });

  it("shows the plan page on a return from Stripe", () => {
    expect(pageToShow({ ...plan, tier: "ivory", returned: true })).toBe("plan");
  });

  it("holds a return from Stripe to the page reached", () => {
    expect(pageToShow({ ...plan, reached: "month", tier: "gold", returned: true })).toBe("month");
  });
});

describe("the title and its two names", () => {
  it("joins two names without the spaces typed round them", () => {
    expect(joinTitle(" Mia ", "Sam  ")).toBe("Mia & Sam");
  });

  it("splits a title back into the names it was joined from", () => {
    expect(splitTitle("Mia Rose & Sam")).toEqual(["Mia Rose", "Sam"]);
  });

  it.each(["Our wedding", "Mia&Sam", "Mia & Sam & Alex", ""])(
    "leaves %j whole, since it does not hold two names",
    (title) => {
      expect(splitTitle(title)).toBeNull();
    },
  );
});

describe("currencyAfterCountry", () => {
  const profile = (country: string | null, currency: string, budgetTotalMinor?: number) => ({
    country,
    currency,
    budgetTotalMinor: budgetTotalMinor ?? null,
  });

  describe("on the first visit", () => {
    const first = { firstVisit: true, guess: "GB" } as const;

    it("takes the chosen country's currency in place of a new wedding's dollars", () => {
      expect(currencyAfterCountry({ ...first, saved: profile(null, "AUD"), country: "FR" })).toBe(
        "EUR",
      );
    });

    it("takes the guessed country's currency when no country is given", () => {
      expect(currencyAfterCountry({ ...first, saved: profile(null, "AUD"), country: null })).toBe(
        "GBP",
      );
    });

    it("leaves a new wedding's dollars with neither a country nor a guess", () => {
      expect(
        currencyAfterCountry({
          firstVisit: true,
          guess: null,
          saved: profile(null, "AUD"),
          country: null,
        }),
      ).toBeNull();
    });

    it("answers null when the currency is already the right one", () => {
      expect(
        currencyAfterCountry({ ...first, saved: profile(null, "AUD"), country: "AU" }),
      ).toBeNull();
    });

    it("takes the currency of a country already saved in Settings", () => {
      expect(currencyAfterCountry({ ...first, saved: profile("NZ", "AUD"), country: "NZ" })).toBe(
        "NZD",
      );
    });

    it("leaves a currency picked by hand", () => {
      expect(
        currencyAfterCountry({ ...first, saved: profile(null, "USD"), country: "FR" }),
      ).toBeNull();
    });

    it("leaves the currency of a saved budget", () => {
      expect(
        currencyAfterCountry({ ...first, saved: profile(null, "AUD", 4_000_000), country: "FR" }),
      ).toBeNull();
    });
  });

  describe("on a later visit", () => {
    const later = { firstVisit: false, guess: "GB" } as const;

    it("follows a changed country while the currency is the last country's", () => {
      expect(currencyAfterCountry({ ...later, saved: profile("AU", "AUD"), country: "NZ" })).toBe(
        "NZD",
      );
    });

    it("follows a first country while the currency is the guess's", () => {
      expect(currencyAfterCountry({ ...later, saved: profile(null, "GBP"), country: "FR" })).toBe(
        "EUR",
      );
    });

    it("goes back to the guess's currency when the country is cleared", () => {
      expect(currencyAfterCountry({ ...later, saved: profile("FR", "EUR"), country: null })).toBe(
        "GBP",
      );
    });

    it("reads a profile from an API with no country as one that has none", () => {
      const saved = { currency: "GBP", budgetTotalMinor: null };
      expect(currencyAfterCountry({ ...later, saved, country: "FR" })).toBe("EUR");
      expect(currencyAfterCountry({ ...later, saved, country: null })).toBeNull();
    });

    it("leaves the currency when the country is the saved one, or still none", () => {
      expect(
        currencyAfterCountry({ ...later, saved: profile("NZ", "NZD"), country: "NZ" }),
      ).toBeNull();
      expect(
        currencyAfterCountry({
          firstVisit: false,
          guess: "FR",
          saved: profile(null, "EUR"),
          country: null,
        }),
      ).toBeNull();
    });

    it("leaves a currency picked by hand, a new wedding's dollars among them", () => {
      expect(
        currencyAfterCountry({ ...later, saved: profile("NZ", "USD"), country: "FR" }),
      ).toBeNull();
      expect(
        currencyAfterCountry({ ...later, saved: profile("NZ", "AUD"), country: "FR" }),
      ).toBeNull();
    });

    it("leaves the currency of a saved budget, a budget of nothing among them", () => {
      expect(
        currencyAfterCountry({ ...later, saved: profile("AU", "AUD", 0), country: "NZ" }),
      ).toBeNull();
    });
  });
});
