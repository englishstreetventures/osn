# Proofs about the form: what it sends when it is opened and saved untouched.

import Base
import ../../../../tools/bend/kit.bend as K
import ../../../../tools/bend/amount.bend as A
import ../../../../tools/bend/amount_proof.bend as P
import ./package.bend as M
import ./SPEC.bend as Spec

def nat_eq(+a: Nat, +b: Nat, w: K.T(Nat.is_eq(a, b))) -> {a == b : Nat}:
  match a:
    case 0n:
      match b:
        case 0n:
          {==}
        case 1n+q:
          Empty.absurd({0n == 1n+q : Nat}, w)
    case 1n+p:
      match b:
        case 0n:
          Empty.absurd({1n+p == 0n : Nat}, w)
        case 1n+q:
          Equal.cong(Nat, Nat, x => 1n+x, p, q, nat_eq(p, q, w))

# A Maybe that is None is not Some
# --------------------------------

def none(-A: Data, m: Maybe<&2, A>) -> Data:
  match m:
    case None{}:
      Unit
    case Some{x}:
      Empty

def absent(-A: Data, +x: A, e: {None{} == Some{x} : Maybe<&2, A>}) -> Empty:
  %e : none(A, _)
  Unit{}

def value_or(-A: Data, m: Maybe<&2, A>, d: A) -> A:
  match m:
    case None{}:
      d
    case Some{x}:
      x

def same_some(-A: Data, +x: A, +y: A, e: {Some{x} == Some{y} : Maybe<&2, A>}) -> {x == y : A}:
  Equal.cong(Maybe<&2, A>, A, m => value_or(A, m, x), Some{x}, Some{y}, e)

# One package
# -----------

# What a package becomes once the form has opened on it and read it back.
def back(+limit: Nat, +table: +List<M.Entry>, +currency: Nat, +package: Maybe<&2, M.Price>) -> Maybe<&2, Maybe<&2, M.Price>>:
  M.package_of(limit, table, currency, M.draft(table, currency, package))

def capped_back(+low: Bool, +minor: Nat, +currency: Nat, +kind: M.PriceKind, +one: Maybe<&2, M.Price>,
  e: {M.priced(A.capped(low, minor), currency, kind) == Some{one} : Maybe<&2, Maybe<&2, M.Price>>})
  -> {one == Some{M.Price{minor, currency, kind}} : Maybe<&2, M.Price>}:
  match low:
    case True{}:
      Equal.sym(Maybe<&2, M.Price>, Some{M.Price{minor, currency, kind}}, one, same_some(Maybe<&2, M.Price>, Some{M.Price{minor, currency, kind}}, one, e))
    case False{}:
      Empty.absurd({one == Some{M.Price{minor, currency, kind}} : Maybe<&2, M.Price>}, absent(Maybe<&2, M.Price>, one, e))

# A price in the form's currency comes back as the limit alone judges it.
def shown_back(+limit: Nat, +decimals: Nat, +minor: Nat, +currency: Nat, +kind: M.PriceKind)
  -> {M.priced(A.read(limit, decimals, A.shown(decimals, minor)), currency, kind) == M.priced(A.limited(limit, minor), currency, kind) : Maybe<&2, Maybe<&2, M.Price>>}:
  Equal.cong(A.Read, Maybe<&2, Maybe<&2, M.Price>>, r => M.priced(r, currency, kind), A.read(limit, decimals, A.shown(decimals, minor)), A.limited(limit, minor), P.shown_read(limit, decimals, minor))

def same_back(+limit: Nat, +decimals: Nat, +minor: Nat, +saved: Nat, +currency: Nat, +kind: M.PriceKind, +one: Maybe<&2, M.Price>,
  same: {saved == currency : Nat},
  e: {M.priced(A.read(limit, decimals, A.shown(decimals, minor)), currency, kind) == Some{one} : Maybe<&2, Maybe<&2, M.Price>>})
  -> {one == Some{M.Price{minor, saved, kind}} : Maybe<&2, M.Price>}:
  %Equal.sym(Nat, saved, currency, same) : {one == Some{M.Price{minor, _, kind}} : Maybe<&2, M.Price>}
  capped_back(Nat.is_le(minor, limit), minor, currency, kind, one,
    Equal.trans(Maybe<&2, Maybe<&2, M.Price>>, M.priced(A.limited(limit, minor), currency, kind), M.priced(A.read(limit, decimals, A.shown(decimals, minor)), currency, kind), Some{one},
      Equal.sym(Maybe<&2, Maybe<&2, M.Price>>, M.priced(A.read(limit, decimals, A.shown(decimals, minor)), currency, kind), M.priced(A.limited(limit, minor), currency, kind), shown_back(limit, decimals, minor, currency, kind)),
      e))

def package_back(+limit: Nat, +table: +List<M.Entry>, +currency: Nat, +package: Maybe<&2, M.Price>, +one: Maybe<&2, M.Price>,
  e: {back(limit, table, currency, package) == Some{one} : Maybe<&2, Maybe<&2, M.Price>>}) -> {one == package : Maybe<&2, M.Price>}:
  match package:
    case None{}:
      Equal.sym(Maybe<&2, M.Price>, None{}, one, same_some(Maybe<&2, M.Price>, None{}, one, e))
    case Some{M.Price{+minor, +saved, +kind}}:
      K.bool_case(Nat.is_eq(saved, currency),
        b => {M.priced(A.read(limit, M.decimals_of(table, currency), M.box(b, M.decimals_of(table, currency), minor)), currency, kind) == Some{one} : Maybe<&2, Maybe<&2, M.Price>>}
          -> {one == Some{M.Price{minor, saved, kind}} : Maybe<&2, M.Price>},
        q => f => same_back(limit, M.decimals_of(table, currency), minor, saved, currency, kind, one, nat_eq(saved, currency, K.from_eq(Nat.is_eq(saved, currency), q)), f),
        q => f => Empty.absurd({one == Some{M.Price{minor, saved, kind}} : Maybe<&2, M.Price>}, absent(Maybe<&2, M.Price>, one, f)))(e)

# The whole form
# --------------

def Packages() -> Data:
  +List<Maybe<&2, M.Price>>

def joined(+package: Maybe<&2, Maybe<&2, M.Price>>, +rest: Maybe<&2, Packages>, +sent: Packages, +one: Maybe<&2, M.Price>, +more: Packages) -> Type:
  {package == Some{one} : Maybe<&2, Maybe<&2, M.Price>>} & ({rest == Some{more} : Maybe<&2, Packages>} & {sent == one <> more : Packages})

def both_parts(+package: Maybe<&2, Maybe<&2, M.Price>>, +rest: Maybe<&2, Packages>, +sent: Packages, e: {M.both(package, rest) == Some{sent} : Maybe<&2, Packages>})
  -> &one: Maybe<&2, M.Price> -> &more: Packages -> joined(package, rest, sent, one, more):
  match package:
    case None{}:
      Empty.absurd(&one: Maybe<&2, M.Price> -> &more: Packages -> joined(None{}, rest, sent, one, more), absent(Packages, sent, e))
    case Some{+one}:
      match rest:
        case None{}:
          Empty.absurd(&x: Maybe<&2, M.Price> -> &more: Packages -> joined(Some{one}, None{}, sent, x, more), absent(Packages, sent, e))
        case Some{+more}:
          (one, (more, ({==}, ({==}, Equal.sym(Packages, one <> more, sent, same_some(Packages, one <> more, sent, e))))))

def reopened(+limit: Nat, +table: +List<M.Entry>, +currency: Nat, +saved: Packages) -> Maybe<&2, Packages>:
  M.save(limit, table, currency, M.open(table, currency, saved))

def rejoin(+package: Maybe<&2, M.Price>, +rest: Packages, +sent: Packages, +one: Maybe<&2, M.Price>, +more: Packages,
  h: {one == package : Maybe<&2, M.Price>}, t: {more == rest : Packages}, s: {sent == one <> more : Packages}) -> {sent == package <> rest : Packages}:
  %h : {sent == _ <> rest : Packages}
  %t : {sent == one <> _ : Packages}
  s

def sent_from(+limit: Nat, +table: +List<M.Entry>, +currency: Nat, +package: Maybe<&2, M.Price>, +rest: Packages, +sent: Packages,
  parts: &one: Maybe<&2, M.Price> -> &more: Packages -> joined(back(limit, table, currency, package), reopened(limit, table, currency, rest), sent, one, more),
  others: @more: Packages -> {reopened(limit, table, currency, rest) == Some{more} : Maybe<&2, Packages>} -> {more == rest : Packages})
  -> {sent == package <> rest : Packages}:
  (+one, (+more, (h, (t, s)))) = parts
  rejoin(package, rest, sent, one, more, package_back(limit, table, currency, package, one, h), others(more, t), s)

# What a form in `currency` sends is what was saved.
def sent_is_saved(+limit: Nat, +table: +List<M.Entry>, +currency: Nat, +saved: Packages, +sent: Packages,
  e: {reopened(limit, table, currency, saved) == Some{sent} : Maybe<&2, Packages>}) -> {sent == saved : Packages}:
  match saved:
    case Nil{}:
      Equal.sym(Packages, Nil{}, sent, same_some(Packages, Nil{}, sent, e))
    case +package <> +rest:
      sent_from(limit, table, currency, package, rest, sent,
        both_parts(back(limit, table, currency, package), reopened(limit, table, currency, rest), sent, e),
        more => t => sent_is_saved(limit, table, currency, rest, more, t))

# In one currency, in range
# -------------------------

def priced_back(+limit: Nat, +decimals: Nat, +minor: Nat, +saved: Nat, +currency: Nat, +kind: M.PriceKind,
  w: K.T(Nat.is_eq(saved, currency)), v: K.T(Nat.is_le(minor, limit)))
  -> {M.priced(A.read(limit, decimals, M.box(Nat.is_eq(saved, currency), decimals, minor)), currency, kind) == Some{Some{M.Price{minor, saved, kind}}} : Maybe<&2, Maybe<&2, M.Price>>}:
  +y = w
  %P.to_true(Nat.is_eq(saved, currency), y)
    : {M.priced(A.read(limit, decimals, M.box(_, decimals, minor)), currency, kind) == Some{Some{M.Price{minor, saved, kind}}} : Maybe<&2, Maybe<&2, M.Price>>}
  %Equal.sym(Nat, saved, currency, nat_eq(saved, currency, y))
    : {M.priced(A.read(limit, decimals, A.shown(decimals, minor)), currency, kind) == Some{Some{M.Price{minor, _, kind}}} : Maybe<&2, Maybe<&2, M.Price>>}
  Equal.cong(A.Read, Maybe<&2, Maybe<&2, M.Price>>, r => M.priced(r, currency, kind), A.read(limit, decimals, A.shown(decimals, minor)), A.Stored{minor}, P.shown_reads_back(limit, decimals, minor, K.to_eq(Nat.is_le(minor, limit), v)))

# A form in the prices' own currency sends every price in range.
def all_saved(+limit: Nat, +table: +List<M.Entry>, +currency: Nat, +saved: Packages, +w: K.T(Spec.all_in(currency, saved)), +v: K.T(Spec.within(limit, saved)))
  -> {reopened(limit, table, currency, saved) == Some{saved} : Maybe<&2, Packages>}:
  match saved:
    case Nil{}:
      {==}
    case None{} <> +rest:
      Equal.cong(Maybe<&2, Packages>, Maybe<&2, Packages>, x => M.both(Some{None{}}, x), reopened(limit, table, currency, rest), Some{rest}, all_saved(limit, table, currency, rest, w, v))
    case Some{M.Price{+minor, +own, +kind}} <> +rest:
      %Equal.sym(Maybe<&2, Maybe<&2, M.Price>>, back(limit, table, currency, Some{M.Price{minor, own, kind}}), Some{Some{M.Price{minor, own, kind}}},
          priced_back(limit, M.decimals_of(table, currency), minor, own, currency, kind, K.and_l(Nat.is_eq(own, currency), Spec.all_in(currency, rest), w), K.and_l(Nat.is_le(minor, limit), Spec.within(limit, rest), v)))
        : {M.both(_, reopened(limit, table, currency, rest)) == Some{Some{M.Price{minor, own, kind}} <> rest} : Maybe<&2, Packages>}
      Equal.cong(Maybe<&2, Packages>, Maybe<&2, Packages>, x => M.both(Some{Some{M.Price{minor, own, kind}}}, x), reopened(limit, table, currency, rest), Some{rest},
        all_saved(limit, table, currency, rest, K.and_r(Nat.is_eq(own, currency), Spec.all_in(currency, rest), w), K.and_r(Nat.is_le(minor, limit), Spec.within(limit, rest), v)))

# The form's currency is every price's, when they share one.
def one_is_all(+saved: Packages, +region: Nat, w: K.T(Spec.one_currency(saved))) -> K.T(Spec.all_in(M.currency_in(saved, region), saved)):
  match saved:
    case Nil{}:
      Unit{}
    case None{} <> +rest:
      one_is_all(rest, region, w)
    case Some{M.Price{minor, +own, kind}} <> +rest:
      K.and_intro(Nat.is_eq(own, own), Spec.all_in(own, rest), K.eq_refl(own), w)

# In two currencies
# -----------------

def both_none(+package: Maybe<&2, Maybe<&2, M.Price>>) -> {M.both(package, None{}) == None{} : Maybe<&2, Packages>}:
  match package:
    case None{}:
      {==}
    case Some{one}:
      {==}

def false_true(-A: Type, e: {True{} == False{} : Bool}) -> A:
  Empty.absurd(A, K.from_eq(False{}, e))

# A form in another currency than one of the prices sends nothing.
def none_sent(+limit: Nat, +table: +List<M.Entry>, +currency: Nat, +saved: Packages, e: {Spec.all_in(currency, saved) == False{} : Bool})
  -> {reopened(limit, table, currency, saved) == None{} : Maybe<&2, Packages>}:
  match saved:
    case Nil{}:
      false_true({reopened(limit, table, currency, Nil{}) == None{} : Maybe<&2, Packages>}, e)
    case None{} <> +rest:
      Equal.cong(Maybe<&2, Packages>, Maybe<&2, Packages>, x => M.both(Some{None{}}, x), reopened(limit, table, currency, rest), None{}, none_sent(limit, table, currency, rest, e))
    case Some{M.Price{+minor, +own, +kind}} <> +rest:
      K.bool_case(Nat.is_eq(own, currency),
        b => {(b && Spec.all_in(currency, rest)) == False{} : Bool}
          -> {M.both(M.priced(A.read(limit, M.decimals_of(table, currency), M.box(b, M.decimals_of(table, currency), minor)), currency, kind), reopened(limit, table, currency, rest)) == None{} : Maybe<&2, Packages>},
        q => f => Equal.trans(Maybe<&2, Packages>,
          M.both(M.priced(A.read(limit, M.decimals_of(table, currency), A.shown(M.decimals_of(table, currency), minor)), currency, kind), reopened(limit, table, currency, rest)),
          M.both(M.priced(A.read(limit, M.decimals_of(table, currency), A.shown(M.decimals_of(table, currency), minor)), currency, kind), None{}), None{},
          Equal.cong(Maybe<&2, Packages>, Maybe<&2, Packages>, x => M.both(M.priced(A.read(limit, M.decimals_of(table, currency), A.shown(M.decimals_of(table, currency), minor)), currency, kind), x),
            reopened(limit, table, currency, rest), None{}, none_sent(limit, table, currency, rest, f)),
          both_none(M.priced(A.read(limit, M.decimals_of(table, currency), A.shown(M.decimals_of(table, currency), minor)), currency, kind))),
        q => f => {==})(e)

def two_is_not_all(+saved: Packages, +region: Nat, e: {Spec.one_currency(saved) == False{} : Bool}) -> {Spec.all_in(M.currency_in(saved, region), saved) == False{} : Bool}:
  match saved:
    case Nil{}:
      e
    case None{} <> +rest:
      two_is_not_all(rest, region, e)
    case Some{M.Price{minor, +own, kind}} <> +rest:
      %P.to_true(Nat.is_eq(own, own), K.eq_refl(own)) : {(_ && Spec.all_in(own, rest)) == False{} : Bool}
      e

# In the form's own currency
# --------------------------

def untouched_sent(+limit: Nat, +table: +List<M.Entry>, +region: Nat, +saved: Packages, +sent: Packages,
  e: {M.untouched(limit, table, region, saved) == Some{sent} : Maybe<&2, Packages>}) -> {sent == saved : Packages}:
  sent_is_saved(limit, table, M.currency_in(saved, region), saved, sent, e)

def untouched_saves(+limit: Nat, +table: +List<M.Entry>, +region: Nat, +saved: Packages,
  one: {Spec.one_currency(saved) == True{} : Bool}, low: {Spec.within(limit, saved) == True{} : Bool})
  -> {M.untouched(limit, table, region, saved) == Some{saved} : Maybe<&2, Packages>}:
  all_saved(limit, table, M.currency_in(saved, region), saved, one_is_all(saved, region, P.holds(Spec.one_currency(saved), one)), P.holds(Spec.within(limit, saved), low))

def untouched_refused(+limit: Nat, +table: +List<M.Entry>, +region: Nat, +saved: Packages, two: {Spec.one_currency(saved) == False{} : Bool})
  -> {M.untouched(limit, table, region, saved) == None{} : Maybe<&2, Packages>}:
  none_sent(limit, table, M.currency_in(saved, region), saved, two_is_not_all(saved, region, two))
