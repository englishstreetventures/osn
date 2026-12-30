# The proofs: one def for each law in LAWS.bend, each a theorem of
# tools/bend/amount_proof.bend or a lemma of proof_package.bend. `bend
# PROOF.bend` checks every one and prints ALL PROOFS CHECK, or SOME PROOFS FAIL
# while any law is open or false.

import Base
import ../../../../tools/bend/kit.bend as K
import ../../../../tools/bend/amount.bend as A
import ../../../../tools/bend/amount_spec.bend as Typed
import ../../../../tools/bend/amount_proof.bend as P
import ./LAWS.bend as Laws
import ./proof_package.bend as PP
import ./proof_saving.bend as PS

def Laws.typed_price_stored_exactly(limit, decimals, t, minor, taken):
  P.exact(limit, decimals, t, minor, taken)

def Laws.plain_price_taken(limit, decimals, p, digit, fine, low):
  P.taken(limit, decimals, p, digit, fine, low)

def Laws.extra_decimals_refused(limit, decimals, p, digit, extra):
  P.too_fine(limit, decimals, p, digit, extra)

def Laws.over_limit_refused(limit, decimals, p, digit, fine, high):
  P.too_high(limit, decimals, p, digit, fine, high)

def Laws.same_text_same_number(t, limit, decimals, minor, other_limit, other_decimals, other_minor, taken, other_taken):
  P.same_number(t, limit, decimals, minor, other_limit, other_decimals, other_minor, taken, other_taken)

def Laws.shown_price_reads_back(limit, decimals, minor, low):
  P.shown_reads_back(limit, decimals, minor, low)

def Laws.printed_price_reads_back(limit, decimals, minor, low):
  P.printed_reads_back(limit, decimals, minor, low)

def Laws.printed_with_its_decimals(decimals, minor):
  P.printed_decimals(decimals, minor)

def written_eq(+decimals: Nat, +minor: Nat)
  -> {(Typed.written_in_digits(A.shown(decimals, minor)) && Typed.written_in_digits(A.printed(decimals, minor))) == True{} : Bool}:
  K.to_eq(Typed.written_in_digits(A.shown(decimals, minor)) && Typed.written_in_digits(A.printed(decimals, minor)),
    K.and_intro(Typed.written_in_digits(A.shown(decimals, minor)), Typed.written_in_digits(A.printed(decimals, minor)),
      P.shown_written(decimals, minor), P.printed_written(decimals, minor)))

def Laws.written_in_digits(decimals, minor):
  written_eq(decimals, minor)

def Laws.no_two_prices_shown_alike(decimals, m, n, alike):
  P.shown_apart(decimals, m, n, alike)

def Laws.no_two_prices_printed_alike(decimals, m, n, alike):
  P.printed_apart(decimals, m, n, alike)

def Laws.untouched_form_changes_no_price(limit, table, region, saved, sent, save):
  PP.untouched_sent(limit, table, region, saved, sent, save)

def Laws.untouched_form_saves(limit, table, region, saved, one, low):
  PP.untouched_saves(limit, table, region, saved, one, low)

def Laws.other_currency_asked_for_again(limit, table, region, saved, two):
  PP.untouched_refused(limit, table, region, saved, two)

def Laws.answered_save_stores_the_form(shown, known, stored, sure):
  PS.sure_kept(shown, known, stored, sure)

def Laws.unsure_save_sends(shown):
  {==}

def Laws.save_left_out_changes_no_price(shown, known, stored, left_out):
  PS.unsent_kept(shown, known, stored, left_out)
