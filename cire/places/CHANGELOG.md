# @cire/places

## 0.3.0

### Minor Changes

- 9badc4c: A money gift charges the amount the guest typed, in every currency. A currency's decimals come from one table in `@cire/places/amount`, not from the browser, which gave the forint, the rupiah and others none in some versions and charged a hundredth of the gift. The guest site sends the text as typed and the API reads it with the same function, sends Stripe the figure Stripe expects for the króna, the Ugandan shilling and the ariary, and records a refund in the gift's own units, never as more than the gift. The amounts on offer, the least and the most suit the size of the currency. Budgets and quotes read the same table, and a budget total goes up to 9,000,000,000,000 minor units.

## 0.2.0

### Minor Changes

- 951d5ec: A Cire event can hold the city it is in and that city's country (`place` on each event, `City` and `Country` in the events sheet and the event exports), both or neither. The host finds the city by typing in the event's form, from a list the portal serves itself; a new event takes the city's time zone, and a saved one keeps its own. Guests are not sent either.

  `@cire/places` gains the country names both the API and the portal read, and a list of towns with its search. `@cire/ui`'s `Combobox` gains `chosenOnly`, which takes only a value the caller's `meantBy` names. It also tells `onChange` how the value changed, and draws no panel when it has no row and `empty` is blank.

## 0.1.0

### Minor Changes

- c9d6fcc: A Cire wedding can hold the country its couple are based in (`country` on `PUT …/settings`, an ISO 3166 code or null), checked with the currency against the one list in the new `@cire/places`, and `PUT …/settings` refuses a new month that is already over (`wedding_month_in_past`); a new wedding starts in setup at its partner page, with a country page before the month.
