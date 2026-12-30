# The proofs: one def for each law in LAWS.bend, each a theorem of
# proof_gift.bend, proof_stripe.bend or proof_refund.bend. `bend PROOF.bend`
# checks every one and prints ALL PROOFS CHECK, or SOME PROOFS FAIL while any
# law is open or false.

import Base
import ./LAWS.bend as Laws
import ./proof_stripe.bend as PS
import ./proof_refund.bend as PF
import ./proof_gift.bend as PG

def Laws.typed_exactly(least, most, iso, stripe, p, digit, fine):
  PG.exactly(least, most, iso, stripe, p, digit, fine)

def Laws.typed_finer_rounds_half_up(least, most, iso, stripe, p, j, digit, small, finer):
  PG.finer(least, most, iso, stripe, p, j, digit, small, finer)

def Laws.only_plain_amounts_sent(least, most, iso, stripe, t, gift, given):
  PG.sent_plain(least, most, iso, stripe, t, gift, given)

def Laws.only_within_limits_sent(least, most, iso, stripe, t, row, shown, figure, given):
  PG.every_within(least, most, iso, stripe, t, row, shown, figure, given)

def Laws.shown_is_the_row(least, most, iso, stripe, t, row, shown, figure, given):
  PG.every_shown(least, most, iso, stripe, t, row, shown, figure, given)

def Laws.stripe_charges_the_row(least, most, iso, stripe, t, row, shown, figure, given):
  PG.every_charged(least, most, iso, stripe, t, row, shown, figure, given)

def Laws.paid_is_the_row(least, most, iso, stripe, t, row, shown, figure, given):
  PG.every_paid(least, most, iso, stripe, t, row, shown, figure, given)

def Laws.stripe_figure_is_the_same_money(iso, stripe, figure, minor, said):
  PS.read_same(iso, stripe, figure, minor, said)

def Laws.refund_within_the_gift(notices, row, iso, stripe):
  PF.within_gift(notices, row, iso, stripe)

def Laws.refund_never_falls(earlier, later, row, iso, stripe):
  PF.never_falls(earlier, later, row, iso, stripe)

def Laws.refund_never_short(earlier, figure, later, row, iso, stripe, minor, said, within):
  PF.never_short(earlier, figure, later, row, iso, stripe, minor, said, within)

def Laws.refund_never_over_stripe(notices, row, iso, stripe, x, stated):
  PF.never_over_stripe(notices, row, iso, stripe, x, stated)
