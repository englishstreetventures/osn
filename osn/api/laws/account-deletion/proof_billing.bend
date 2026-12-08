# Proofs about one organisation's billing.
#
# `Spec.billing_forgotten` holds in every reachable state. A delete that goes
# ahead queues the forget as the organisation goes; a drain clears the row
# and the billing together, or neither; and a checkout bills only an
# organisation that exists.

import Base
import ../../../../tools/bend/kit.bend as K
import ./billing.bend as B
import ./succession.bend as Succession
import ./SPEC.bend as Spec

# A checkout: a live organisation may gain billing; a deleted one is unchanged.
def subscribe_inv(+l: Bool, +b: Bool, +q: Bool, w: K.T(Spec.billing_forgotten(B.Org{l, b, q})))
  -> K.T(Spec.billing_forgotten(B.Org{l, l || b, q})):
  match l:
    case True{}:
      Unit{}
    case False{}:
      w

# A delete: when it goes ahead on a live organisation, the forget is queued.
def remove_inv(+l: Bool, +b: Bool, +q: Bool, +d: Bool, w: K.T(Spec.billing_forgotten(B.Org{l, b, q})))
  -> K.T(Spec.billing_forgotten(B.remove(l, b, q, d))):
  match l:
    case True{}:
      match d:
        case True{}:
          Unit{}
        case False{}:
          Unit{}
    case False{}:
      w

# A drain: an `ok: true` clears the billing and the row together; anything
# else changes nothing.
def drain_inv(+l: Bool, +b: Bool, +q: Bool, +said: B.Forget, w: K.T(Spec.billing_forgotten(B.Org{l, b, q})))
  -> K.T(Spec.billing_forgotten(B.step(B.Org{l, b, q}, B.Drain{said}))):
  match l:
    case True{}:
      match said:
        case B.Cleared{}:
          Unit{}
        case B.Kept{}:
          Unit{}
    case False{}:
      match said:
        case B.Cleared{}:
          K.pick_split(B.Org, x => K.T(Spec.billing_forgotten(x)), q,
            B.Org{False{}, False{}, False{}}, B.Org{False{}, b, q},
            z => Unit{},
            z => w)
        case B.Kept{}:
          w

def step_inv(+s: B.Org, +e: B.Ev, +w: K.T(Spec.billing_forgotten(s)))
  -> K.T(Spec.billing_forgotten(B.step(s, e))):
  match s:
    case B.Org{l, b, q}:
      match e:
        case B.Subscribe{}:
          subscribe_inv(l, b, q, w)
        case B.OwnerDeletes{}:
          remove_inv(l, b, q, True{}, w)
        case B.HardDelete{g, ms, ans}:
          remove_inv(l, b, q, B.no_heir(Succession.heir(g, ms, ans)), w)
        case B.Declines{g, ms}:
          remove_inv(l, b, q, B.no_heir(Succession.heir(g, ms, Succession.Transfer{})), w)
        case B.Drain{said}:
          drain_inv(l, b, q, said, w)

def reach(es: List<B.Ev>, +s: B.Org, +w: K.T(Spec.billing_forgotten(s)), -P: B.Org -> Type,
  k: @x: B.Org -> K.T(Spec.billing_forgotten(x)) -> P(x)) -> P(B.run(es, s)):
  match es:
    case Nil{}:
      k(s, w)
    case Con{+e, rest}:
      reach(rest, B.step(s, e), step_inv(s, e, w), P, k)
