# Proofs about which saves send the packages.

import Base
import ../../../../tools/bend/kit.bend as K
import ./package.bend as M
import ./saving.bend as S
import ./proof_package.bend as PP

def kind_eq(+a: M.PriceKind, +b: M.PriceKind, w: K.T(S.same_kind(a, b))) -> {a == b : M.PriceKind}:
  match a:
    case M.From{}:
      match b:
        case M.From{}:
          {==}
        case M.PerPerson{}:
          Empty.absurd({M.From{} == M.PerPerson{} : M.PriceKind}, w)
        case M.Fixed{}:
          Empty.absurd({M.From{} == M.Fixed{} : M.PriceKind}, w)
    case M.PerPerson{}:
      match b:
        case M.From{}:
          Empty.absurd({M.PerPerson{} == M.From{} : M.PriceKind}, w)
        case M.PerPerson{}:
          {==}
        case M.Fixed{}:
          Empty.absurd({M.PerPerson{} == M.Fixed{} : M.PriceKind}, w)
    case M.Fixed{}:
      match b:
        case M.From{}:
          Empty.absurd({M.Fixed{} == M.From{} : M.PriceKind}, w)
        case M.PerPerson{}:
          Empty.absurd({M.Fixed{} == M.PerPerson{} : M.PriceKind}, w)
        case M.Fixed{}:
          {==}

def parts_eq(+m: Nat, +c: Nat, +k: M.PriceKind, +n: Nat, +d: Nat, +l: M.PriceKind,
  em: {m == n : Nat}, ec: {c == d : Nat}, ek: {k == l : M.PriceKind})
  -> {Some{M.Price{m, c, k}} == Some{M.Price{n, d, l}} : Maybe<&2, M.Price>}:
  %em : {Some{M.Price{m, c, k}} == Some{M.Price{_, d, l}} : Maybe<&2, M.Price>}
  %ec : {Some{M.Price{m, c, k}} == Some{M.Price{m, _, l}} : Maybe<&2, M.Price>}
  %ek : {Some{M.Price{m, c, k}} == Some{M.Price{m, c, _}} : Maybe<&2, M.Price>}
  {==}

def price_eq(+a: Maybe<&2, M.Price>, +b: Maybe<&2, M.Price>, +w: K.T(S.same_price(a, b))) -> {a == b : Maybe<&2, M.Price>}:
  match a:
    case None{}:
      match b:
        case None{}:
          {==}
        case Some{+q}:
          Empty.absurd({None{} == Some{q} : Maybe<&2, M.Price>}, w)
    case Some{M.Price{+m, +c, +k}}:
      match b:
        case None{}:
          Empty.absurd({Some{M.Price{m, c, k}} == None{} : Maybe<&2, M.Price>}, w)
        case Some{M.Price{+n, +d, +l}}:
          parts_eq(m, c, k, n, d, l,
            PP.nat_eq(m, n, K.and_l(Nat.is_eq(m, n), Nat.is_eq(c, d) && S.same_kind(k, l), w)),
            PP.nat_eq(c, d, K.and_l(Nat.is_eq(c, d), S.same_kind(k, l), K.and_r(Nat.is_eq(m, n), Nat.is_eq(c, d) && S.same_kind(k, l), w))),
            kind_eq(k, l, K.and_r(Nat.is_eq(c, d), S.same_kind(k, l), K.and_r(Nat.is_eq(m, n), Nat.is_eq(c, d) && S.same_kind(k, l), w))))

def cons_eq(+a: Maybe<&2, M.Price>, +b: Maybe<&2, M.Price>, +r: S.Packages, +q: S.Packages,
  h: {a == b : Maybe<&2, M.Price>}, t: {r == q : S.Packages}) -> {a <> r == b <> q : S.Packages}:
  %h : {a <> r == _ <> q : S.Packages}
  %t : {a <> r == a <> _ : S.Packages}
  {==}

# Two lists the form takes for the same are the same.
def same_eq(+a: S.Packages, +b: S.Packages, +w: K.T(S.same(a, b))) -> {a == b : S.Packages}:
  match a:
    case Nil{}:
      match b:
        case Nil{}:
          {==}
        case +other <> +more:
          Empty.absurd({Nil{} == other <> more : S.Packages}, w)
    case +one <> +rest:
      match b:
        case Nil{}:
          Empty.absurd({one <> rest == Nil{} : S.Packages}, w)
        case +other <> +more:
          cons_eq(one, other, rest, more,
            price_eq(one, other, K.and_l(S.same_price(one, other), S.same(rest, more), w)),
            same_eq(rest, more, K.and_r(S.same_price(one, other), S.same(rest, more), w)))

# A save that sends stores what it sent, and one that does not stores nothing.
def sent_kept(+shown: S.Packages, +known: Maybe<&2, S.Packages>, +stored: S.Packages, e: {S.sends(shown, known) == True{} : Bool})
  -> {S.kept(shown, known, stored) == shown : S.Packages}:
  %Equal.sym(Bool, S.sends(shown, known), True{}, e) : {Bool.pick(S.Packages, _, shown, stored) == shown : S.Packages}
  {==}

def unsent_kept(+shown: S.Packages, +known: Maybe<&2, S.Packages>, +stored: S.Packages, e: {S.sends(shown, known) == False{} : Bool})
  -> {S.kept(shown, known, stored) == stored : S.Packages}:
  %Equal.sym(Bool, S.sends(shown, known), False{}, e) : {Bool.pick(S.Packages, _, shown, stored) == stored : S.Packages}
  {==}

# With the stored packages known, the save leaves out only what is stored.
def known_kept(+shown: S.Packages, +stored: S.Packages) -> {S.kept(shown, Some{stored}, stored) == shown : S.Packages}:
  K.bool_case(S.same(shown, stored),
    b => {Bool.pick(S.Packages, Bool.not(b), shown, stored) == shown : S.Packages},
    e => Equal.sym(S.Packages, shown, stored, same_eq(shown, stored, K.from_eq(S.same(shown, stored), e))),
    e => {==})

def told_kept(+shown: S.Packages, +known: Maybe<&2, S.Packages>, +stored: S.Packages, e: {known == Some{stored} : Maybe<&2, S.Packages>})
  -> {S.kept(shown, known, stored) == shown : S.Packages}:
  %Equal.sym(Maybe<&2, S.Packages>, known, Some{stored}, e) : {S.kept(shown, _, stored) == shown : S.Packages}
  known_kept(shown, stored)

def sure_kept(+shown: S.Packages, +known: Maybe<&2, S.Packages>, +stored: S.Packages,
  sure: {known == Some{stored} : Maybe<&2, S.Packages>} | {S.sends(shown, known) == True{} : Bool})
  -> {S.kept(shown, known, stored) == shown : S.Packages}:
  match sure:
    case Inl{e}:
      told_kept(shown, known, stored, e)
    case Inr{e}:
      sent_kept(shown, known, stored, e)

# Any run of edits and saves
# --------------------------

# What the form knows to be stored, when it knows, is what is stored.
def right(form: S.Form) -> Type:
  match form:
    case S.Form{shown, None{}, stored}:
      Unit
    case S.Form{shown, Some{known}, stored}:
      {known == stored : S.Packages}

def step_right(s: S.Step, +form: S.Form, w: right(form)) -> right(S.step(s, form)):
  match s form:
    case S.Edit{to} S.Form{shown, None{}, stored}:
      Unit{}
    case S.Edit{to} S.Form{shown, Some{known}, stored}:
      w
    case S.Answered{} S.Form{shown, known, stored}:
      {==}
    case S.LostStored{} S.Form{shown, known, stored}:
      Unit{}
    case S.LostUnstored{} S.Form{shown, known, stored}:
      Unit{}
    case S.Gone{} S.Form{shown, known, stored}:
      {==}

def walk_right(steps: +List<S.Step>, +form: S.Form, w: right(form)) -> right(S.walk(steps, form)):
  match steps:
    case Nil{}:
      w
    case +s <> rest:
      walk_right(rest, S.step(s, form), step_right(s, form, w))

def stores_the_form(form: S.Form) -> Type:
  match form:
    case S.Form{+shown, +known, +stored}:
      {S.kept(shown, known, stored) == shown : S.Packages}

def right_stores(+form: S.Form, w: right(form)) -> stores_the_form(form):
  match form:
    case S.Form{+shown, None{}, +stored}:
      {==}
    case S.Form{+shown, Some{+known}, +stored}:
      told_kept(shown, Some{known}, stored, Equal.cong(S.Packages, Maybe<&2, S.Packages>, x => Some{x}, known, stored, w))

# Theorem: a form that opens on what is stored, after any edits and any saves,
# answered, lost or finding the listing gone, stores what it shows with the
# next save that is answered. Nobody else changes the packages meanwhile.
def walk_stores_the_form(+steps: +List<S.Step>, +stored: S.Packages)
  -> stores_the_form(S.walk(steps, S.Form{stored, Some{stored}, stored})):
  right_stores(S.walk(steps, S.Form{stored, Some{stored}, stored}), walk_right(steps, S.Form{stored, Some{stored}, stored}, {==}))
