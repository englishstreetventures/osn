# What the laws about a listing's packages mean. What a typed amount is and is
# worth is tools/bend/amount_spec.bend. Change this file only with LAWS.bend: a
# law must not lean on a helper the model or the proofs may rewrite.

import Base
import ./package.bend as M

# Every price is in `currency`.
def all_in(+currency: Nat, packages: +List<Maybe<&2, M.Price>>) -> Bool:
  match packages:
    case Nil{}:
      True{}
    case None{} <> rest:
      all_in(currency, rest)
    case Some{M.Price{minor, saved, kind}} <> rest:
      Nat.is_eq(saved, currency) && all_in(currency, rest)

# No two prices are in different currencies.
def one_currency(packages: +List<Maybe<&2, M.Price>>) -> Bool:
  match packages:
    case Nil{}:
      True{}
    case None{} <> rest:
      one_currency(rest)
    case Some{M.Price{minor, saved, kind}} <> rest:
      all_in(saved, rest)

# Every price is at most `limit`.
def within(+limit: Nat, packages: +List<Maybe<&2, M.Price>>) -> Bool:
  match packages:
    case Nil{}:
      True{}
    case None{} <> rest:
      within(limit, rest)
    case Some{M.Price{minor, saved, kind}} <> rest:
      Nat.is_le(minor, limit) && within(limit, rest)
