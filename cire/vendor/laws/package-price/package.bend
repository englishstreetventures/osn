# The packages of a vendor's listing as the listing's form holds and saves
# them: `createPackageDrafts` in cire/vendor/src/components/ListingPackages.tsx,
# with `priceDecimals` (cire/places/src/package-price.ts). How an amount is
# read, shown and printed is tools/bend/amount.bend, which follows
# `readAmount` and `amountText` (cire/vendor/src/lib/package-amount.ts) and the
# digits of `priceWords`.
#
# A package here is its price, or none: its name and description are left out.
# A currency is a number standing for its code.

import Base
import ../../../../tools/bend/amount.bend as A

type PriceKind is Data:
  From{}
  PerPerson{}
  Fixed{}

type Price is Data:
  Price{minor: Nat, currency: Nat, kind: PriceKind}

# One currency's decimals in the table of ISO 4217.
type Entry is Data:
  Entry{currency: Nat, decimals: Nat}

# A package in the form: the kind of price chosen, or none, and what the
# amount's box holds.
type Draft is Data:
  Draft{kind: Maybe<&2, PriceKind>, amount: +List<A.Ch>}

# `priceDecimals`: the table's, or two for a code it does not have.
def decimals_of(table: +List<Entry>, +currency: Nat) -> Nat:
  match table:
    case Nil{}:
      2n
    case Entry{code, decimals} <> rest:
      Bool.pick(Nat, Nat.is_eq(code, currency), decimals, decimals_of(rest, currency))

# The form's one currency: the first the saved packages have, or the one of
# the vendor's region.
def currency_in(packages: +List<Maybe<&2, Price>>, region: Nat) -> Nat:
  match packages:
    case Nil{}:
      region
    case None{} <> rest:
      currency_in(rest, region)
    case Some{Price{minor, currency, kind}} <> rest:
      currency

# What the box holds when the form opens: the saved amount, or nothing for one
# saved in another currency than the form's.
def box(same: Bool, +decimals: Nat, +minor: Nat) -> +List<A.Ch>:
  match same:
    case True{}:
      A.shown(decimals, minor)
    case False{}:
      Nil{}

def draft(table: +List<Entry>, +currency: Nat, package: Maybe<&2, Price>) -> Draft:
  match package:
    case None{}:
      Draft{None{}, Nil{}}
    case Some{Price{minor, saved, kind}}:
      Draft{Some{kind}, box(Nat.is_eq(saved, currency), decimals_of(table, currency), minor)}

def open(+table: +List<Entry>, +currency: Nat, packages: +List<Maybe<&2, Price>>) -> +List<Draft>:
  match packages:
    case Nil{}:
      Nil{}
    case package <> rest:
      draft(table, currency, package) <> open(table, currency, rest)

def priced(amount: A.Read, currency: Nat, kind: PriceKind) -> Maybe<&2, Maybe<&2, Price>>:
  match amount:
    case A.Stored{minor}:
      Some{Some{Price{minor, currency, kind}}}
    case A.Missing{}:
      None{}
    case A.NotPlain{}:
      None{}
    case A.TooFine{}:
      None{}
    case A.TooHigh{}:
      None{}

def package_of(+limit: Nat, table: +List<Entry>, +currency: Nat, d: Draft) -> Maybe<&2, Maybe<&2, Price>>:
  match d:
    case Draft{None{}, amount}:
      Some{None{}}
    case Draft{Some{kind}, amount}:
      priced(A.read(limit, decimals_of(table, currency), amount), currency, kind)

def both(package: Maybe<&2, Maybe<&2, Price>>, rest: Maybe<&2, +List<Maybe<&2, Price>>>) -> Maybe<&2, +List<Maybe<&2, Price>>>:
  match package:
    case None{}:
      None{}
    case Some{one}:
      match rest:
        case None{}:
          None{}
        case Some{more}:
          Some{one <> more}

# What a save sends, or none when an amount cannot be read.
def save(+limit: Nat, +table: +List<Entry>, +currency: Nat, drafts: +List<Draft>) -> Maybe<&2, +List<Maybe<&2, Price>>>:
  match drafts:
    case Nil{}:
      Some{Nil{}}
    case d <> rest:
      both(package_of(limit, table, currency, d), save(limit, table, currency, rest))

# The form opened on the saved packages and saved with nothing changed.
def untouched(+limit: Nat, +table: +List<Entry>, region: Nat, +packages: +List<Maybe<&2, Price>>) -> Maybe<&2, +List<Maybe<&2, Price>>>:
  +currency = currency_in(packages, region)
  save(limit, table, currency, open(table, currency, packages))
