# One organisation's billing at the billing Worker, and the forget its
# deletion queues.
#
# The billing Worker (shared/billing-worker) keeps an organisation's Stripe
# customer and billing rows under the organisation's customer reference.
# Every statement that deletes an organisation runs in one batch with the
# statement that queues its forget, on the same condition
# (queueBillingForgets in osn/api/src/services/organisation-billing.ts): the
# owner's delete and a decline with no one to pass to (deleteOrganisation and
# declineOwnership in services/organisation.ts), and the owner's hard delete
# when no heir is left (hardDeleteAccount in services/account-erasure.ts).
# The drain (drainOrganisationBilling) calls `forget` for a queued row whose
# organisation is gone, and deletes the row only when the Worker answers
# `ok: true`; any other answer, a failure or a timeout leaves it queued.
#
# `live`: the organisation exists. `billed`: the Worker holds billing for it.
# `queued`: its forget waits in organisation_billing_forgets. An organisation
# id is never reused, so a deleted organisation never comes back. Each event
# is one service call, taken whole.

import Base
import ./succession.bend as Succession

type Org is Data:
  Org{live: Bool, billed: Bool, queued: Bool}

# What the Worker does with one `forget`: answers `ok: true`, having deleted
# what it held, or anything else (`unavailable`, another error, no answer,
# an answer outside the contract, a timeout), having deleted nothing.
type Forget is Data:
  Cleared{}
  Kept{}

# `Subscribe` is a checkout the vendor portal starts for the organisation,
# which cire-api allows only while it exists. `OwnerDeletes` is the owner's
# delete. `HardDelete` is the hard delete of the owner's account `gone`, with
# the members in succession order and the answer on the job. `Declines` is
# the owner's decline inside the window, `gone` the decliner's account.
# `Drain` is one pass that reaches the organisation's row.
type Ev is Data:
  Subscribe{}
  OwnerDeletes{}
  HardDelete{gone: Nat, ms: +List<Succession.Mem>, ans: Succession.Answer}
  Declines{gone: Nat, ms: +List<Succession.Mem>}
  Drain{said: Forget}

def init() -> Org:
  Org{True{}, False{}, False{}}

# No heir: the organisation is deleted.
def no_heir(m: Maybe<&2, Nat>) -> Bool:
  match m:
    case None{}:
      True{}
    case Some{p}:
      False{}

# A delete that goes ahead when `del` and the organisation exists: it goes,
# and its forget is queued in the same batch. A row already queued stays.
def remove(+live: Bool, billed: Bool, +queued: Bool, +del: Bool) -> Org:
  Org{live && Bool.not(del), billed, (live && del) || queued}

def step(s: Org, e: Ev) -> Org:
  Org{+live, +billed, +queued} = s
  match e:
    case Subscribe{}:
      Org{live, live || billed, queued}
    case OwnerDeletes{}:
      remove(live, billed, queued, True{})
    case HardDelete{gone, ms, ans}:
      remove(live, billed, queued, no_heir(Succession.heir(gone, ms, ans)))
    case Declines{gone, ms}:
      remove(live, billed, queued, no_heir(Succession.heir(gone, ms, Succession.Transfer{})))
    case Drain{said}:
      match said:
        case Cleared{}:
          Bool.pick(Org, Bool.not(live) && queued, Org{live, False{}, False{}}, Org{live, billed, queued})
        case Kept{}:
          Org{live, billed, queued}

def run(es: List<Ev>, s: Org) -> Org:
  match es:
    case Nil{}:
      s
    case e <> rest:
      run(rest, step(s, e))
