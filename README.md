# CeyFund escrow (Aiken)

Get paid today, not in 90 days. Tokenised invoice financing for Sri Lankan SMEs on Cardano.

## Run
    aiken check      # run the unit tests
    aiken build      # writes plutus.json (the compiled validator)

## Testnet steps (preprod)
1. Fund a Lace wallet with test ADA from the Cardano faucet.
2. Take the script address from `plutus.json`.
3. Lock the buyer payment with an inline Datum {buyer, investor, face_value, deadline}.
4. Spend with redeemer Repay (constructor 0) or Refund (constructor 1) using Mesh or Lucid.

## Status
Written without compiling in this environment. Run `aiken check` first and fix any
stdlib version differences. Not audited.
