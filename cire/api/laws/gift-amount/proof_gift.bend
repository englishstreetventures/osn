# The theorems about a gift, from the lemmas about its text and its figure.

import Base
import ../../../../tools/bend/kit.bend as K
import ../../../../tools/bend/amount.bend as A
import ../../../../tools/bend/amount_spec.bend as Typed
import ../../../../tools/bend/amount_proof.bend as P
import ./gift.bend as M
import ./SPEC.bend as Spec
import ./proof_rounding.bend as PR
import ./proof_stripe.bend as PS
import ./proof_read.bend as PT

# What is typed
# -------------

# A plain amount is judged by the limits alone, on what its digits make.
def read_held(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +p: Typed.Typed, h: {Typed.has_digit(p) == True{} : Bool})
  -> {M.read(least, most, iso, stripe, Typed.text(p))
      == Spec.limits(least, most, Typed.tens(Nat.sub(iso, stripe), M.units(Nat.is_le(Typed.decimals_typed(p), Nat.min(iso, stripe)), Nat.min(iso, stripe), P.fraction_of(p), P.whole_of(p)))) : M.Read}:
  +dec = Nat.min(iso, stripe)
  +up = Nat.sub(iso, stripe)
  +f = P.fraction_of(p)
  +w = P.whole_of(p)
  %Equal.sym(M.Parts, M.split(Typed.text(p)), M.Plain{f, w}, PT.split_typed(p, h))
    : {M.judged(_, least, most, up, dec) == Spec.limits(least, most, Typed.tens(up, M.units(Nat.is_le(Typed.decimals_typed(p), dec), dec, f, w))) : M.Read}
  %P.decimals_count(p)
    : {M.held(least, most, M.raised(up, M.units(Nat.is_le(_, dec), dec, f, w))) == Spec.limits(least, most, Typed.tens(up, M.units(Nat.is_le(Typed.decimals_typed(p), dec), dec, f, w))) : M.Read}
  +n = M.units(Nat.is_le(Typed.decimals_typed(p), dec), dec, f, w)
  %PS.raised_tens(up, n) : {M.held(least, most, M.raised(up, n)) == Spec.limits(least, most, _) : M.Read}
  PT.held_limits(least, most, M.raised(up, n))

def exactly(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +p: Typed.Typed, h: {Typed.has_digit(p) == True{} : Bool},
  +fine: {Nat.is_le(Typed.decimals_typed(p), Nat.min(iso, stripe)) == True{} : Bool})
  -> {M.read(least, most, iso, stripe, Typed.text(p)) == Spec.limits(least, most, Typed.worth(iso, p)) : M.Read}:
  +dec = Nat.min(iso, stripe)
  +up = Nat.sub(iso, stripe)
  +low = P.holds(Nat.is_le(Typed.decimals_typed(p), dec), fine)
  Equal.trans(M.Read, M.read(least, most, iso, stripe, Typed.text(p)),
    Spec.limits(least, most, Typed.tens(up, M.units(Nat.is_le(Typed.decimals_typed(p), dec), dec, P.fraction_of(p), P.whole_of(p)))),
    Spec.limits(least, most, Typed.worth(iso, p)),
    read_held(least, most, iso, stripe, p, h),
    Equal.trans(M.Read, Spec.limits(least, most, Typed.tens(up, M.units(Nat.is_le(Typed.decimals_typed(p), dec), dec, P.fraction_of(p), P.whole_of(p)))),
      Spec.limits(least, most, Typed.tens(up, Typed.worth(dec, p))),
      Spec.limits(least, most, Typed.worth(iso, p)),
      Equal.cong(Nat, M.Read, x => Spec.limits(least, most, Typed.tens(up, x)), M.units(Nat.is_le(Typed.decimals_typed(p), dec), dec, P.fraction_of(p), P.whole_of(p)), Typed.worth(dec, p),
        Equal.trans(Nat, M.units(Nat.is_le(Typed.decimals_typed(p), dec), dec, P.fraction_of(p), P.whole_of(p)), M.units(True{}, dec, P.fraction_of(p), P.whole_of(p)), Typed.worth(dec, p),
          Equal.cong(Bool, Nat, x => M.units(x, dec, P.fraction_of(p), P.whole_of(p)), Nat.is_le(Typed.decimals_typed(p), dec), True{}, fine),
          P.value_worth(dec, p, low))),
      Equal.cong(Nat, M.Read, x => Spec.limits(least, most, x), Typed.tens(up, Typed.worth(dec, p)), Typed.worth(iso, p), PT.worth_row(iso, stripe, p, low))))

# More decimals than can be charged
# ---------------------------------

def over_not_le(+j: Nat, +d: Nat) -> {Nat.is_le(1n+Nat.add(j, d), d) == False{} : Bool}:
  match d:
    case 0n:
      {==}
    case 1n+c:
      %Equal.sym(Nat, Nat.add(j, 1n+c), 1n+Nat.add(j, c), P.add_succ(j, c)) : {Nat.is_le(_, c) == False{} : Bool}
      over_not_le(j, c)

def sub_over(+a: Nat, +d: Nat) -> {Nat.sub(Nat.add(a, d), d) == a : Nat}:
  match d:
    case 0n:
      Equal.trans(Nat, Nat.sub(Nat.add(a, 0n), 0n), Nat.add(a, 0n), a, P.sub_zero(Nat.add(a, 0n)), P.add_zero(a))
    case 1n+c:
      %Equal.sym(Nat, Nat.add(a, 1n+c), 1n+Nat.add(a, c), P.add_succ(a, c)) : {Nat.sub(_, 1n+c) == a : Nat}
      sub_over(a, c)

def small_join(+ds: +List<Nat>, +es: +List<Nat>, +v: K.T(Spec.small(ds)), w: K.T(Spec.small(es))) -> K.T(Spec.small(A.join(ds, es))):
  match ds:
    case Nil{}:
      w
    case +d <> +rest:
      K.and_intro(Nat.is_lt(d, 10n), Spec.small(A.join(rest, es)), K.and_l(Nat.is_lt(d, 10n), Spec.small(rest), v),
        small_join(rest, es, K.and_r(Nat.is_lt(d, 10n), Spec.small(rest), v), w))

def small_typed(+p: Typed.Typed, +w: K.T(Spec.small_digits(p))) -> K.T(Spec.small(A.join(P.fraction_of(p), P.whole_of(p)))):
  match p:
    case Typed.Whole{before, whole, after}:
      w
    case Typed.Pointed{before, +whole, +fraction, after}:
      small_join(fraction, whole, K.and_l(Spec.small(fraction), Spec.small(whole), w), K.and_r(Spec.small(fraction), Spec.small(whole), w))

def count_join(+ds: +List<Nat>, +es: +List<Nat>) -> {A.count(A.join(ds, es)) == Nat.add(A.count(ds), A.count(es)) : Nat}:
  match ds:
    case Nil{}:
      {==}
    case d <> +rest:
      Equal.cong(Nat, Nat, x => 1n+x, A.count(A.join(rest, es)), Nat.add(A.count(rest), A.count(es)), count_join(rest, es))

# A run longer than `j` is so with more after it.
def longer(+ds: +List<Nat>, +es: +List<Nat>, +j: Nat, +d: Nat, e: {A.count(ds) == 1n+Nat.add(j, d) : Nat}) -> K.T(Nat.is_lt(j, A.count(A.join(ds, es)))):
  %Equal.sym(Nat, A.count(A.join(ds, es)), Nat.add(A.count(ds), A.count(es)), count_join(ds, es)) : K.T(Nat.is_lt(j, _))
  %Equal.sym(Nat, A.count(ds), 1n+Nat.add(j, d), e) : K.T(Nat.is_lt(j, Nat.add(_, A.count(es))))
  %Equal.sym(Nat, Nat.add(Nat.add(j, d), A.count(es)), Nat.add(j, Nat.add(d, A.count(es))), P.add_assoc(j, d, A.count(es))) : K.T(Nat.is_lt(j, 1n+_))
  P.lt_add(j, Nat.add(d, A.count(es)))

def units_finer(+p: Typed.Typed, +j: Nat, +dec: Nat, +e: {Typed.decimals_typed(p) == Nat.add(1n+j, dec) : Nat})
  -> {M.units(Nat.is_le(Typed.decimals_typed(p), dec), dec, P.fraction_of(p), P.whole_of(p)) == M.rounded(1n+j, A.join(P.fraction_of(p), P.whole_of(p)), 0n) : Nat}:
  +ds = A.join(P.fraction_of(p), P.whole_of(p))
  %Equal.sym(Nat, Typed.decimals_typed(p), Nat.add(1n+j, dec), e) : {M.units(Nat.is_le(_, dec), dec, P.fraction_of(p), P.whole_of(p)) == M.rounded(1n+j, ds, 0n) : Nat}
  %Equal.sym(Bool, Nat.is_le(1n+Nat.add(j, dec), dec), False{}, over_not_le(j, dec)) : {M.units(_, dec, P.fraction_of(p), P.whole_of(p)) == M.rounded(1n+j, ds, 0n) : Nat}
  %P.decimals_count(p) : {M.rounded(Nat.sub(_, dec), ds, 0n) == M.rounded(1n+j, ds, 0n) : Nat}
  %Equal.sym(Nat, Typed.decimals_typed(p), Nat.add(1n+j, dec), e) : {M.rounded(Nat.sub(_, dec), ds, 0n) == M.rounded(1n+j, ds, 0n) : Nat}
  Equal.cong(Nat, Nat, x => M.rounded(x, ds, 0n), Nat.sub(Nat.add(1n+j, dec), dec), 1n+j, sub_over(1n+j, dec))

def nearest(+p: Typed.Typed, +j: Nat, +units: Nat, +rest: Nat) -> Type:
  {Nat.add(Spec.unpointed(p), Typed.tens(j, 5n)) == Nat.add(rest, Typed.tens(1n+j, units)) : Nat}
    & {Nat.is_lt(rest, Typed.tens(1n+j, 1n)) == True{} : Bool}

def as_nearest(+p: Typed.Typed, +j: Nat, +ds: +List<Nat>, same: {Spec.unpointed(p) == A.value(ds) : Nat},
  cut: {Nat.add(A.value(ds), Typed.tens(j, 5n)) == Nat.add(PR.left(j, ds), Typed.tens(1n+j, M.rounded(1n+j, ds, 0n))) : Nat}
    & K.T(Nat.is_lt(PR.left(j, ds), Typed.tens(1n+j, 1n))))
  -> nearest(p, j, M.rounded(1n+j, ds, 0n), PR.left(j, ds)):
  (e, l) = cut
  (Equal.trans(Nat, Nat.add(Spec.unpointed(p), Typed.tens(j, 5n)), Nat.add(A.value(ds), Typed.tens(j, 5n)), Nat.add(PR.left(j, ds), Typed.tens(1n+j, M.rounded(1n+j, ds, 0n))),
      Equal.cong(Nat, Nat, x => Nat.add(x, Typed.tens(j, 5n)), Spec.unpointed(p), A.value(ds), same), e),
    K.to_eq(Nat.is_lt(PR.left(j, ds), Typed.tens(1n+j, 1n)), l))

def finer(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +p: Typed.Typed, +j: Nat, h: {Typed.has_digit(p) == True{} : Bool},
  small: {Spec.small_digits(p) == True{} : Bool}, +e: {Typed.decimals_typed(p) == Nat.add(1n+j, Nat.min(iso, stripe)) : Nat})
  -> &units: Nat -> &rest: Nat ->
    ({M.read(least, most, iso, stripe, Typed.text(p)) == Spec.limits(least, most, Typed.tens(Nat.sub(iso, stripe), units)) : M.Read}
      & nearest(p, j, units, rest)):
  +dec = Nat.min(iso, stripe)
  +ds = A.join(P.fraction_of(p), P.whole_of(p))
  (M.rounded(1n+j, ds, 0n), (PR.left(j, ds),
    (Equal.trans(M.Read, M.read(least, most, iso, stripe, Typed.text(p)),
        Spec.limits(least, most, Typed.tens(Nat.sub(iso, stripe), M.units(Nat.is_le(Typed.decimals_typed(p), dec), dec, P.fraction_of(p), P.whole_of(p)))),
        Spec.limits(least, most, Typed.tens(Nat.sub(iso, stripe), M.rounded(1n+j, ds, 0n))),
        read_held(least, most, iso, stripe, p, h),
        Equal.cong(Nat, M.Read, x => Spec.limits(least, most, Typed.tens(Nat.sub(iso, stripe), x)), M.units(Nat.is_le(Typed.decimals_typed(p), dec), dec, P.fraction_of(p), P.whole_of(p)), M.rounded(1n+j, ds, 0n), units_finer(p, j, dec, e))),
      as_nearest(p, j, ds, PT.unpointed_value(p),
        PR.cut_sum(j, ds, 0n, small_typed(p, P.holds(Spec.small_digits(p), small)),
          longer(P.fraction_of(p), P.whole_of(p), j, dec, Equal.trans(Nat, A.count(P.fraction_of(p)), Typed.decimals_typed(p), 1n+Nat.add(j, dec), Equal.sym(Nat, Typed.decimals_typed(p), A.count(P.fraction_of(p)), P.decimals_count(p)), e)))))))

# A gift that is opened
# ---------------------

def nothing(r: Maybe<&2, M.Gift>) -> Data:
  match r:
    case None{}:
      Empty
    case Some{g}:
      Unit

def not_nothing(+g: M.Gift, e: {None{} == Some{g} : Maybe<&2, M.Gift>}) -> Empty:
  %Equal.sym(Maybe<&2, M.Gift>, None{}, Some{g}, e) : nothing(_)
  Unit{}

def row_in(r: Maybe<&2, M.Gift>) -> Nat:
  match r:
    case None{}:
      0n
    case Some{g}:
      match g:
        case M.Gift{row, shown, figure}:
          row

def shown_in(r: Maybe<&2, M.Gift>) -> +List<A.Ch>:
  match r:
    case None{}:
      Nil{}
    case Some{g}:
      match g:
        case M.Gift{row, shown, figure}:
          shown

def figure_in(r: Maybe<&2, M.Gift>) -> Nat:
  match r:
    case None{}:
      0n
    case Some{g}:
      match g:
        case M.Gift{row, shown, figure}:
          figure

# What an opened gift is made of.
def made(r: M.Read, +iso: Nat, +stripe: Nat, +row: Nat, +shown: +List<A.Ch>, +figure: Nat) -> Type:
  {r == M.Taken{row} : M.Read} & ({A.printed(iso, row) == shown : +List<A.Ch>} & {M.to_stripe(iso, stripe, row) == figure : Nat})

def taken_made(+n: Nat, +iso: Nat, +stripe: Nat, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  +e: {Some{M.Gift{n, A.printed(iso, n), M.to_stripe(iso, stripe, n)}} == Some{M.Gift{row, shown, figure}} : Maybe<&2, M.Gift>})
  -> made(M.Taken{n}, iso, stripe, row, shown, figure):
  +from = {Some{M.Gift{n, A.printed(iso, n), M.to_stripe(iso, stripe, n)}} : Maybe<&2, M.Gift>}
  +to = {Some{M.Gift{row, shown, figure}} : Maybe<&2, M.Gift>}
  %Equal.cong(Maybe<&2, M.Gift>, Nat, row_in, from, to, e) : made(M.Taken{n}, iso, stripe, _, shown, figure)
  ({==}, (Equal.cong(Maybe<&2, M.Gift>, +List<A.Ch>, shown_in, from, to, e), Equal.cong(Maybe<&2, M.Gift>, Nat, figure_in, from, to, e)))

def opened_made(+r: M.Read, +iso: Nat, +stripe: Nat, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  +e: {M.opened(r, iso, stripe) == Some{M.Gift{row, shown, figure}} : Maybe<&2, M.Gift>}) -> made(r, iso, stripe, row, shown, figure):
  match r:
    case M.Taken{+n}:
      taken_made(n, iso, stripe, row, shown, figure, e)
    case M.Missing{}:
      Empty.absurd(made(M.Missing{}, iso, stripe, row, shown, figure), not_nothing(M.Gift{row, shown, figure}, e))
    case M.NotPlain{}:
      Empty.absurd(made(M.NotPlain{}, iso, stripe, row, shown, figure), not_nothing(M.Gift{row, shown, figure}, e))
    case M.TooLow{}:
      Empty.absurd(made(M.TooLow{}, iso, stripe, row, shown, figure), not_nothing(M.Gift{row, shown, figure}, e))
    case M.TooHigh{}:
      Empty.absurd(made(M.TooHigh{}, iso, stripe, row, shown, figure), not_nothing(M.Gift{row, shown, figure}, e))

# What a text that was taken had to be
# ------------------------------------

def is_taken(r: M.Read) -> Data:
  match r:
    case M.Taken{minor}:
      Unit
    case M.Missing{}:
      Empty
    case M.NotPlain{}:
      Empty
    case M.TooLow{}:
      Empty
    case M.TooHigh{}:
      Empty

def minor_in(r: M.Read) -> Nat:
  match r:
    case M.Taken{minor}:
      minor
    case M.Missing{}:
      0n
    case M.NotPlain{}:
      0n
    case M.TooLow{}:
      0n
    case M.TooHigh{}:
      0n

def taken_is(+r: M.Read, +row: Nat, e: {r == M.Taken{row} : M.Read}) -> is_taken(r):
  %Equal.sym(M.Read, r, M.Taken{row}, e) : is_taken(_)
  Unit{}

# The row is a whole number of what can be charged, and within the limits.
def charged(+least: Nat, +most: Nat, +up: Nat, +row: Nat) -> Type:
  &u: Nat -> ({row == Typed.tens(up, u) : Nat} & K.T(Nat.is_le(least, row) && Nat.is_le(row, most)))

def under_taken(+within: Bool, +n: Nat, +row: Nat, e: {M.under(within, n) == M.Taken{row} : M.Read}) -> K.T(within) & {n == row : Nat}:
  match within:
    case True{}:
      (Unit{}, Equal.cong(M.Read, Nat, minor_in, M.Taken{n}, M.Taken{row}, e))
    case False{}:
      Empty.absurd(Empty & {n == row : Nat}, taken_is(M.TooHigh{}, row, e))

def over_taken(+enough: Bool, +most: Nat, +n: Nat, +row: Nat, e: {M.over(enough, most, n) == M.Taken{row} : M.Read})
  -> K.T(enough) & (K.T(Nat.is_le(n, most)) & {n == row : Nat}):
  match enough:
    case True{}:
      (Unit{}, under_taken(Nat.is_le(n, most), n, row, e))
    case False{}:
      Empty.absurd(Empty & (K.T(Nat.is_le(n, most)) & {n == row : Nat}), taken_is(M.TooLow{}, row, e))

def as_charged(+least: Nat, +most: Nat, +up: Nat, +u: Nat, +row: Nat, a: K.T(Nat.is_le(least, M.raised(up, u))), b: K.T(Nat.is_le(M.raised(up, u), most)),
  e: {M.raised(up, u) == row : Nat}) -> charged(least, most, up, row):
  %e : charged(least, most, up, _)
  (u, (PS.raised_tens(up, u), K.and_intro(Nat.is_le(least, M.raised(up, u)), Nat.is_le(M.raised(up, u), most), a, b)))

def held_charged(+least: Nat, +most: Nat, +up: Nat, +u: Nat, +row: Nat,
  parts: K.T(Nat.is_le(least, M.raised(up, u))) & (K.T(Nat.is_le(M.raised(up, u), most)) & {M.raised(up, u) == row : Nat}))
  -> charged(least, most, up, row):
  (a, more) = parts
  (b, e) = more
  as_charged(least, most, up, u, row, a, b, e)

def judged_charged(+parts: M.Parts, +least: Nat, +most: Nat, +up: Nat, +dec: Nat, +row: Nat,
  e: {M.judged(parts, least, most, up, dec) == M.Taken{row} : M.Read}) -> charged(least, most, up, row):
  match parts:
    case M.Plain{+fraction, +whole}:
      +u = M.units(Nat.is_le(A.count(fraction), dec), dec, fraction, whole)
      held_charged(least, most, up, u, row, over_taken(Nat.is_le(least, M.raised(up, u)), most, M.raised(up, u), row, e))
    case M.Empty{}:
      Empty.absurd(charged(least, most, up, row), taken_is(M.Missing{}, row, e))
    case M.Odd{}:
      Empty.absurd(charged(least, most, up, row), taken_is(M.NotPlain{}, row, e))

def judged_plain(+parts: M.Parts, +least: Nat, +most: Nat, +up: Nat, +dec: Nat, +row: Nat,
  e: {M.judged(parts, least, most, up, dec) == M.Taken{row} : M.Read}) -> PT.only_plain(parts):
  match parts:
    case M.Plain{fraction, whole}:
      Unit{}
    case M.Empty{}:
      taken_is(M.Missing{}, row, e)
    case M.Odd{}:
      taken_is(M.NotPlain{}, row, e)

# The theorems about an opened gift
# ---------------------------------

def sent_plain(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +gift: M.Gift,
  +e: {M.give(least, most, iso, stripe, t) == Some{gift} : Maybe<&2, M.Gift>}) -> &p: Typed.Typed -> P.is_typed(t, p):
  match gift:
    case M.Gift{+row, +shown, +figure}:
      PT.split_is_typed(t, judged_plain(M.split(t), least, most, Nat.sub(iso, stripe), Nat.min(iso, stripe), row,
        Pair.fst({M.read(least, most, iso, stripe, t) == M.Taken{row} : M.Read}, {A.printed(iso, row) == shown : +List<A.Ch>} & {M.to_stripe(iso, stripe, row) == figure : Nat},
          opened_made(M.read(least, most, iso, stripe, t), iso, stripe, row, shown, figure, e))))

def read_charged(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat,
  e: {M.read(least, most, iso, stripe, t) == M.Taken{row} : M.Read}) -> charged(least, most, Nat.sub(iso, stripe), row):
  judged_charged(M.split(t), least, most, Nat.sub(iso, stripe), Nat.min(iso, stripe), row, e)

# All that holds of an opened gift, from what it is made of.
def whole_gift(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat, +shown: +List<A.Ch>, +figure: Nat) -> Type:
  K.T(Nat.is_le(least, row) && Nat.is_le(row, most))
    & ({A.read(most, iso, shown) == A.Stored{row} : A.Read}
    & ({Typed.tens(iso, figure) == Typed.tens(stripe, row) : Nat}
    & {M.from_stripe(iso, stripe, figure) == Some{row} : Maybe<&2, Nat>}))

def row_figure(+iso: Nat, +stripe: Nat, +row: Nat, +u: Nat, +e: {row == Typed.tens(Nat.sub(iso, stripe), u) : Nat})
  -> {Typed.tens(iso, M.to_stripe(iso, stripe, row)) == Typed.tens(stripe, row) : Nat}
    & {M.from_stripe(iso, stripe, M.to_stripe(iso, stripe, row)) == Some{row} : Maybe<&2, Nat>}:
  +k = Nat.sub(iso, stripe)
  +j = Nat.sub(stripe, iso)
  %Equal.sym(Nat, row, Typed.tens(k, u), e)
    : {Typed.tens(iso, M.to_stripe(iso, stripe, _)) == Typed.tens(stripe, _) : Nat} & {M.from_stripe(iso, stripe, M.to_stripe(iso, stripe, _)) == Some{_} : Maybe<&2, Nat>}
  %Equal.sym(Nat, M.to_stripe(iso, stripe, Typed.tens(k, u)), Typed.tens(j, u), PS.sent(iso, stripe, u))
    : {Typed.tens(iso, _) == Typed.tens(stripe, Typed.tens(k, u)) : Nat} & {M.from_stripe(iso, stripe, _) == Some{Typed.tens(k, u)} : Maybe<&2, Nat>}
  (PS.same_money(iso, stripe, u), PS.turned_back(iso, stripe, u))

def charged_whole(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  s: {A.printed(iso, row) == shown : +List<A.Ch>}, f: {M.to_stripe(iso, stripe, row) == figure : Nat},
  c: charged(least, most, Nat.sub(iso, stripe), row)) -> whole_gift(least, most, iso, stripe, t, row, shown, figure):
  (+u, rest) = c
  (+e, +w) = rest
  +k = Nat.sub(iso, stripe)
  +j = Nat.sub(stripe, iso)
  %s : whole_gift(least, most, iso, stripe, t, row, _, figure)
  %f : whole_gift(least, most, iso, stripe, t, row, A.printed(iso, row), _)
  (w, (P.printed_reads_back(most, iso, row, K.to_eq(Nat.is_le(row, most), K.and_r(Nat.is_le(least, row), Nat.is_le(row, most), w))),
    row_figure(iso, stripe, row, u, e)))

def made_whole(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  m: made(M.read(least, most, iso, stripe, t), iso, stripe, row, shown, figure)) -> whole_gift(least, most, iso, stripe, t, row, shown, figure):
  (r, rest) = m
  (s, f) = rest
  charged_whole(least, most, iso, stripe, t, row, shown, figure, s, f, read_charged(least, most, iso, stripe, t, row, r))

# Theorem: what holds of every gift that is opened.
def opened_whole(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  +e: {M.give(least, most, iso, stripe, t) == Some{M.Gift{row, shown, figure}} : Maybe<&2, M.Gift>})
  -> whole_gift(least, most, iso, stripe, t, row, shown, figure):
  made_whole(least, most, iso, stripe, t, row, shown, figure, opened_made(M.read(least, most, iso, stripe, t), iso, stripe, row, shown, figure, e))

def gift_within(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  w: whole_gift(least, most, iso, stripe, t, row, shown, figure)) -> {(Nat.is_le(least, row) && Nat.is_le(row, most)) == True{} : Bool}:
  (a, rest) = w
  K.to_eq(Nat.is_le(least, row) && Nat.is_le(row, most), a)

def gift_shown(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  w: whole_gift(least, most, iso, stripe, t, row, shown, figure)) -> {A.read(most, iso, shown) == A.Stored{row} : A.Read}:
  (a, rest) = w
  (b, more) = rest
  b

def gift_charged(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  w: whole_gift(least, most, iso, stripe, t, row, shown, figure)) -> {Typed.tens(iso, figure) == Typed.tens(stripe, row) : Nat}:
  (a, rest) = w
  (b, more) = rest
  (c, d) = more
  c

def gift_paid(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  w: whole_gift(least, most, iso, stripe, t, row, shown, figure)) -> {M.from_stripe(iso, stripe, figure) == Some{row} : Maybe<&2, Nat>}:
  (a, rest) = w
  (b, more) = rest
  (c, d) = more
  d

# The laws themselves, each from all that holds of the gift
# ---------------------------------------------------------

def every_within(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  +e: {M.give(least, most, iso, stripe, t) == Some{M.Gift{row, shown, figure}} : Maybe<&2, M.Gift>})
  -> {(Nat.is_le(least, row) && Nat.is_le(row, most)) == True{} : Bool}:
  gift_within(least, most, iso, stripe, t, row, shown, figure, opened_whole(least, most, iso, stripe, t, row, shown, figure, e))

def every_shown(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  +e: {M.give(least, most, iso, stripe, t) == Some{M.Gift{row, shown, figure}} : Maybe<&2, M.Gift>})
  -> {A.read(most, iso, shown) == A.Stored{row} : A.Read}:
  gift_shown(least, most, iso, stripe, t, row, shown, figure, opened_whole(least, most, iso, stripe, t, row, shown, figure, e))

def every_charged(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  +e: {M.give(least, most, iso, stripe, t) == Some{M.Gift{row, shown, figure}} : Maybe<&2, M.Gift>})
  -> {Typed.tens(iso, figure) == Typed.tens(stripe, row) : Nat}:
  gift_charged(least, most, iso, stripe, t, row, shown, figure, opened_whole(least, most, iso, stripe, t, row, shown, figure, e))

def every_paid(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, +t: +List<A.Ch>, +row: Nat, +shown: +List<A.Ch>, +figure: Nat,
  +e: {M.give(least, most, iso, stripe, t) == Some{M.Gift{row, shown, figure}} : Maybe<&2, M.Gift>})
  -> {M.from_stripe(iso, stripe, figure) == Some{row} : Maybe<&2, Nat>}:
  gift_paid(least, most, iso, stripe, t, row, shown, figure, opened_whole(least, most, iso, stripe, t, row, shown, figure, e))
