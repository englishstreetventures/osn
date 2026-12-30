# Whether a save of the listing's form sends its packages, and what the form
# knows of the stored ones after it: `handleSave` in
# cire/vendor/src/components/ListingEditor.tsx, and `changed`, `take`, `forget`
# and `startAnew` of `createPackageDrafts` in ListingPackages.tsx beside it. How
# a price is typed and read is package.bend.

import Base
import ./package.bend as M

def Packages() -> Data:
  +List<Maybe<&2, M.Price>>

def same_kind(a: M.PriceKind, b: M.PriceKind) -> Bool:
  match a b:
    case M.From{} M.From{}:
      True{}
    case M.PerPerson{} M.PerPerson{}:
      True{}
    case M.Fixed{} M.Fixed{}:
      True{}
    case _ _:
      False{}

def same_price(a: Maybe<&2, M.Price>, b: Maybe<&2, M.Price>) -> Bool:
  match a b:
    case None{} None{}:
      True{}
    case Some{M.Price{m, c, k}} Some{M.Price{n, d, l}}:
      Nat.is_eq(m, n) && (Nat.is_eq(c, d) && same_kind(k, l))
    case _ _:
      False{}

# `samePackages`: as many, in the same order.
def same(a: Packages, b: Packages) -> Bool:
  match a b:
    case Nil{} Nil{}:
      True{}
    case one <> rest other <> more:
      same_price(one, other) && same(rest, more)
    case _ _:
      False{}

# A save sends the packages when they are not the ones the form knows to be
# stored, and always when it knows of none.
def sends(shown: Packages, known: Maybe<&2, Packages>) -> Bool:
  match known:
    case None{}:
      True{}
    case Some{stored}:
      Bool.not(same(shown, stored))

# What the listing holds once a save is stored. One left out is left alone.
def kept(+shown: Packages, known: Maybe<&2, Packages>, +stored: Packages) -> Packages:
  Bool.pick(Packages, sends(shown, known), shown, stored)

# The form on screen, what it knows to be stored, and what is stored.
type Form is Data:
  Form{shown: Packages, known: Maybe<&2, Packages>, stored: Packages}

# What the vendor does, and what becomes of a save: answered; no answer but
# stored; no answer and not stored; or the listing found gone, so that the next
# save makes one that holds nothing yet.
type Step is Data:
  Edit{to: Packages}
  Answered{}
  LostStored{}
  LostUnstored{}
  Gone{}

def answered(+now: Packages) -> Form:
  Form{now, Some{now}, now}

def step(s: Step, form: Form) -> Form:
  match s form:
    case Edit{to} Form{shown, known, stored}:
      Form{to, known, stored}
    case Answered{} Form{shown, known, stored}:
      answered(kept(shown, known, stored))
    case LostStored{} Form{+shown, known, stored}:
      Form{shown, None{}, kept(shown, known, stored)}
    case LostUnstored{} Form{shown, known, stored}:
      Form{shown, None{}, stored}
    case Gone{} Form{shown, known, stored}:
      Form{shown, Some{Nil{}}, Nil{}}

def walk(steps: +List<Step>, form: Form) -> Form:
  match steps:
    case Nil{}:
      form
    case s <> rest:
      walk(rest, step(s, form))
