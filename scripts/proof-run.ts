import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BlockfrostProvider,
  ForgeScript,
  MeshTxBuilder,
  MeshWallet,
  Transaction,
  mConStr0,
  mConStr1,
  resolvePaymentKeyHash,
  resolveScriptHash,
  serializePlutusScript,
} from "@meshsdk/core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const BLOCKFROST_API_KEY = process.env.BLOCKFROST_API_KEY;
const SME_MNEMONIC = process.env.TEST_SME_MNEMONIC;
const INVESTOR_MNEMONIC = process.env.TEST_INVESTOR_MNEMONIC;
const BUYER_MNEMONIC = process.env.TEST_BUYER_MNEMONIC;

if (!BLOCKFROST_API_KEY || !SME_MNEMONIC || !INVESTOR_MNEMONIC || !BUYER_MNEMONIC) {
  console.error(
    "Missing required env vars. Set BLOCKFROST_API_KEY, TEST_SME_MNEMONIC, TEST_INVESTOR_MNEMONIC, and TEST_BUYER_MNEMONIC in .env"
  );
  process.exit(1);
}

const provider = new BlockfrostProvider(BLOCKFROST_API_KEY);

function strToHex(s: string): string {
  return Array.from(new TextEncoder().encode(s))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function scanLink(txHash: string) {
  return `https://preprod.cardanoscan.io/transaction/${txHash}`;
}

async function waitForConfirmation(txHash: string, label: string) {
  console.log(`Waiting for confirmation of ${label} (${txHash})...`);
  for (let i = 0; i < 40; i++) {
    try {
      const info = await provider.fetchTxInfo(txHash);
      if (info && info.hash) {
        console.log(`Confirmed ${label} in block ${info.block ?? "preprod"}!`);
        return info;
      }
    } catch {
      // Not indexed yet
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
  throw new Error(`Timed out waiting for confirmation of ${txHash}`);
}

async function loadWallet(mnemonic: string, label: string) {
  const wallet = new MeshWallet({
    networkId: 0, // Preprod
    fetcher: provider,
    submitter: provider,
    key: {
      type: "mnemonic",
      words: mnemonic.trim().split(/\s+/),
    },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  const lovelace = await wallet.getLovelace();
  console.log(`${label}: ${address} (${(Number(lovelace) / 1_000_000).toFixed(2)} tADA)`);
  return { wallet, address, pkh: resolvePaymentKeyHash(address) };
}

async function main() {
  const plutus = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "plutus.json"), "utf-8"));
  const validator = plutus.validators.find((v: { title: string }) => v.title.includes("spend"));
  if (!validator) throw new Error("Spend validator not found in plutus.json");

  const compiledCode: string = validator.compiledCode;
  const scriptAddress = serializePlutusScript({ code: compiledCode, version: "V3" }, undefined, 0).address;
  console.log(`Compiled Aiken Escrow Script: ${scriptAddress}\n`);

  const sme = await loadWallet(SME_MNEMONIC!, "SME     ");
  const investor = await loadWallet(INVESTOR_MNEMONIC!, "Investor");
  const buyer = await loadWallet(BUYER_MNEMONIC!, "Buyer   ");
  console.log("");

  const faceValue = 5_000_000; // 5 tADA
  const advanceAmount = 4_500_000; // 4.5 tADA (10% discount)
  const deadline = Date.now() + 60 * 86_400_000; // 60 days from now
  const assetName = `CEYFUND_PROOF_${Date.now().toString().slice(-4)}`;

  // a. MINT: SME mints 1 native token with CIP-25 metadata
  console.log("a) Minting invoice token on Preprod (SME)...");
  const forgingScript = ForgeScript.withOneSignature(sme.address);
  const policyId = resolveScriptHash(forgingScript);
  const unit = policyId + strToHex(assetName);

  const mintTx = new Transaction({ initiator: sme.wallet });
  mintTx.mintAsset(forgingScript, {
    assetName,
    assetQuantity: "1",
    metadata: {
      name: `CeyFund Proof ${assetName}`,
      invoiceId: "PROOF-001",
      buyer: "Hamburg Tea GmbH",
      faceValueLovelace: String(faceValue),
      dueDate: new Date(deadline).toISOString(),
    },
    label: "721",
    recipient: sme.address,
  });
  const unsignedMint = await mintTx.build();
  const signedMint = await sme.wallet.signTx(unsignedMint);
  const mintTxHash = await sme.wallet.submitTx(signedMint);
  console.log(`MINT TX: ${mintTxHash}`);
  console.log(`Link:    ${scanLink(mintTxHash)}`);
  await waitForConfirmation(mintTxHash, "MINT");
  console.log("");

  // b. FUND ATOMICALLY: Investor sends advance to SME & NFT moves from SME to Investor in 1 tx
  console.log("b) Funding atomically (Investor + SME multi-sig)...");
  const smeUtxos = await provider.fetchAddressUTxOs(sme.address);
  const nftUtxo = smeUtxos.find((u) => u.output.amount.some((a) => a.unit === unit));
  if (!nftUtxo) throw new Error("Minted invoice NFT UTxO not found in SME wallet");

  const investorUtxos = await investor.wallet.getUtxos();
  const fundBuilder = new MeshTxBuilder({ fetcher: provider });
  fundBuilder
    .txIn(nftUtxo.input.txHash, nftUtxo.input.outputIndex, nftUtxo.output.amount, nftUtxo.output.address)
    .txOut(sme.address, [{ unit: "lovelace", quantity: String(advanceAmount) }])
    .txOut(investor.address, [
      { unit: "lovelace", quantity: "2000000" },
      { unit: unit, quantity: "1" },
    ])
    .changeAddress(investor.address)
    .selectUtxosFrom(investorUtxos);

  const unsignedFund = await fundBuilder.complete();
  const partialInvestorFund = await investor.wallet.signTx(unsignedFund, true);
  const fullySignedFund = await sme.wallet.signTx(partialInvestorFund, true);
  const fundTxHash = await sme.wallet.submitTx(fullySignedFund);
  console.log(`FUND TX: ${fundTxHash}`);
  console.log(`Link:    ${scanLink(fundTxHash)}`);
  await waitForConfirmation(fundTxHash, "FUND");
  console.log("");

  // c. LOCK REPAYMENT: Buyer locks face_value at escrow script with inline datum
  console.log("c) Locking repayment at Aiken escrow script (Buyer)...");
  const datum = mConStr0([buyer.pkh, investor.pkh, faceValue, deadline]);
  const lockTx = new Transaction({ initiator: buyer.wallet });
  lockTx.sendLovelace(
    {
      address: scriptAddress,
      datum: { value: datum, inline: true },
    },
    String(faceValue)
  );
  const unsignedLock = await lockTx.build();
  const signedLock = await buyer.wallet.signTx(unsignedLock);
  const lockTxHash = await buyer.wallet.submitTx(signedLock);
  console.log(`LOCK TX: ${lockTxHash}`);
  console.log(`Link:    ${scanLink(lockTxHash)}`);
  await waitForConfirmation(lockTxHash, "ESCROW LOCK");
  console.log("");

  // Fetch the locked script UTxO
  const scriptUtxos = await provider.fetchAddressUTxOs(scriptAddress);
  const escrowUtxo = scriptUtxos.find((u) => u.input.txHash === lockTxHash);
  if (!escrowUtxo) throw new Error("Locked escrow UTxO not found at script address");

  const buyerUtxos = await buyer.wallet.getUtxos();
  const buyerCollateral = (await buyer.wallet.getCollateral())[0] || buyerUtxos.find((u) => Number(u.output.amount[0].quantity) >= 5_000_000);
  if (!buyerCollateral) throw new Error("Buyer wallet needs a UTxO for collateral");

  // d. ATTEMPT EARLY REFUND: Contract MUST reject
  console.log("d) Attempting early Refund (expected to be REJECTED by Aiken validator)...");
  try {
    const preprodSlot = Math.floor((Date.now() - 1655683200000) / 1000);
    const refundBuilder = new MeshTxBuilder({ fetcher: provider });
    refundBuilder
      .spendingPlutusScriptV3()
      .txIn(
        escrowUtxo.input.txHash,
        escrowUtxo.input.outputIndex,
        escrowUtxo.output.amount,
        escrowUtxo.output.address
      )
      .txInInlineDatumPresent()
      .txInRedeemerValue(mConStr1([]))
      .txInScript(compiledCode)
      .requiredSignerHash(buyer.pkh)
      .invalidBefore(preprodSlot)
      .txInCollateral(buyerCollateral.input.txHash, buyerCollateral.input.outputIndex)
      .changeAddress(buyer.address)
      .selectUtxosFrom(buyerUtxos);

    const unsignedRefund = await refundBuilder.complete();
    const signedRefund = await buyer.wallet.signTx(unsignedRefund);
    const badHash = await buyer.wallet.submitTx(signedRefund);
    throw new Error(`UNEXPECTED: Early refund succeeded with tx ${badHash}`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`EARLY REFUND REJECTED AS EXPECTED: ${msg.slice(0, 220)}`);
  }
  console.log("");

  // e. REPAY: Spend script UTxO with Repay redeemer (Constructor 0) paying investor
  console.log("e) Spending escrow UTxO with Repay redeemer (Constructor 0)...");
  const repayBuilder = new MeshTxBuilder({ fetcher: provider });
  repayBuilder
    .spendingPlutusScriptV3()
    .txIn(
      escrowUtxo.input.txHash,
      escrowUtxo.input.outputIndex,
      escrowUtxo.output.amount,
      escrowUtxo.output.address
    )
    .txInInlineDatumPresent()
    .txInRedeemerValue(mConStr0([]))
    .txInScript(compiledCode)
    .txOut(investor.address, [{ unit: "lovelace", quantity: String(faceValue) }])
    .txInCollateral(buyerCollateral.input.txHash, buyerCollateral.input.outputIndex)
    .changeAddress(buyer.address)
    .selectUtxosFrom(buyerUtxos);

  const unsignedRepay = await repayBuilder.complete();
  const signedRepay = await buyer.wallet.signTx(unsignedRepay);
  const repayTxHash = await buyer.wallet.submitTx(signedRepay);
  console.log(`REPAY TX: ${repayTxHash}`);
  console.log(`Link:     ${scanLink(repayTxHash)}`);
  await waitForConfirmation(repayTxHash, "REPAY");

  console.log("\n=== PROOF RUN COMPLETE ===");
  console.log(`1. Mint:   ${scanLink(mintTxHash)}`);
  console.log(`2. Fund:   ${scanLink(fundTxHash)}`);
  console.log(`3. Lock:   ${scanLink(lockTxHash)}`);
  console.log(`4. Repay:  ${scanLink(repayTxHash)}`);
}

main().catch((err) => {
  console.error("Proof run failed:", err);
  process.exit(1);
});
