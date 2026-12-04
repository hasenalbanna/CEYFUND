//// CeyFund invoice escrow.
//// Flow: the buyer locks the invoice payment at this script with a Datum.
////  - Repay : anyone may spend if the investor receives at least face_value.
////  - Refund: the buyer may take the funds back, but only after the deadline
////            plus a dispute window, so an unclaimed payment is never stuck.

use aiken/collection/list
use aiken/interval.{Finite}
use cardano/address.{Address, VerificationKey}
use cardano/assets.{from_lovelace, lovelace_of}
use cardano/transaction.{NoDatum, Output, OutputReference, Transaction}

/// 30 days in milliseconds
pub const dispute_window: Int = 2_592_000_000

pub type Datum {
  buyer: ByteArray,
  investor: ByteArray,
  face_value: Int,
  deadline: Int,
}

pub type Action {
  Repay
  Refund
}

/// Total lovelace sent to a payment key hash.
pub fn paid_to(outputs: List<Output>, pkh: ByteArray) -> Int {
  list.foldl(
    outputs,
    0,
    fn(o, acc) {
      when o.address.payment_credential is {
        VerificationKey(h) ->
          if h == pkh {
            acc + lovelace_of(o.value)
          } else {
            acc
          }
        _ -> acc
      }
    },
  )
}

/// Refund rule, kept pure so it can be unit tested.
pub fn refund_ok(d: Datum, signers: List<ByteArray>, valid_from: Int) -> Bool {
  list.has(signers, d.buyer) && valid_from > d.deadline + dispute_window
}

validator invoice_escrow {
  spend(
    datum: Option<Datum>,
    redeemer: Action,
    _own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(d) = datum
    when redeemer is {
      Repay -> paid_to(self.outputs, d.investor) >= d.face_value
      Refund ->
        when self.validity_range.lower_bound.bound_type is {
          Finite(t) -> refund_ok(d, self.extra_signatories, t)
          _ -> False
        }
    }
  }
}

// ---------------------------------------------------------------- tests

fn out(pkh: ByteArray, lovelace: Int) -> Output {
  Output {
    address: Address { payment_credential: VerificationKey(pkh), stake_credential: None },
    value: from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

fn sample() -> Datum {
  Datum { buyer: "buyer", investor: "inv", face_value: 1_000_000, deadline: 1_000 }
}

test paid_to_sums_only_matching_outputs() {
  paid_to([out("inv", 600_000), out("sme", 5), out("inv", 400_000)], "inv") == 1_000_000
}

test repay_fails_when_investor_underpaid() {
  paid_to([out("inv", 999_999)], sample().investor) < sample().face_value
}

test refund_needs_buyer_signature() {
  !refund_ok(sample(), ["someone_else"], 1_000 + dispute_window + 1)
}

test refund_blocked_inside_dispute_window() {
  !refund_ok(sample(), ["buyer"], 1_000 + dispute_window)
}

test refund_allowed_after_window() {
  refund_ok(sample(), ["buyer"], 1_000 + dispute_window + 1)
}
