# Lemmas about amount.bend, stated with amount_spec.bend, for the proofs of any
# law set whose code reads, shows or prints money.

import Base
import ./kit.bend as K
import ./amount.bend as M
import ./amount_spec.bend as Spec

# Whole numbers
# -------------

def add_zero(+n: Nat) -> {Nat.add(n, 0n) == n : Nat}:
  match n:
    case 0n:
      {==}
    case 1n+p:
      %add_zero(p) : {1n+Nat.add(p, 0n) == 1n+_ : Nat}
      {==}

def add_succ(+a: Nat, +b: Nat) -> {Nat.add(a, 1n+b) == 1n+Nat.add(a, b) : Nat}:
  match a:
    case 0n:
      {==}
    case 1n+p:
      %add_succ(p, b) : {1n+Nat.add(p, 1n+b) == 1n+_ : Nat}
      {==}

def add_assoc(+a: Nat, +b: Nat, +c: Nat) -> {Nat.add(Nat.add(a, b), c) == Nat.add(a, Nat.add(b, c)) : Nat}:
  match a:
    case 0n:
      {==}
    case 1n+p:
      %add_assoc(p, b, c) : {1n+Nat.add(Nat.add(p, b), c) == 1n+_ : Nat}
      {==}

def add_comm(+a: Nat, +b: Nat) -> {Nat.add(a, b) == Nat.add(b, a) : Nat}:
  match a:
    case 0n:
      Equal.sym(Nat, Nat.add(b, 0n), b, add_zero(b))
    case 1n+p:
      %Equal.sym(Nat, Nat.add(b, 1n+p), 1n+Nat.add(b, p), add_succ(b, p)) : {1n+Nat.add(p, b) == _ : Nat}
      %add_comm(p, b) : {1n+Nat.add(p, b) == 1n+_ : Nat}
      {==}

# Ten times a sum.
def ten_add(+a: Nat, +b: Nat) -> {Nat.mul(Nat.add(a, b), 10n) == Nat.add(Nat.mul(a, 10n), Nat.mul(b, 10n)) : Nat}:
  match a:
    case 0n:
      {==}
    case 1n+p:
      %ten_add(p, b) : {10n+Nat.mul(Nat.add(p, b), 10n) == 10n+_ : Nat}
      {==}

# Moving up by powers of ten
# --------------------------

def tens_add(+k: Nat, +a: Nat, +b: Nat)
  -> {Spec.tens(k, Nat.add(a, b)) == Nat.add(Spec.tens(k, a), Spec.tens(k, b)) : Nat}:
  match k:
    case 0n:
      {==}
    case 1n+p:
      %ten_add(Spec.tens(p, a), Spec.tens(p, b)) : {Nat.mul(Spec.tens(p, Nat.add(a, b)), 10n) == _ : Nat}
      %tens_add(p, a, b) : {Nat.mul(Spec.tens(p, Nat.add(a, b)), 10n) == Nat.mul(_, 10n) : Nat}
      {==}

def tens_tens(+j: Nat, +k: Nat, +n: Nat)
  -> {Spec.tens(j, Spec.tens(k, n)) == Spec.tens(Nat.add(j, k), n) : Nat}:
  match j:
    case 0n:
      {==}
    case 1n+p:
      %tens_tens(p, k, n) : {Nat.mul(Spec.tens(p, Spec.tens(k, n)), 10n) == Nat.mul(_, 10n) : Nat}
      {==}

# Digits
# ------

def number_value(+ds: +List<Nat>) -> {Spec.number(ds) == M.value(ds) : Nat}:
  match ds:
    case Nil{}:
      {==}
    case +d <> +rest:
      %number_value(rest) : {Nat.add(d, Nat.mul(Spec.number(rest), 10n)) == Nat.add(d, Nat.mul(_, 10n)) : Nat}
      {==}

def length_count(+ds: +List<Nat>) -> {Spec.length(ds) == M.count(ds) : Nat}:
  match ds:
    case Nil{}:
      {==}
    case d <> rest:
      %length_count(rest) : {1n+Spec.length(rest) == 1n+_ : Nat}
      {==}

def number_join(+ds: +List<Nat>, +es: +List<Nat>)
  -> {Spec.number(M.join(ds, es)) == Nat.add(Spec.number(ds), Spec.tens(Spec.length(ds), Spec.number(es))) : Nat}:
  match ds:
    case Nil{}:
      {==}
    case +d <> +rest:
      %Equal.sym(Nat, Spec.number(M.join(rest, es)), Nat.add(Spec.number(rest), Spec.tens(Spec.length(rest), Spec.number(es))), number_join(rest, es))
        : {Nat.add(d, Nat.mul(_, 10n)) == Nat.add(Nat.add(d, Nat.mul(Spec.number(rest), 10n)), Nat.mul(Spec.tens(Spec.length(rest), Spec.number(es)), 10n)) : Nat}
      %Equal.sym(Nat, Nat.mul(Nat.add(Spec.number(rest), Spec.tens(Spec.length(rest), Spec.number(es))), 10n),
          Nat.add(Nat.mul(Spec.number(rest), 10n), Nat.mul(Spec.tens(Spec.length(rest), Spec.number(es)), 10n)),
          ten_add(Spec.number(rest), Spec.tens(Spec.length(rest), Spec.number(es))))
        : {Nat.add(d, _) == Nat.add(Nat.add(d, Nat.mul(Spec.number(rest), 10n)), Nat.mul(Spec.tens(Spec.length(rest), Spec.number(es)), 10n)) : Nat}
      Equal.sym(Nat,
        Nat.add(Nat.add(d, Nat.mul(Spec.number(rest), 10n)), Nat.mul(Spec.tens(Spec.length(rest), Spec.number(es)), 10n)),
        Nat.add(d, Nat.add(Nat.mul(Spec.number(rest), 10n), Nat.mul(Spec.tens(Spec.length(rest), Spec.number(es)), 10n))),
        add_assoc(d, Nat.mul(Spec.number(rest), 10n), Nat.mul(Spec.tens(Spec.length(rest), Spec.number(es)), 10n)))

def number_padded(+k: Nat, +ds: +List<Nat>) -> {Spec.number(M.padded(k, ds)) == Spec.tens(k, Spec.number(ds)) : Nat}:
  match k:
    case 0n:
      {==}
    case 1n+p:
      %number_padded(p, ds) : {Nat.mul(Spec.number(M.padded(p, ds)), 10n) == Nat.mul(_, 10n) : Nat}
      {==}

# Order
# -----

def holds(+b: Bool, e: {b == True{} : Bool}) -> K.T(b):
  K.from_eq(b, Equal.sym(Bool, b, True{}, e))

def zero_le(+n: Nat) -> K.T(Nat.is_le(0n, n)):
  match n:
    case 0n:
      Unit{}
    case 1n+p:
      Unit{}

def le_up(+a: Nat, +b: Nat, w: K.T(Nat.is_le(a, b))) -> K.T(Nat.is_le(a, 1n+b)):
  match a:
    case 0n:
      Unit{}
    case 1n+p:
      match b:
        case 0n:
          Empty.absurd(K.T(Nat.is_le(1n+p, 1n)), w)
        case 1n+q:
          le_up(p, q, w)

def le_add(+a: Nat, +b: Nat, +c: Nat, w: K.T(Nat.is_le(a, b))) -> K.T(Nat.is_le(a, Nat.add(b, c))):
  match a:
    case 0n:
      zero_le(Nat.add(b, c))
    case 1n+p:
      match b:
        case 0n:
          Empty.absurd(K.T(Nat.is_le(1n+p, Nat.add(0n, c))), w)
        case 1n+q:
          le_add(p, q, c, w)

# c <= b and b <= a give c <= a.
def le_le(+c: Nat, +b: Nat, +a: Nat, v: K.T(Nat.is_le(c, b)), w: K.T(Nat.is_le(b, a))) -> K.T(Nat.is_le(c, a)):
  match c:
    case 0n:
      zero_le(a)
    case 1n+cp:
      match b:
        case 0n:
          Empty.absurd(K.T(Nat.is_le(1n+cp, a)), v)
        case 1n+bp:
          match a:
            case 0n:
              Empty.absurd(K.T(Nat.is_le(1n+cp, 0n)), w)
            case 1n+ap:
              le_le(cp, bp, ap, v, w)

def le_ten(+n: Nat) -> K.T(Nat.is_le(n, Nat.mul(n, 10n))):
  match n:
    case 0n:
      Unit{}
    case 1n+p:
      le_up(p, 8n+Nat.mul(p, 10n), le_up(p, 7n+Nat.mul(p, 10n), le_up(p, 6n+Nat.mul(p, 10n),
        le_up(p, 5n+Nat.mul(p, 10n), le_up(p, 4n+Nat.mul(p, 10n), le_up(p, 3n+Nat.mul(p, 10n),
        le_up(p, 2n+Nat.mul(p, 10n), le_up(p, 1n+Nat.mul(p, 10n), le_up(p, Nat.mul(p, 10n), le_ten(p))))))))))

def lt_add(+a: Nat, +b: Nat) -> K.T(Nat.is_lt(a, 1n+Nat.add(a, b))):
  match a:
    case 0n:
      Unit{}
    case 1n+p:
      lt_add(p, b)

# `a` over `b` is `a` not at most `b`.
def gt_not_le(+a: Nat, +b: Nat, w: K.T(Nat.is_gt(a, b))) -> {Nat.is_le(a, b) == False{} : Bool}:
  match a:
    case 0n:
      match b:
        case 0n:
          Empty.absurd({Nat.is_le(0n, 0n) == False{} : Bool}, w)
        case 1n+q:
          Empty.absurd({Nat.is_le(0n, 1n+q) == False{} : Bool}, w)
    case 1n+p:
      match b:
        case 0n:
          {==}
        case 1n+q:
          gt_not_le(p, q, w)

def sub_add(+a: Nat, +b: Nat, w: K.T(Nat.is_le(b, a))) -> {Nat.add(Nat.sub(a, b), b) == a : Nat}:
  match a:
    case 0n:
      match b:
        case 0n:
          {==}
        case 1n+q:
          Empty.absurd({Nat.add(Nat.sub(0n, 1n+q), 1n+q) == 0n : Nat}, w)
    case 1n+p:
      match b:
        case 0n:
          add_zero(1n+p)
        case 1n+q:
          %Equal.sym(Nat, Nat.add(Nat.sub(p, q), 1n+q), 1n+Nat.add(Nat.sub(p, q), q), add_succ(Nat.sub(p, q), q)) : {_ == 1n+p : Nat}
          %sub_add(p, q, w) : {1n+Nat.add(Nat.sub(p, q), q) == 1n+_ : Nat}
          {==}

def sub_self(+a: Nat) -> {Nat.sub(a, a) == 0n : Nat}:
  match a:
    case 0n:
      {==}
    case 1n+p:
      sub_self(p)

def sub_zero(+a: Nat) -> {Nat.sub(a, 0n) == a : Nat}:
  match a:
    case 0n:
      {==}
    case 1n+p:
      {==}

# Dividing by ten
# ---------------

def go_sum(+n: Nat, +m: Nat, +d: Nat, +r: Nat, h: {Nat.add(r, m) == 9n : Nat})
  -> {Nat.add(Pair.snd(Nat, Nat, Nat.divmod.go(n, m, d, r)), Nat.mul(Pair.fst(Nat, Nat, Nat.divmod.go(n, m, d, r)), 10n))
      == Nat.add(n, Nat.add(r, Nat.mul(d, 10n))) : Nat}:
  match n:
    case 0n:
      {==}
    case 1n+p:
      match m:
        case 0n:
          %Equal.trans(Nat, 9n, Nat.add(r, 0n), r, Equal.sym(Nat, Nat.add(r, 0n), 9n, h), add_zero(r))
            : {Nat.add(Pair.snd(Nat, Nat, Nat.divmod.go(p, _, 1n+d, 0n)), Nat.mul(Pair.fst(Nat, Nat, Nat.divmod.go(p, _, 1n+d, 0n)), 10n))
                == 1n+Nat.add(p, Nat.add(_, Nat.mul(d, 10n))) : Nat}
          %add_succ(p, 9n+Nat.mul(d, 10n))
            : {Nat.add(Pair.snd(Nat, Nat, Nat.divmod.go(p, 9n, 1n+d, 0n)), Nat.mul(Pair.fst(Nat, Nat, Nat.divmod.go(p, 9n, 1n+d, 0n)), 10n)) == _ : Nat}
          go_sum(p, 9n, 1n+d, 0n, {==})
        case 1n+q:
          %add_succ(p, Nat.add(r, Nat.mul(d, 10n)))
            : {Nat.add(Pair.snd(Nat, Nat, Nat.divmod.go(p, q, d, 1n+r)), Nat.mul(Pair.fst(Nat, Nat, Nat.divmod.go(p, q, d, 1n+r)), 10n)) == _ : Nat}
          go_sum(p, q, d, 1n+r, Equal.trans(Nat, 1n+Nat.add(r, q), Nat.add(r, 1n+q), 9n, Equal.sym(Nat, Nat.add(r, 1n+q), 1n+Nat.add(r, q), add_succ(r, q)), h))

def go_small(+n: Nat, +m: Nat, +d: Nat, +r: Nat, h: {Nat.add(r, m) == 9n : Nat})
  -> K.T(Nat.is_lt(Pair.snd(Nat, Nat, Nat.divmod.go(n, m, d, r)), 10n)):
  match n:
    case 0n:
      %h : K.T(Nat.is_lt(r, 1n+_))
      lt_add(r, m)
    case 1n+p:
      match m:
        case 0n:
          go_small(p, r, 1n+d, 0n, Equal.trans(Nat, r, Nat.add(r, 0n), 9n, Equal.sym(Nat, Nat.add(r, 0n), r, add_zero(r)), h))
        case 1n+q:
          go_small(p, q, d, 1n+r, Equal.trans(Nat, 1n+Nat.add(r, q), Nat.add(r, 1n+q), 9n, Equal.sym(Nat, Nat.add(r, 1n+q), 1n+Nat.add(r, q), add_succ(r, q)), h))

# `n` is its last digit and ten times the rest.
def last_digit(+n: Nat) -> {Nat.add(Nat.mod(n, 10n), Nat.mul(Nat.div(n, 10n), 10n)) == n : Nat}:
  Equal.trans(Nat, Nat.add(Nat.mod(n, 10n), Nat.mul(Nat.div(n, 10n), 10n)), Nat.add(n, 0n), n, go_sum(n, 9n, 0n, 0n, {==}), add_zero(n))

def digit_small(+n: Nat) -> K.T(Nat.is_lt(Nat.mod(n, 10n), 10n)):
  go_small(n, 9n, 0n, 0n, {==})

def pred(n: Nat) -> Nat:
  match n:
    case 0n:
      0n
    case 1n+p:
      p

# Without its last digit, a number above zero is smaller.
def rest_le(+q: Nat, +r: Nat, +p: Nat, e: {Nat.add(r, Nat.mul(q, 10n)) == 1n+p : Nat}) -> K.T(Nat.is_le(q, p)):
  match q:
    case 0n:
      zero_le(p)
    case 1n+s:
      %Equal.cong(Nat, Nat, pred, Nat.add(10n+Nat.mul(s, 10n), r), 1n+p,
          Equal.trans(Nat, Nat.add(10n+Nat.mul(s, 10n), r), Nat.add(r, 10n+Nat.mul(s, 10n)), 1n+p, add_comm(10n+Nat.mul(s, 10n), r), e))
        : K.T(Nat.is_le(1n+s, _))
      le_add(s, 8n+Nat.mul(s, 10n), r,
        le_up(s, 7n+Nat.mul(s, 10n), le_up(s, 6n+Nat.mul(s, 10n),
        le_up(s, 5n+Nat.mul(s, 10n), le_up(s, 4n+Nat.mul(s, 10n), le_up(s, 3n+Nat.mul(s, 10n),
        le_up(s, 2n+Nat.mul(s, 10n), le_up(s, 1n+Nat.mul(s, 10n), le_up(s, Nat.mul(s, 10n), le_ten(s))))))))))

# Writing a number and reading it
# -------------------------------

def number_digits(+fuel: Nat, +n: Nat, w: K.T(Nat.is_le(n, fuel))) -> {Spec.number(M.digits(fuel, n)) == n : Nat}:
  match fuel:
    case 0n:
      match n:
        case 0n:
          {==}
        case 1n+p:
          Empty.absurd({Spec.number(M.digits(0n, 1n+p)) == 1n+p : Nat}, w)
    case 1n+f:
      match n:
        case 0n:
          {==}
        case 1n+p:
          %Equal.sym(Nat, Spec.number(M.digits(f, Nat.div(1n+p, 10n))), Nat.div(1n+p, 10n),
              number_digits(f, Nat.div(1n+p, 10n), le_le(Nat.div(1n+p, 10n), p, f, rest_le(Nat.div(1n+p, 10n), Nat.mod(1n+p, 10n), p, last_digit(1n+p)), w)))
            : {Nat.add(Nat.mod(1n+p, 10n), Nat.mul(_, 10n)) == 1n+p : Nat}
          last_digit(1n+p)

def number_or_zero(+ds: +List<Nat>) -> {Spec.number(M.or_zero(ds)) == Spec.number(ds) : Nat}:
  match ds:
    case Nil{}:
      {==}
    case d <> rest:
      {==}

def number_numeral(+n: Nat) -> {Spec.number(M.numeral(n)) == n : Nat}:
  Equal.trans(Nat, Spec.number(M.numeral(n)), Spec.number(M.digits(n, n)), n, number_or_zero(M.digits(n, n)), number_digits(n, n, K.le_refl(n)))

def any_or_zero(+ds: +List<Nat>) -> {Spec.any(M.or_zero(ds)) == True{} : Bool}:
  match ds:
    case Nil{}:
      {==}
    case d <> rest:
      {==}

def length_low(+k: Nat, +n: Nat) -> {Spec.length(M.low(k, n)) == k : Nat}:
  match k:
    case 0n:
      {==}
    case 1n+p:
      %length_low(p, Nat.div(n, 10n)) : {1n+Spec.length(M.low(p, Nat.div(n, 10n))) == 1n+_ : Nat}
      {==}

# `n` is its last `k` digits and, moved up by `k`, the rest.
def split_low(+k: Nat, +n: Nat) -> {Nat.add(Spec.number(M.low(k, n)), Spec.tens(k, M.high(k, n))) == n : Nat}:
  match k:
    case 0n:
      {==}
    case 1n+p:
      +q = Nat.div(n, 10n)
      %last_digit(n) : {Nat.add(Nat.add(Nat.mod(n, 10n), Nat.mul(Spec.number(M.low(p, q)), 10n)), Nat.mul(Spec.tens(p, M.high(p, q)), 10n)) == _ : Nat}
      %Equal.sym(Nat, Nat.add(Nat.add(Nat.mod(n, 10n), Nat.mul(Spec.number(M.low(p, q)), 10n)), Nat.mul(Spec.tens(p, M.high(p, q)), 10n)),
          Nat.add(Nat.mod(n, 10n), Nat.add(Nat.mul(Spec.number(M.low(p, q)), 10n), Nat.mul(Spec.tens(p, M.high(p, q)), 10n))),
          add_assoc(Nat.mod(n, 10n), Nat.mul(Spec.number(M.low(p, q)), 10n), Nat.mul(Spec.tens(p, M.high(p, q)), 10n)))
        : {_ == Nat.add(Nat.mod(n, 10n), Nat.mul(q, 10n)) : Nat}
      %ten_add(Spec.number(M.low(p, q)), Spec.tens(p, M.high(p, q)))
        : {Nat.add(Nat.mod(n, 10n), _) == Nat.add(Nat.mod(n, 10n), Nat.mul(q, 10n)) : Nat}
      %Equal.sym(Nat, Nat.add(Spec.number(M.low(p, q)), Spec.tens(p, M.high(p, q))), q, split_low(p, q))
        : {Nat.add(Nat.mod(n, 10n), Nat.mul(_, 10n)) == Nat.add(Nat.mod(n, 10n), Nat.mul(q, 10n)) : Nat}
      {==}

# Taking a text apart
# -------------------

def join_nil(+ds: +List<Nat>) -> {M.join(ds, Nil{}) == ds : +List<Nat>}:
  match ds:
    case Nil{}:
      {==}
    case +d <> +rest:
      Equal.cong(+List<Nat>, +List<Nat>, x => d <> x, M.join(rest, Nil{}), rest, join_nil(rest))

def unblank_blanks(+k: Nat, +t: +List<M.Ch>) -> {M.unblank(Spec.blanks(k, t)) == M.unblank(t) : +List<M.Ch>}:
  match k:
    case 0n:
      {==}
    case 1n+p:
      unblank_blanks(p, t)

def lead_put(+ds: +List<Nat>, +t: +List<M.Ch>) -> {M.lead(Spec.put(ds, t)) == M.join(ds, M.lead(t)) : +List<Nat>}:
  match ds:
    case Nil{}:
      {==}
    case +d <> +rest:
      Equal.cong(+List<Nat>, +List<Nat>, x => d <> x, M.lead(Spec.put(rest, t)), M.join(rest, M.lead(t)), lead_put(rest, t))

def after_put(+ds: +List<Nat>, +t: +List<M.Ch>) -> {M.after(Spec.put(ds, t)) == M.after(t) : +List<M.Ch>}:
  match ds:
    case Nil{}:
      {==}
    case d <> +rest:
      after_put(rest, t)

def lead_blanks(+k: Nat) -> {M.lead(Spec.blanks(k, Nil{})) == Nil{} : +List<Nat>}:
  match k:
    case 0n:
      {==}
    case 1n+p:
      {==}

def after_blanks(+k: Nat) -> {M.after(Spec.blanks(k, Nil{})) == Spec.blanks(k, Nil{}) : +List<M.Ch>}:
  match k:
    case 0n:
      {==}
    case 1n+p:
      {==}

def all_blank_blanks(+k: Nat) -> {M.all_blank(Spec.blanks(k, Nil{})) == True{} : Bool}:
  match k:
    case 0n:
      {==}
    case 1n+p:
      all_blank_blanks(p)

def lead_digits(+ds: +List<Nat>, +k: Nat) -> {M.lead(Spec.put(ds, Spec.blanks(k, Nil{}))) == ds : +List<Nat>}:
  Equal.trans(+List<Nat>, M.lead(Spec.put(ds, Spec.blanks(k, Nil{}))), M.join(ds, M.lead(Spec.blanks(k, Nil{}))), ds,
    lead_put(ds, Spec.blanks(k, Nil{})),
    Equal.trans(+List<Nat>, M.join(ds, M.lead(Spec.blanks(k, Nil{}))), M.join(ds, Nil{}), ds,
      Equal.cong(+List<Nat>, +List<Nat>, x => M.join(ds, x), M.lead(Spec.blanks(k, Nil{})), Nil{}, lead_blanks(k)),
      join_nil(ds)))

def after_digits(+ds: +List<Nat>, +k: Nat) -> {M.after(Spec.put(ds, Spec.blanks(k, Nil{}))) == Spec.blanks(k, Nil{}) : +List<M.Ch>}:
  Equal.trans(+List<M.Ch>, M.after(Spec.put(ds, Spec.blanks(k, Nil{}))), M.after(Spec.blanks(k, Nil{})), Spec.blanks(k, Nil{}),
    after_put(ds, Spec.blanks(k, Nil{})), after_blanks(k))

def any_some(+ds: +List<Nat>) -> {Spec.any(ds) == M.some(ds) : Bool}:
  match ds:
    case Nil{}:
      {==}
    case d <> rest:
      {==}

def and_true(+b: Bool, e: {b == True{} : Bool}) -> {(b && True{}) == True{} : Bool}:
  match b:
    case True{}:
      {==}
    case False{}:
      e

# Reading a plain amount
# ----------------------

def fraction_of(p: Spec.Typed) -> +List<Nat>:
  match p:
    case Spec.Whole{before, whole, after}:
      Nil{}
    case Spec.Pointed{before, whole, fraction, after}:
      fraction

def whole_of(p: Spec.Typed) -> +List<Nat>:
  match p:
    case Spec.Whole{before, whole, after}:
      whole
    case Spec.Pointed{before, whole, fraction, after}:
      whole

# With no point, the digits are the whole part.
def parted_whole(+limit: Nat, +decimals: Nat, +before: Nat, +d: Nat, +rest: +List<Nat>)
  -> {M.parted(Spec.blanks(before, Nil{}), limit, decimals, d <> rest) == M.judged(True{}, limit, decimals, Nil{}, d <> rest) : M.Read}:
  match before:
    case 0n:
      {==}
    case 1n+p:
      Equal.cong(Bool, M.Read, x => M.judged(x, limit, decimals, Nil{}, d <> rest), M.all_blank(Spec.blanks(p, Nil{})), True{}, all_blank_blanks(p))

def read_whole(+limit: Nat, +decimals: Nat, +before: Nat, +whole: +List<Nat>, +after: Nat, h: {Spec.any(whole) == True{} : Bool})
  -> {M.read(limit, decimals, Spec.text(Spec.Whole{before, whole, after})) == M.judged(True{}, limit, decimals, Nil{}, whole) : M.Read}:
  match whole:
    case Nil{}:
      Empty.absurd({M.read(limit, decimals, Spec.text(Spec.Whole{before, Nil{}, after})) == M.judged(True{}, limit, decimals, Nil{}, Nil{}) : M.Read},
        holds(False{}, h))
    case +d <> +rest:
      %Equal.sym(+List<M.Ch>, M.unblank(Spec.blanks(after, M.Digit{d} <> Spec.put(rest, Spec.blanks(before, Nil{})))), M.Digit{d} <> Spec.put(rest, Spec.blanks(before, Nil{})),
          unblank_blanks(after, M.Digit{d} <> Spec.put(rest, Spec.blanks(before, Nil{}))))
        : {M.trimmed(_, limit, decimals) == M.judged(True{}, limit, decimals, Nil{}, d <> rest) : M.Read}
      %Equal.sym(+List<M.Ch>, M.after(Spec.put(rest, Spec.blanks(before, Nil{}))), Spec.blanks(before, Nil{}), after_digits(rest, before))
        : {M.parted(_, limit, decimals, d <> M.lead(Spec.put(rest, Spec.blanks(before, Nil{})))) == M.judged(True{}, limit, decimals, Nil{}, d <> rest) : M.Read}
      %Equal.sym(+List<Nat>, M.lead(Spec.put(rest, Spec.blanks(before, Nil{}))), rest, lead_digits(rest, before))
        : {M.parted(Spec.blanks(before, Nil{}), limit, decimals, d <> _) == M.judged(True{}, limit, decimals, Nil{}, d <> rest) : M.Read}
      parted_whole(limit, decimals, before, d, rest)

# With a point, what stands after it is the fraction and before it the whole.
def parted_pointed(+limit: Nat, +decimals: Nat, +before: Nat, +whole: +List<Nat>, +fraction: +List<Nat>,
  h: {(Spec.any(fraction) || Spec.any(whole)) == True{} : Bool})
  -> {M.parted(M.Point{} <> Spec.put(whole, Spec.blanks(before, Nil{})), limit, decimals, fraction) == M.judged(True{}, limit, decimals, fraction, whole) : M.Read}:
  %Equal.sym(+List<Nat>, M.lead(Spec.put(whole, Spec.blanks(before, Nil{}))), whole, lead_digits(whole, before))
    : {M.judged((M.some(fraction) || M.some(_)) && M.all_blank(M.after(Spec.put(whole, Spec.blanks(before, Nil{})))), limit, decimals, fraction, _) == M.judged(True{}, limit, decimals, fraction, whole) : M.Read}
  %Equal.sym(+List<M.Ch>, M.after(Spec.put(whole, Spec.blanks(before, Nil{}))), Spec.blanks(before, Nil{}), after_digits(whole, before))
    : {M.judged((M.some(fraction) || M.some(whole)) && M.all_blank(_), limit, decimals, fraction, whole) == M.judged(True{}, limit, decimals, fraction, whole) : M.Read}
  %Equal.sym(Bool, M.all_blank(Spec.blanks(before, Nil{})), True{}, all_blank_blanks(before))
    : {M.judged((M.some(fraction) || M.some(whole)) && _, limit, decimals, fraction, whole) == M.judged(True{}, limit, decimals, fraction, whole) : M.Read}
  %any_some(fraction)
    : {M.judged((_ || M.some(whole)) && True{}, limit, decimals, fraction, whole) == M.judged(True{}, limit, decimals, fraction, whole) : M.Read}
  %any_some(whole)
    : {M.judged((Spec.any(fraction) || _) && True{}, limit, decimals, fraction, whole) == M.judged(True{}, limit, decimals, fraction, whole) : M.Read}
  Equal.cong(Bool, M.Read, x => M.judged(x, limit, decimals, fraction, whole), (Spec.any(fraction) || Spec.any(whole)) && True{}, True{},
    and_true(Spec.any(fraction) || Spec.any(whole), h))

def trimmed_pointed(+limit: Nat, +decimals: Nat, +before: Nat, +whole: +List<Nat>, +fraction: +List<Nat>,
  h: {(Spec.any(fraction) || Spec.any(whole)) == True{} : Bool})
  -> {M.trimmed(M.unblank(Spec.put(fraction, M.Point{} <> Spec.put(whole, Spec.blanks(before, Nil{})))), limit, decimals) == M.judged(True{}, limit, decimals, fraction, whole) : M.Read}:
  match fraction:
    case Nil{}:
      parted_pointed(limit, decimals, before, whole, Nil{}, h)
    case +d <> +rest:
      +tail = {M.Point{} <> Spec.put(whole, Spec.blanks(before, Nil{})) : +List<M.Ch>}
      %Equal.sym(+List<M.Ch>, M.after(Spec.put(rest, tail)), tail, after_put(rest, tail))
        : {M.parted(_, limit, decimals, d <> M.lead(Spec.put(rest, tail))) == M.judged(True{}, limit, decimals, d <> rest, whole) : M.Read}
      %Equal.sym(+List<Nat>, M.lead(Spec.put(rest, tail)), rest,
          Equal.trans(+List<Nat>, M.lead(Spec.put(rest, tail)), M.join(rest, Nil{}), rest, lead_put(rest, tail), join_nil(rest)))
        : {M.parted(tail, limit, decimals, d <> _) == M.judged(True{}, limit, decimals, d <> rest, whole) : M.Read}
      parted_pointed(limit, decimals, before, whole, d <> rest, h)

def read_pointed(+limit: Nat, +decimals: Nat, +before: Nat, +whole: +List<Nat>, +fraction: +List<Nat>, +after: Nat,
  h: {(Spec.any(fraction) || Spec.any(whole)) == True{} : Bool})
  -> {M.read(limit, decimals, Spec.text(Spec.Pointed{before, whole, fraction, after})) == M.judged(True{}, limit, decimals, fraction, whole) : M.Read}:
  %Equal.sym(+List<M.Ch>, M.unblank(Spec.blanks(after, Spec.put(fraction, M.Point{} <> Spec.put(whole, Spec.blanks(before, Nil{}))))),
      M.unblank(Spec.put(fraction, M.Point{} <> Spec.put(whole, Spec.blanks(before, Nil{})))),
      unblank_blanks(after, Spec.put(fraction, M.Point{} <> Spec.put(whole, Spec.blanks(before, Nil{})))))
    : {M.trimmed(_, limit, decimals) == M.judged(True{}, limit, decimals, fraction, whole) : M.Read}
  trimmed_pointed(limit, decimals, before, whole, fraction, h)

def read_typed(+limit: Nat, +decimals: Nat, +p: Spec.Typed, h: {Spec.has_digit(p) == True{} : Bool})
  -> {M.read(limit, decimals, Spec.text(p)) == M.judged(True{}, limit, decimals, fraction_of(p), whole_of(p)) : M.Read}:
  match p:
    case Spec.Whole{before, whole, after}:
      read_whole(limit, decimals, before, whole, after, h)
    case Spec.Pointed{before, whole, fraction, after}:
      read_pointed(limit, decimals, before, whole, fraction, after, h)

def decimals_count(+p: Spec.Typed) -> {Spec.decimals_typed(p) == M.count(fraction_of(p)) : Nat}:
  match p:
    case Spec.Whole{before, whole, after}:
      {==}
    case Spec.Pointed{before, whole, fraction, after}:
      length_count(fraction)

# The number the model makes of the digits is what the amount is worth.
def value_worth(+decimals: Nat, +p: Spec.Typed, w: K.T(Nat.is_le(Spec.decimals_typed(p), decimals)))
  -> {M.value(M.padded(Nat.sub(decimals, M.count(fraction_of(p))), M.join(fraction_of(p), whole_of(p)))) == Spec.worth(decimals, p) : Nat}:
  match p:
    case Spec.Whole{before, +whole, after}:
      %number_value(M.padded(Nat.sub(decimals, 0n), whole)) : {_ == Spec.tens(decimals, Spec.number(whole)) : Nat}
      %Equal.trans(Nat, decimals, Nat.add(Nat.sub(decimals, 0n), 0n), Nat.sub(decimals, 0n), Equal.sym(Nat, Nat.add(Nat.sub(decimals, 0n), 0n), decimals, sub_add(decimals, 0n, w)), add_zero(Nat.sub(decimals, 0n)))
        : {Spec.number(M.padded(_, whole)) == Spec.tens(decimals, Spec.number(whole)) : Nat}
      number_padded(decimals, whole)
    case Spec.Pointed{before, +whole, +fraction, after}:
      %length_count(fraction)
        : {M.value(M.padded(Nat.sub(decimals, _), M.join(fraction, whole))) == Spec.worth(decimals, Spec.Pointed{before, whole, fraction, after}) : Nat}
      +k = Nat.sub(decimals, Spec.length(fraction))
      +f = Spec.number(fraction)
      +n = Spec.number(whole)
      %number_value(M.padded(k, M.join(fraction, whole))) : {_ == Nat.add(Spec.tens(k, f), Spec.tens(decimals, n)) : Nat}
      %Equal.sym(Nat, Spec.number(M.padded(k, M.join(fraction, whole))), Spec.tens(k, Spec.number(M.join(fraction, whole))), number_padded(k, M.join(fraction, whole)))
        : {_ == Nat.add(Spec.tens(k, f), Spec.tens(decimals, n)) : Nat}
      %Equal.sym(Nat, Spec.number(M.join(fraction, whole)), Nat.add(f, Spec.tens(Spec.length(fraction), n)), number_join(fraction, whole))
        : {Spec.tens(k, _) == Nat.add(Spec.tens(k, f), Spec.tens(decimals, n)) : Nat}
      %Equal.sym(Nat, Spec.tens(k, Nat.add(f, Spec.tens(Spec.length(fraction), n))), Nat.add(Spec.tens(k, f), Spec.tens(k, Spec.tens(Spec.length(fraction), n))), tens_add(k, f, Spec.tens(Spec.length(fraction), n)))
        : {_ == Nat.add(Spec.tens(k, f), Spec.tens(decimals, n)) : Nat}
      %Equal.sym(Nat, Spec.tens(k, Spec.tens(Spec.length(fraction), n)), Spec.tens(Nat.add(k, Spec.length(fraction)), n), tens_tens(k, Spec.length(fraction), n))
        : {Nat.add(Spec.tens(k, f), _) == Nat.add(Spec.tens(k, f), Spec.tens(decimals, n)) : Nat}
      %Equal.sym(Nat, Nat.add(k, Spec.length(fraction)), decimals, sub_add(decimals, Spec.length(fraction), w))
        : {Nat.add(Spec.tens(k, f), Spec.tens(_, n)) == Nat.add(Spec.tens(k, f), Spec.tens(decimals, n)) : Nat}
      {==}

def to_true(+b: Bool, w: K.T(b)) -> {True{} == b : Bool}:
  Equal.sym(Bool, b, True{}, K.to_eq(b, w))

# A plain amount with no more decimals than the currency has is judged by the
# limit alone.
def read_fitting(+limit: Nat, +decimals: Nat, +p: Spec.Typed, h: {Spec.has_digit(p) == True{} : Bool}, +w: K.T(Nat.is_le(Spec.decimals_typed(p), decimals)))
  -> {M.read(limit, decimals, Spec.text(p)) == M.limited(limit, Spec.worth(decimals, p)) : M.Read}:
  %Equal.sym(M.Read, M.read(limit, decimals, Spec.text(p)), M.judged(True{}, limit, decimals, fraction_of(p), whole_of(p)), read_typed(limit, decimals, p, h))
    : {_ == M.limited(limit, Spec.worth(decimals, p)) : M.Read}
  %decimals_count(p)
    : {M.sized(Nat.is_le(_, decimals), limit, decimals, fraction_of(p), whole_of(p)) == M.limited(limit, Spec.worth(decimals, p)) : M.Read}
  %to_true(Nat.is_le(Spec.decimals_typed(p), decimals), w)
    : {M.sized(_, limit, decimals, fraction_of(p), whole_of(p)) == M.limited(limit, Spec.worth(decimals, p)) : M.Read}
  Equal.cong(Nat, M.Read, x => M.limited(limit, x), M.value(M.padded(Nat.sub(decimals, M.count(fraction_of(p))), M.join(fraction_of(p), whole_of(p)))), Spec.worth(decimals, p),
    value_worth(decimals, p, w))

# Theorem: a plain amount in range is taken, as what it is worth.
def taken(+limit: Nat, +decimals: Nat, +p: Spec.Typed, h: {Spec.has_digit(p) == True{} : Bool},
  fine: {Nat.is_le(Spec.decimals_typed(p), decimals) == True{} : Bool}, low: {Nat.is_le(Spec.worth(decimals, p), limit) == True{} : Bool})
  -> {M.read(limit, decimals, Spec.text(p)) == M.Stored{Spec.worth(decimals, p)} : M.Read}:
  Equal.trans(M.Read, M.read(limit, decimals, Spec.text(p)), M.limited(limit, Spec.worth(decimals, p)), M.Stored{Spec.worth(decimals, p)},
    read_fitting(limit, decimals, p, h, holds(Nat.is_le(Spec.decimals_typed(p), decimals), fine)),
    Equal.cong(Bool, M.Read, x => M.capped(x, Spec.worth(decimals, p)), Nat.is_le(Spec.worth(decimals, p), limit), True{}, low))

# Theorem: a plain amount over the limit is refused.
def too_high(+limit: Nat, +decimals: Nat, +p: Spec.Typed, h: {Spec.has_digit(p) == True{} : Bool},
  fine: {Nat.is_le(Spec.decimals_typed(p), decimals) == True{} : Bool}, high: {Nat.is_gt(Spec.worth(decimals, p), limit) == True{} : Bool})
  -> {M.read(limit, decimals, Spec.text(p)) == M.TooHigh{} : M.Read}:
  Equal.trans(M.Read, M.read(limit, decimals, Spec.text(p)), M.limited(limit, Spec.worth(decimals, p)), M.TooHigh{},
    read_fitting(limit, decimals, p, h, holds(Nat.is_le(Spec.decimals_typed(p), decimals), fine)),
    Equal.cong(Bool, M.Read, x => M.capped(x, Spec.worth(decimals, p)), Nat.is_le(Spec.worth(decimals, p), limit), False{}, gt_not_le(Spec.worth(decimals, p), limit, holds(Nat.is_gt(Spec.worth(decimals, p), limit), high))))

# Theorem: a plain amount with more decimals than the currency has is refused.
def too_fine(+limit: Nat, +decimals: Nat, +p: Spec.Typed, h: {Spec.has_digit(p) == True{} : Bool},
  extra: {Nat.is_gt(Spec.decimals_typed(p), decimals) == True{} : Bool})
  -> {M.read(limit, decimals, Spec.text(p)) == M.TooFine{} : M.Read}:
  %Equal.sym(M.Read, M.read(limit, decimals, Spec.text(p)), M.judged(True{}, limit, decimals, fraction_of(p), whole_of(p)), read_typed(limit, decimals, p, h))
    : {_ == M.TooFine{} : M.Read}
  %decimals_count(p) : {M.sized(Nat.is_le(_, decimals), limit, decimals, fraction_of(p), whole_of(p)) == M.TooFine{} : M.Read}
  %Equal.sym(Bool, Nat.is_le(Spec.decimals_typed(p), decimals), False{}, gt_not_le(Spec.decimals_typed(p), decimals, holds(Nat.is_gt(Spec.decimals_typed(p), decimals), extra)))
    : {M.sized(_, limit, decimals, fraction_of(p), whole_of(p)) == M.TooFine{} : M.Read}
  {==}

# Nothing but a plain amount is taken
# -----------------------------------

def not_stored(r: M.Read) -> Data:
  match r:
    case M.Stored{minor}:
      Empty
    case M.Missing{}:
      Unit
    case M.NotPlain{}:
      Unit
    case M.TooFine{}:
      Unit
    case M.TooHigh{}:
      Unit

def refused(+r: M.Read, +m: Nat, w: not_stored(r), e: {r == M.Stored{m} : M.Read}) -> Empty:
  %e : not_stored(_)
  w

def minor_of(r: M.Read) -> Nat:
  match r:
    case M.Stored{minor}:
      minor
    case M.Missing{}:
      0n
    case M.NotPlain{}:
      0n
    case M.TooFine{}:
      0n
    case M.TooHigh{}:
      0n

def same_minor(+m: Nat, +n: Nat, e: {M.Stored{m} == M.Stored{n} : M.Read}) -> {m == n : Nat}:
  Equal.cong(M.Read, Nat, minor_of, M.Stored{m}, M.Stored{n}, e)

def judged_plain(+plain: Bool, +limit: Nat, +decimals: Nat, +fraction: +List<Nat>, +whole: +List<Nat>, +m: Nat,
  e: {M.judged(plain, limit, decimals, fraction, whole) == M.Stored{m} : M.Read}) -> K.T(plain):
  match plain:
    case True{}:
      Unit{}
    case False{}:
      refused(M.NotPlain{}, m, Unit{}, e)

def capped_within(+within: Bool, +n: Nat, +m: Nat, e: {M.capped(within, n) == M.Stored{m} : M.Read})
  -> {within == True{} : Bool} & {m == n : Nat}:
  match within:
    case True{}:
      ({==}, Equal.sym(Nat, n, m, same_minor(n, m, e)))
    case False{}:
      Empty.absurd({False{} == True{} : Bool} & {m == n : Nat}, refused(M.TooHigh{}, m, Unit{}, e))

# How many blanks a text starts with.
def run(t: +List<M.Ch>) -> Nat:
  match t:
    case Nil{}:
      0n
    case M.Digit{d} <> rest:
      0n
    case M.Point{} <> rest:
      0n
    case M.Blank{} <> rest:
      1n+run(rest)
    case M.Other{} <> rest:
      0n

def run_unblank(+t: +List<M.Ch>) -> {Spec.blanks(run(t), M.unblank(t)) == t : +List<M.Ch>}:
  match t:
    case Nil{}:
      {==}
    case M.Digit{d} <> rest:
      {==}
    case M.Point{} <> rest:
      {==}
    case M.Blank{} <> +rest:
      Equal.cong(+List<M.Ch>, +List<M.Ch>, x => M.Blank{} <> x, Spec.blanks(run(rest), M.unblank(rest)), rest, run_unblank(rest))
    case M.Other{} <> rest:
      {==}

def blank_text(+t: +List<M.Ch>, w: K.T(M.all_blank(t))) -> {Spec.blanks(run(t), Nil{}) == t : +List<M.Ch>}:
  match t:
    case Nil{}:
      {==}
    case M.Digit{d} <> +rest:
      Empty.absurd({Spec.blanks(run(M.Digit{d} <> rest), Nil{}) == M.Digit{d} <> rest : +List<M.Ch>}, w)
    case M.Point{} <> +rest:
      Empty.absurd({Spec.blanks(run(M.Point{} <> rest), Nil{}) == M.Point{} <> rest : +List<M.Ch>}, w)
    case M.Blank{} <> +rest:
      Equal.cong(+List<M.Ch>, +List<M.Ch>, x => M.Blank{} <> x, Spec.blanks(run(rest), Nil{}), rest, blank_text(rest, w))
    case M.Other{} <> +rest:
      Empty.absurd({Spec.blanks(run(M.Other{} <> rest), Nil{}) == M.Other{} <> rest : +List<M.Ch>}, w)

def put_lead_after(+t: +List<M.Ch>) -> {Spec.put(M.lead(t), M.after(t)) == t : +List<M.Ch>}:
  match t:
    case Nil{}:
      {==}
    case M.Digit{+d} <> +rest:
      Equal.cong(+List<M.Ch>, +List<M.Ch>, x => M.Digit{d} <> x, Spec.put(M.lead(rest), M.after(rest)), rest, put_lead_after(rest))
    case M.Point{} <> rest:
      {==}
    case M.Blank{} <> rest:
      {==}
    case M.Other{} <> rest:
      {==}

def some_any(+ds: +List<Nat>, w: K.T(M.some(ds))) -> {Spec.any(ds) == True{} : Bool}:
  Equal.trans(Bool, Spec.any(ds), M.some(ds), True{}, any_some(ds), K.to_eq(M.some(ds), w))

def either_any(+ds: +List<Nat>, +es: +List<Nat>, w: K.T(M.some(ds) || M.some(es))) -> {(Spec.any(ds) || Spec.any(es)) == True{} : Bool}:
  %Equal.sym(Bool, Spec.any(ds), M.some(ds), any_some(ds)) : {(_ || Spec.any(es)) == True{} : Bool}
  %Equal.sym(Bool, Spec.any(es), M.some(es), any_some(es)) : {(M.some(ds) || _) == True{} : Bool}
  K.to_eq(M.some(ds) || M.some(es), w)

# `t` is the plain amount `p`, which has a digit.
def is_typed(t: +List<M.Ch>, +p: Spec.Typed) -> Type:
  {t == Spec.text(p) : +List<M.Ch>} & {Spec.has_digit(p) == True{} : Bool}

def tail_blank(+k: Nat, +ds: +List<Nat>, +more: +List<M.Ch>, w: K.T(M.all_blank(more)))
  -> {Spec.blanks(k, Spec.put(ds, M.Blank{} <> more)) == Spec.blanks(k, Spec.put(ds, Spec.blanks(1n+run(more), Nil{}))) : +List<M.Ch>}:
  Equal.cong(+List<M.Ch>, +List<M.Ch>, x => Spec.blanks(k, Spec.put(ds, M.Blank{} <> x)), more, Spec.blanks(run(more), Nil{}),
    Equal.sym(+List<M.Ch>, Spec.blanks(run(more), Nil{}), more, blank_text(more, w)))

def tail_point(+k: Nat, +ds: +List<Nat>, +more: +List<M.Ch>, w: K.T(M.all_blank(M.after(more))))
  -> {Spec.blanks(k, Spec.put(ds, M.Point{} <> more)) == Spec.text(Spec.Pointed{run(M.after(more)), M.lead(more), ds, k}) : +List<M.Ch>}:
  Equal.cong(+List<M.Ch>, +List<M.Ch>, x => Spec.blanks(k, Spec.put(ds, M.Point{} <> x)), more, Spec.put(M.lead(more), Spec.blanks(run(M.after(more)), Nil{})),
    Equal.trans(+List<M.Ch>, more, Spec.put(M.lead(more), M.after(more)), Spec.put(M.lead(more), Spec.blanks(run(M.after(more)), Nil{})),
      Equal.sym(+List<M.Ch>, Spec.put(M.lead(more), M.after(more)), more, put_lead_after(more)),
      Equal.cong(+List<M.Ch>, +List<M.Ch>, x => Spec.put(M.lead(more), x), M.after(more), Spec.blanks(run(M.after(more)), Nil{}),
        Equal.sym(+List<M.Ch>, Spec.blanks(run(M.after(more)), Nil{}), M.after(more), blank_text(M.after(more), w)))))

def parted_typed(+rest: +List<M.Ch>, +limit: Nat, +decimals: Nat, +ds: +List<Nat>, +k: Nat, +m: Nat,
  e: {M.parted(rest, limit, decimals, ds) == M.Stored{m} : M.Read})
  -> &p: Spec.Typed -> is_typed(Spec.blanks(k, Spec.put(ds, rest)), p):
  match rest:
    case Nil{}:
      (Spec.Whole{0n, ds, k}, ({==}, some_any(ds, judged_plain(M.some(ds), limit, decimals, Nil{}, ds, m, e))))
    case M.Digit{+d} <> +more:
      Empty.absurd(&p: Spec.Typed -> is_typed(Spec.blanks(k, Spec.put(ds, M.Digit{d} <> more)), p), refused(M.NotPlain{}, m, Unit{}, e))
    case M.Point{} <> +more:
      +w = judged_plain((M.some(ds) || M.some(M.lead(more))) && M.all_blank(M.after(more)), limit, decimals, ds, M.lead(more), m, e)
      (Spec.Pointed{run(M.after(more)), M.lead(more), ds, k},
        (tail_point(k, ds, more, K.and_r(M.some(ds) || M.some(M.lead(more)), M.all_blank(M.after(more)), w)),
          either_any(ds, M.lead(more), K.and_l(M.some(ds) || M.some(M.lead(more)), M.all_blank(M.after(more)), w))))
    case M.Blank{} <> +more:
      +w = judged_plain(M.some(ds) && M.all_blank(more), limit, decimals, Nil{}, ds, m, e)
      (Spec.Whole{1n+run(more), ds, k},
        (tail_blank(k, ds, more, K.and_r(M.some(ds), M.all_blank(more), w)), some_any(ds, K.and_l(M.some(ds), M.all_blank(more), w))))
    case M.Other{} <> +more:
      Empty.absurd(&p: Spec.Typed -> is_typed(Spec.blanks(k, Spec.put(ds, M.Other{} <> more)), p), refused(M.NotPlain{}, m, Unit{}, e))

def trimmed_typed(+t: +List<M.Ch>, +limit: Nat, +decimals: Nat, +k: Nat, +m: Nat,
  e: {M.trimmed(t, limit, decimals) == M.Stored{m} : M.Read})
  -> &p: Spec.Typed -> is_typed(Spec.blanks(k, t), p):
  match t:
    case Nil{}:
      Empty.absurd(&p: Spec.Typed -> is_typed(Spec.blanks(k, Nil{}), p), refused(M.Missing{}, m, Unit{}, e))
    case +c <> +rest:
      %put_lead_after(c <> rest) : &p: Spec.Typed -> is_typed(Spec.blanks(k, _), p)
      parted_typed(M.after(c <> rest), limit, decimals, M.lead(c <> rest), k, m, e)

def read_is_typed(+limit: Nat, +decimals: Nat, +t: +List<M.Ch>, +m: Nat,
  e: {M.read(limit, decimals, t) == M.Stored{m} : M.Read})
  -> &p: Spec.Typed -> is_typed(t, p):
  %run_unblank(t) : &p: Spec.Typed -> is_typed(_, p)
  trimmed_typed(M.unblank(t), limit, decimals, run(t), m, e)

def sized_fits(+fits: Bool, +limit: Nat, +decimals: Nat, +fraction: +List<Nat>, +whole: +List<Nat>, +m: Nat,
  e: {M.sized(fits, limit, decimals, fraction, whole) == M.Stored{m} : M.Read}) -> K.T(fits):
  match fits:
    case True{}:
      Unit{}
    case False{}:
      refused(M.TooFine{}, m, Unit{}, e)

# What a plain amount that was taken had to be.
def fine_enough(+limit: Nat, +decimals: Nat, +p: Spec.Typed, +m: Nat, h: {Spec.has_digit(p) == True{} : Bool},
  e: {M.read(limit, decimals, Spec.text(p)) == M.Stored{m} : M.Read}) -> K.T(Nat.is_le(Spec.decimals_typed(p), decimals)):
  sized_fits(Nat.is_le(Spec.decimals_typed(p), decimals), limit, decimals, fraction_of(p), whole_of(p), m,
    Equal.trans(M.Read, M.sized(Nat.is_le(Spec.decimals_typed(p), decimals), limit, decimals, fraction_of(p), whole_of(p)), M.read(limit, decimals, Spec.text(p)), M.Stored{m},
      Equal.trans(M.Read, M.sized(Nat.is_le(Spec.decimals_typed(p), decimals), limit, decimals, fraction_of(p), whole_of(p)), M.judged(True{}, limit, decimals, fraction_of(p), whole_of(p)), M.read(limit, decimals, Spec.text(p)),
        Equal.cong(Nat, M.Read, x => M.sized(Nat.is_le(x, decimals), limit, decimals, fraction_of(p), whole_of(p)), Spec.decimals_typed(p), M.count(fraction_of(p)), decimals_count(p)),
        Equal.sym(M.Read, M.read(limit, decimals, Spec.text(p)), M.judged(True{}, limit, decimals, fraction_of(p), whole_of(p)), read_typed(limit, decimals, p, h))),
      e))

def kept_parts(+limit: Nat, +decimals: Nat, +t: +List<M.Ch>, +m: Nat, +p: Spec.Typed,
  s: {t == Spec.text(p) : +List<M.Ch>}, +h: {Spec.has_digit(p) == True{} : Bool}, +w: K.T(Nat.is_le(Spec.decimals_typed(p), decimals)),
  e: {M.read(limit, decimals, Spec.text(p)) == M.Stored{m} : M.Read}) -> Spec.kept(limit, decimals, t, m, p):
  (s, (h, (K.to_eq(Nat.is_le(Spec.decimals_typed(p), decimals), w),
    capped_within(Nat.is_le(Spec.worth(decimals, p), limit), Spec.worth(decimals, p), m,
      Equal.trans(M.Read, M.limited(limit, Spec.worth(decimals, p)), M.read(limit, decimals, Spec.text(p)), M.Stored{m},
        Equal.sym(M.Read, M.read(limit, decimals, Spec.text(p)), M.limited(limit, Spec.worth(decimals, p)), read_fitting(limit, decimals, p, h, w)), e)))))

def at_text(+t: +List<M.Ch>, +p: Spec.Typed, +limit: Nat, +decimals: Nat, +m: Nat, same: {t == Spec.text(p) : +List<M.Ch>},
  e: {M.read(limit, decimals, t) == M.Stored{m} : M.Read}) -> {M.read(limit, decimals, Spec.text(p)) == M.Stored{m} : M.Read}:
  %same : {M.read(limit, decimals, _) == M.Stored{m} : M.Read}
  e

def kept_typed(+limit: Nat, +decimals: Nat, +t: +List<M.Ch>, +m: Nat, +p: Spec.Typed,
  +e: {M.read(limit, decimals, t) == M.Stored{m} : M.Read}, s: is_typed(t, p)) -> Spec.kept(limit, decimals, t, m, p):
  (+same, +h) = s
  +f = {at_text(t, p, limit, decimals, m, same, e) : {M.read(limit, decimals, Spec.text(p)) == M.Stored{m} : M.Read}}
  kept_parts(limit, decimals, t, m, p, same, h, fine_enough(limit, decimals, p, m, h, f), f)

def kept_witness(+limit: Nat, +decimals: Nat, +t: +List<M.Ch>, +m: Nat, +e: {M.read(limit, decimals, t) == M.Stored{m} : M.Read},
  found: &p: Spec.Typed -> is_typed(t, p)) -> &p: Spec.Typed -> Spec.kept(limit, decimals, t, m, p):
  (+p, s) = found
  (p, kept_typed(limit, decimals, t, m, p, e, s))

# Theorem: every text that is taken is a plain amount, kept exactly.
def exact(+limit: Nat, +decimals: Nat, +t: +List<M.Ch>, +m: Nat, +e: {M.read(limit, decimals, t) == M.Stored{m} : M.Read})
  -> &p: Spec.Typed -> Spec.kept(limit, decimals, t, m, p):
  kept_witness(limit, decimals, t, m, e, read_is_typed(limit, decimals, t, m, e))

# What the model writes
# ---------------------

def marks_put(+ds: +List<Nat>) -> {M.marks(ds) == Spec.put(ds, Nil{}) : +List<M.Ch>}:
  match ds:
    case Nil{}:
      {==}
    case +d <> +rest:
      Equal.cong(+List<M.Ch>, +List<M.Ch>, x => M.Digit{d} <> x, M.marks(rest), Spec.put(rest, Nil{}), marks_put(rest))

def pointed_put(+fraction: +List<Nat>, +whole: +List<Nat>)
  -> {M.pointed(fraction, whole) == Spec.put(fraction, M.Point{} <> Spec.put(whole, Nil{})) : +List<M.Ch>}:
  match fraction:
    case Nil{}:
      Equal.cong(+List<M.Ch>, +List<M.Ch>, x => M.Point{} <> x, M.marks(whole), Spec.put(whole, Nil{}), marks_put(whole))
    case +d <> +rest:
      Equal.cong(+List<M.Ch>, +List<M.Ch>, x => M.Digit{d} <> x, M.pointed(rest, whole), Spec.put(rest, M.Point{} <> Spec.put(whole, Nil{})), pointed_put(rest, whole))

# `n` written with no point, and with every decimal.
def as_whole(+decimals: Nat, +n: Nat) -> Spec.Typed:
  Spec.Whole{0n, M.numeral(M.high(decimals, n)), 0n}

def as_pointed(+decimals: Nat, +n: Nat) -> Spec.Typed:
  Spec.Pointed{0n, M.numeral(M.high(decimals, n)), M.low(decimals, n), 0n}

def zeros_number(+ds: +List<Nat>, +z: K.T(M.zeros(ds))) -> {Spec.number(ds) == 0n : Nat}:
  match ds:
    case Nil{}:
      {==}
    case +d <> +rest:
      match d:
        case 0n:
          %Equal.sym(Nat, Spec.number(rest), 0n, zeros_number(rest, z)) : {Nat.mul(_, 10n) == 0n : Nat}
          {==}
        case 1n+q:
          Empty.absurd({Spec.number((1n+q) <> rest) == 0n : Nat}, z)

def tens_numeral(+decimals: Nat, +n: Nat)
  -> {Spec.tens(decimals, Spec.number(M.numeral(M.high(decimals, n)))) == Spec.tens(decimals, M.high(decimals, n)) : Nat}:
  Equal.cong(Nat, Nat, x => Spec.tens(decimals, x), Spec.number(M.numeral(M.high(decimals, n))), M.high(decimals, n), number_numeral(M.high(decimals, n)))

def worth_whole(+decimals: Nat, +n: Nat, +z: K.T(M.zeros(M.low(decimals, n)))) -> {Spec.worth(decimals, as_whole(decimals, n)) == n : Nat}:
  Equal.trans(Nat, Spec.tens(decimals, Spec.number(M.numeral(M.high(decimals, n)))), Spec.tens(decimals, M.high(decimals, n)), n,
    tens_numeral(decimals, n),
    Equal.trans(Nat, Nat.add(0n, Spec.tens(decimals, M.high(decimals, n))), Nat.add(Spec.number(M.low(decimals, n)), Spec.tens(decimals, M.high(decimals, n))), n,
      Equal.cong(Nat, Nat, x => Nat.add(x, Spec.tens(decimals, M.high(decimals, n))), 0n, Spec.number(M.low(decimals, n)),
        Equal.sym(Nat, Spec.number(M.low(decimals, n)), 0n, zeros_number(M.low(decimals, n), z))),
      split_low(decimals, n)))

def worth_pointed(+decimals: Nat, +n: Nat) -> {Spec.worth(decimals, as_pointed(decimals, n)) == n : Nat}:
  %Equal.sym(Nat, Spec.length(M.low(decimals, n)), decimals, length_low(decimals, n))
    : {Nat.add(Spec.tens(Nat.sub(decimals, _), Spec.number(M.low(decimals, n))), Spec.tens(decimals, Spec.number(M.numeral(M.high(decimals, n))))) == n : Nat}
  %Equal.sym(Nat, Nat.sub(decimals, decimals), 0n, sub_self(decimals))
    : {Nat.add(Spec.tens(_, Spec.number(M.low(decimals, n))), Spec.tens(decimals, Spec.number(M.numeral(M.high(decimals, n))))) == n : Nat}
  %Equal.sym(Nat, Spec.tens(decimals, Spec.number(M.numeral(M.high(decimals, n)))), Spec.tens(decimals, M.high(decimals, n)), tens_numeral(decimals, n))
    : {Nat.add(Spec.number(M.low(decimals, n)), _) == n : Nat}
  split_low(decimals, n)

def or_true(+b: Bool, +c: Bool, e: {c == True{} : Bool}) -> {(b || c) == True{} : Bool}:
  match b:
    case True{}:
      {==}
    case False{}:
      e

def le_self(+a: Nat, +b: Nat, e: {a == b : Nat}) -> K.T(Nat.is_le(a, b)):
  %e : K.T(Nat.is_le(a, _))
  K.le_refl(a)

def limited_within(+limit: Nat, +n: Nat, low: {Nat.is_le(n, limit) == True{} : Bool}) -> {M.limited(limit, n) == M.Stored{n} : M.Read}:
  Equal.cong(Bool, M.Read, x => M.capped(x, n), Nat.is_le(n, limit), True{}, low)

def read_as_whole(+limit: Nat, +decimals: Nat, +n: Nat, +z: K.T(M.zeros(M.low(decimals, n))))
  -> {M.read(limit, decimals, M.marks(M.numeral(M.high(decimals, n)))) == M.limited(limit, n) : M.Read}:
  %Equal.sym(+List<M.Ch>, M.marks(M.numeral(M.high(decimals, n))), Spec.put(M.numeral(M.high(decimals, n)), Nil{}), marks_put(M.numeral(M.high(decimals, n))))
    : {M.read(limit, decimals, _) == M.limited(limit, n) : M.Read}
  Equal.trans(M.Read, M.read(limit, decimals, Spec.text(as_whole(decimals, n))), M.limited(limit, Spec.worth(decimals, as_whole(decimals, n))), M.limited(limit, n),
    read_fitting(limit, decimals, as_whole(decimals, n), any_or_zero(M.digits(M.high(decimals, n), M.high(decimals, n))), zero_le(decimals)),
    Equal.cong(Nat, M.Read, x => M.limited(limit, x), Spec.worth(decimals, as_whole(decimals, n)), n, worth_whole(decimals, n, z)))

def read_as_pointed(+limit: Nat, +decimals: Nat, +n: Nat)
  -> {M.read(limit, decimals, M.pointed(M.low(decimals, n), M.numeral(M.high(decimals, n)))) == M.limited(limit, n) : M.Read}:
  %Equal.sym(+List<M.Ch>, M.pointed(M.low(decimals, n), M.numeral(M.high(decimals, n))), Spec.text(as_pointed(decimals, n)), pointed_put(M.low(decimals, n), M.numeral(M.high(decimals, n))))
    : {M.read(limit, decimals, _) == M.limited(limit, n) : M.Read}
  Equal.trans(M.Read, M.read(limit, decimals, Spec.text(as_pointed(decimals, n))), M.limited(limit, Spec.worth(decimals, as_pointed(decimals, n))), M.limited(limit, n),
    read_fitting(limit, decimals, as_pointed(decimals, n),
      or_true(Spec.any(M.low(decimals, n)), Spec.any(M.numeral(M.high(decimals, n))), any_or_zero(M.digits(M.high(decimals, n), M.high(decimals, n)))),
      le_self(Spec.length(M.low(decimals, n)), decimals, length_low(decimals, n))),
    Equal.cong(Nat, M.Read, x => M.limited(limit, x), Spec.worth(decimals, as_pointed(decimals, n)), n, worth_pointed(decimals, n)))

# Theorem: what a field shows for an amount reads back as that amount, or as
# too high where it is over the limit: never as another amount.
def shown_read(+limit: Nat, +decimals: Nat, +n: Nat) -> {M.read(limit, decimals, M.shown(decimals, n)) == M.limited(limit, n) : M.Read}:
  K.bool_case(M.zeros(M.low(decimals, n)),
    z => {M.read(limit, decimals, M.short_or_full(z, M.low(decimals, n), M.numeral(M.high(decimals, n)))) == M.limited(limit, n) : M.Read},
    e => read_as_whole(limit, decimals, n, K.from_eq(M.zeros(M.low(decimals, n)), e)),
    e => read_as_pointed(limit, decimals, n))

# Theorem: the same of what is printed.
def printed_read(+limit: Nat, +decimals: Nat, +n: Nat) -> {M.read(limit, decimals, M.printed(decimals, n)) == M.limited(limit, n) : M.Read}:
  match decimals:
    case 0n:
      read_as_whole(limit, 0n, n, Unit{})
    case 1n+p:
      read_as_pointed(limit, 1n+p, n)

# Theorem: what a field shows for an amount in range reads back as it.
def shown_reads_back(+limit: Nat, +decimals: Nat, +n: Nat, low: {Nat.is_le(n, limit) == True{} : Bool})
  -> {M.read(limit, decimals, M.shown(decimals, n)) == M.Stored{n} : M.Read}:
  Equal.trans(M.Read, M.read(limit, decimals, M.shown(decimals, n)), M.limited(limit, n), M.Stored{n}, shown_read(limit, decimals, n), limited_within(limit, n, low))

# Theorem: what is printed for an amount in range reads back as it.
def printed_reads_back(+limit: Nat, +decimals: Nat, +n: Nat, low: {Nat.is_le(n, limit) == True{} : Bool})
  -> {M.read(limit, decimals, M.printed(decimals, n)) == M.Stored{n} : M.Read}:
  Equal.trans(M.Read, M.read(limit, decimals, M.printed(decimals, n)), M.limited(limit, n), M.Stored{n}, printed_read(limit, decimals, n), limited_within(limit, n, low))

def le_sum_l(+m: Nat, +n: Nat) -> K.T(Nat.is_le(m, Nat.add(m, n))):
  le_add(m, m, n, K.le_refl(m))

def le_sum_r(+m: Nat, +n: Nat) -> K.T(Nat.is_le(n, Nat.add(m, n))):
  %add_comm(n, m) : K.T(Nat.is_le(n, _))
  le_sum_l(n, m)

# Theorem: two amounts shown alike in a field are one amount.
def shown_apart(+decimals: Nat, +m: Nat, +n: Nat, e: {M.shown(decimals, m) == M.shown(decimals, n) : +List<M.Ch>}) -> {m == n : Nat}:
  same_minor(m, n,
    Equal.trans(M.Read, M.Stored{m}, M.read(Nat.add(m, n), decimals, M.shown(decimals, m)), M.Stored{n},
      Equal.sym(M.Read, M.read(Nat.add(m, n), decimals, M.shown(decimals, m)), M.Stored{m}, shown_reads_back(Nat.add(m, n), decimals, m, K.to_eq(Nat.is_le(m, Nat.add(m, n)), le_sum_l(m, n)))),
      Equal.trans(M.Read, M.read(Nat.add(m, n), decimals, M.shown(decimals, m)), M.read(Nat.add(m, n), decimals, M.shown(decimals, n)), M.Stored{n},
        Equal.cong(+List<M.Ch>, M.Read, x => M.read(Nat.add(m, n), decimals, x), M.shown(decimals, m), M.shown(decimals, n), e),
        shown_reads_back(Nat.add(m, n), decimals, n, K.to_eq(Nat.is_le(n, Nat.add(m, n)), le_sum_r(m, n))))))

# Theorem: two amounts printed alike are one amount.
def printed_apart(+decimals: Nat, +m: Nat, +n: Nat, e: {M.printed(decimals, m) == M.printed(decimals, n) : +List<M.Ch>}) -> {m == n : Nat}:
  same_minor(m, n,
    Equal.trans(M.Read, M.Stored{m}, M.read(Nat.add(m, n), decimals, M.printed(decimals, m)), M.Stored{n},
      Equal.sym(M.Read, M.read(Nat.add(m, n), decimals, M.printed(decimals, m)), M.Stored{m}, printed_reads_back(Nat.add(m, n), decimals, m, K.to_eq(Nat.is_le(m, Nat.add(m, n)), le_sum_l(m, n)))),
      Equal.trans(M.Read, M.read(Nat.add(m, n), decimals, M.printed(decimals, m)), M.read(Nat.add(m, n), decimals, M.printed(decimals, n)), M.Stored{n},
        Equal.cong(+List<M.Ch>, M.Read, x => M.read(Nat.add(m, n), decimals, x), M.printed(decimals, m), M.printed(decimals, n), e),
        printed_reads_back(Nat.add(m, n), decimals, n, K.to_eq(Nat.is_le(n, Nat.add(m, n)), le_sum_r(m, n))))))

# Digits and decimals as written
# ------------------------------

def small(ds: +List<Nat>) -> Bool:
  match ds:
    case Nil{}:
      True{}
    case d <> rest:
      Nat.is_lt(d, 10n) && small(rest)

def small_low(+k: Nat, +n: Nat) -> K.T(small(M.low(k, n))):
  match k:
    case 0n:
      Unit{}
    case 1n+p:
      K.and_intro(Nat.is_lt(Nat.mod(n, 10n), 10n), small(M.low(p, Nat.div(n, 10n))), digit_small(n), small_low(p, Nat.div(n, 10n)))

def small_digits(+fuel: Nat, +n: Nat) -> K.T(small(M.digits(fuel, n))):
  match fuel:
    case 0n:
      Unit{}
    case 1n+f:
      match n:
        case 0n:
          Unit{}
        case 1n+p:
          K.and_intro(Nat.is_lt(Nat.mod(1n+p, 10n), 10n), small(M.digits(f, Nat.div(1n+p, 10n))), digit_small(1n+p), small_digits(f, Nat.div(1n+p, 10n)))

def small_or_zero(+ds: +List<Nat>, w: K.T(small(ds))) -> K.T(small(M.or_zero(ds))):
  match ds:
    case Nil{}:
      Unit{}
    case d <> rest:
      w

def small_numeral(+n: Nat) -> K.T(small(M.numeral(n))):
  small_or_zero(M.digits(n, n), small_digits(n, n))

def marks_written(+ds: +List<Nat>, +w: K.T(small(ds))) -> K.T(Spec.written_in_digits(M.marks(ds))):
  match ds:
    case Nil{}:
      Unit{}
    case +d <> +rest:
      K.and_intro(Nat.is_lt(d, 10n), Spec.written_in_digits(M.marks(rest)), K.and_l(Nat.is_lt(d, 10n), small(rest), w), marks_written(rest, K.and_r(Nat.is_lt(d, 10n), small(rest), w)))

def pointed_written(+fraction: +List<Nat>, +whole: +List<Nat>, +w: K.T(small(fraction)), +v: K.T(small(whole))) -> K.T(Spec.written_in_digits(M.pointed(fraction, whole))):
  match fraction:
    case Nil{}:
      marks_written(whole, v)
    case +d <> +rest:
      K.and_intro(Nat.is_lt(d, 10n), Spec.written_in_digits(M.pointed(rest, whole)), K.and_l(Nat.is_lt(d, 10n), small(rest), w), pointed_written(rest, whole, K.and_r(Nat.is_lt(d, 10n), small(rest), w), v))

# Theorem: a field shows an amount in the digits 0 to 9 and at most a point.
def shown_written(+decimals: Nat, +n: Nat) -> K.T(Spec.written_in_digits(M.shown(decimals, n))):
  K.bool_case(M.zeros(M.low(decimals, n)),
    z => K.T(Spec.written_in_digits(M.short_or_full(z, M.low(decimals, n), M.numeral(M.high(decimals, n))))),
    e => marks_written(M.numeral(M.high(decimals, n)), small_numeral(M.high(decimals, n))),
    e => pointed_written(M.low(decimals, n), M.numeral(M.high(decimals, n)), small_low(decimals, n), small_numeral(M.high(decimals, n))))

# Theorem: an amount is printed in the digits 0 to 9 and at most a point.
def printed_written(+decimals: Nat, +n: Nat) -> K.T(Spec.written_in_digits(M.printed(decimals, n))):
  match decimals:
    case 0n:
      marks_written(M.numeral(n), small_numeral(n))
    case 1n+p:
      pointed_written(M.low(1n+p, n), M.numeral(M.high(1n+p, n)), small_low(1n+p, n), small_numeral(M.high(1n+p, n)))

def marks_no_decimals(+ds: +List<Nat>, +seen: Nat) -> {Spec.decimals_after(M.marks(ds), seen) == 0n : Nat}:
  match ds:
    case Nil{}:
      {==}
    case d <> +rest:
      marks_no_decimals(rest, 1n+seen)

def pointed_decimals(+fraction: +List<Nat>, +whole: +List<Nat>, +seen: Nat)
  -> {Spec.decimals_after(M.pointed(fraction, whole), seen) == Nat.add(Spec.length(fraction), seen) : Nat}:
  match fraction:
    case Nil{}:
      {==}
    case d <> +rest:
      %add_succ(Spec.length(rest), seen) : {Spec.decimals_after(M.pointed(rest, whole), 1n+seen) == _ : Nat}
      pointed_decimals(rest, whole, 1n+seen)

# Theorem: an amount is printed with exactly its currency's decimals.
def printed_decimals(+decimals: Nat, +n: Nat) -> {Spec.decimals_after(M.printed(decimals, n), 0n) == decimals : Nat}:
  match decimals:
    case 0n:
      marks_no_decimals(M.numeral(n), 0n)
    case 1n+p:
      Equal.trans(Nat, Spec.decimals_after(M.pointed(M.low(1n+p, n), M.numeral(M.high(1n+p, n))), 0n), Nat.add(Spec.length(M.low(1n+p, n)), 0n), 1n+p,
        pointed_decimals(M.low(1n+p, n), M.numeral(M.high(1n+p, n)), 0n),
        Equal.trans(Nat, Nat.add(Spec.length(M.low(1n+p, n)), 0n), Spec.length(M.low(1n+p, n)), 1n+p, add_zero(Spec.length(M.low(1n+p, n))), length_low(1n+p, n)))

# One text in two currencies
# --------------------------

# a + (b - k) is b + (a - k) for k no more than either.
def sub_swap(+k: Nat, +a: Nat, +b: Nat, v: K.T(Nat.is_le(k, a)), w: K.T(Nat.is_le(k, b)))
  -> {Nat.add(a, Nat.sub(b, k)) == Nat.add(b, Nat.sub(a, k)) : Nat}:
  match k:
    case 0n:
      %Equal.sym(Nat, Nat.sub(b, 0n), b, sub_zero(b)) : {Nat.add(a, _) == Nat.add(b, Nat.sub(a, 0n)) : Nat}
      %Equal.sym(Nat, Nat.sub(a, 0n), a, sub_zero(a)) : {Nat.add(a, b) == Nat.add(b, _) : Nat}
      add_comm(a, b)
    case 1n+q:
      match a:
        case 0n:
          Empty.absurd({Nat.add(0n, Nat.sub(b, 1n+q)) == Nat.add(b, Nat.sub(0n, 1n+q)) : Nat}, v)
        case 1n+c:
          match b:
            case 0n:
              Empty.absurd({Nat.add(1n+c, Nat.sub(0n, 1n+q)) == Nat.add(0n, Nat.sub(1n+c, 1n+q)) : Nat}, w)
            case 1n+d:
              Equal.cong(Nat, Nat, x => 1n+x, Nat.add(c, Nat.sub(d, q)), Nat.add(d, Nat.sub(c, q)), sub_swap(q, c, d, v, w))

def tens_swap(+a: Nat, +b: Nat, +c: Nat, +d: Nat, +n: Nat, e: {Nat.add(a, b) == Nat.add(c, d) : Nat})
  -> {Spec.tens(a, Spec.tens(b, n)) == Spec.tens(c, Spec.tens(d, n)) : Nat}:
  Equal.trans(Nat, Spec.tens(a, Spec.tens(b, n)), Spec.tens(Nat.add(a, b), n), Spec.tens(c, Spec.tens(d, n)), tens_tens(a, b, n),
    Equal.trans(Nat, Spec.tens(Nat.add(a, b), n), Spec.tens(Nat.add(c, d), n), Spec.tens(c, Spec.tens(d, n)),
      Equal.cong(Nat, Nat, x => Spec.tens(x, n), Nat.add(a, b), Nat.add(c, d), e),
      Equal.sym(Nat, Spec.tens(c, Spec.tens(d, n)), Spec.tens(Nat.add(c, d), n), tens_tens(c, d, n))))

def worth_swap(+a: Nat, +b: Nat, +p: Spec.Typed, v: K.T(Nat.is_le(Spec.decimals_typed(p), a)), w: K.T(Nat.is_le(Spec.decimals_typed(p), b)))
  -> {Spec.tens(a, Spec.worth(b, p)) == Spec.tens(b, Spec.worth(a, p)) : Nat}:
  match p:
    case Spec.Whole{before, +whole, after}:
      tens_swap(a, b, b, a, Spec.number(whole), add_comm(a, b))
    case Spec.Pointed{before, +whole, +fraction, after}:
      +k = Spec.length(fraction)
      +f = Spec.number(fraction)
      +n = Spec.number(whole)
      %Equal.sym(Nat, Spec.tens(a, Nat.add(Spec.tens(Nat.sub(b, k), f), Spec.tens(b, n))), Nat.add(Spec.tens(a, Spec.tens(Nat.sub(b, k), f)), Spec.tens(a, Spec.tens(b, n))), tens_add(a, Spec.tens(Nat.sub(b, k), f), Spec.tens(b, n)))
        : {_ == Spec.tens(b, Nat.add(Spec.tens(Nat.sub(a, k), f), Spec.tens(a, n))) : Nat}
      %Equal.sym(Nat, Spec.tens(b, Nat.add(Spec.tens(Nat.sub(a, k), f), Spec.tens(a, n))), Nat.add(Spec.tens(b, Spec.tens(Nat.sub(a, k), f)), Spec.tens(b, Spec.tens(a, n))), tens_add(b, Spec.tens(Nat.sub(a, k), f), Spec.tens(a, n)))
        : {Nat.add(Spec.tens(a, Spec.tens(Nat.sub(b, k), f)), Spec.tens(a, Spec.tens(b, n))) == _ : Nat}
      %tens_swap(a, Nat.sub(b, k), b, Nat.sub(a, k), f, sub_swap(k, a, b, v, w))
        : {Nat.add(Spec.tens(a, Spec.tens(Nat.sub(b, k), f)), Spec.tens(a, Spec.tens(b, n))) == Nat.add(_, Spec.tens(b, Spec.tens(a, n))) : Nat}
      %tens_swap(a, b, b, a, n, add_comm(a, b))
        : {Nat.add(Spec.tens(a, Spec.tens(Nat.sub(b, k), f)), Spec.tens(a, Spec.tens(b, n))) == Nat.add(Spec.tens(a, Spec.tens(Nat.sub(b, k), f)), _) : Nat}
      {==}

def worth_taken(+limit: Nat, +decimals: Nat, +p: Spec.Typed, +m: Nat, +h: {Spec.has_digit(p) == True{} : Bool},
  +e: {M.read(limit, decimals, Spec.text(p)) == M.Stored{m} : M.Read}) -> {m == Spec.worth(decimals, p) : Nat}:
  Pair.snd({Nat.is_le(Spec.worth(decimals, p), limit) == True{} : Bool}, {m == Spec.worth(decimals, p) : Nat}, capped_within(Nat.is_le(Spec.worth(decimals, p), limit), Spec.worth(decimals, p), m,
    Equal.trans(M.Read, M.limited(limit, Spec.worth(decimals, p)), M.read(limit, decimals, Spec.text(p)), M.Stored{m},
      Equal.sym(M.Read, M.read(limit, decimals, Spec.text(p)), M.limited(limit, Spec.worth(decimals, p)), read_fitting(limit, decimals, p, h, fine_enough(limit, decimals, p, m, h, e))), e)))

def typed_in_two(+t: +List<M.Ch>, +l1: Nat, +d1: Nat, +m: Nat, +l2: Nat, +d2: Nat, +n: Nat,
  +e: {M.read(l1, d1, t) == M.Stored{m} : M.Read}, +f: {M.read(l2, d2, t) == M.Stored{n} : M.Read},
  +p: Spec.Typed, s: is_typed(t, p)) -> {Spec.tens(d2, m) == Spec.tens(d1, n) : Nat}:
  (+same, +h) = s
  +e2 = {at_text(t, p, l1, d1, m, same, e) : {M.read(l1, d1, Spec.text(p)) == M.Stored{m} : M.Read}}
  +f2 = {at_text(t, p, l2, d2, n, same, f) : {M.read(l2, d2, Spec.text(p)) == M.Stored{n} : M.Read}}
  %Equal.sym(Nat, m, Spec.worth(d1, p), worth_taken(l1, d1, p, m, h, e2)) : {Spec.tens(d2, _) == Spec.tens(d1, n) : Nat}
  %Equal.sym(Nat, n, Spec.worth(d2, p), worth_taken(l2, d2, p, n, h, f2)) : {Spec.tens(d2, Spec.worth(d1, p)) == Spec.tens(d1, _) : Nat}
  worth_swap(d2, d1, p, fine_enough(l2, d2, p, n, h, f2), fine_enough(l1, d1, p, m, h, e2))

def in_two_witness(+t: +List<M.Ch>, +l1: Nat, +d1: Nat, +m: Nat, +l2: Nat, +d2: Nat, +n: Nat,
  +e: {M.read(l1, d1, t) == M.Stored{m} : M.Read}, +f: {M.read(l2, d2, t) == M.Stored{n} : M.Read},
  found: &p: Spec.Typed -> is_typed(t, p)) -> {Spec.tens(d2, m) == Spec.tens(d1, n) : Nat}:
  (+p, s) = found
  typed_in_two(t, l1, d1, m, l2, d2, n, e, f, p, s)

# Theorem: one text taken in two currencies is the same number in both, each
# in its own smallest unit.
def same_number(+t: +List<M.Ch>, +l1: Nat, +d1: Nat, +m: Nat, +l2: Nat, +d2: Nat, +n: Nat,
  +e: {M.read(l1, d1, t) == M.Stored{m} : M.Read}, +f: {M.read(l2, d2, t) == M.Stored{n} : M.Read})
  -> {Spec.tens(d2, m) == Spec.tens(d1, n) : Nat}:
  in_two_witness(t, l1, d1, m, l2, d2, n, e, f, read_is_typed(l1, d1, t, m, e))
