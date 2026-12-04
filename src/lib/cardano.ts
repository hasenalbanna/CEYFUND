import {
  BrowserWallet,
  ForgeScript,
  MeshTxBuilder,
  Transaction,
  mConStr0,
  mConStr1,
  resolvePaymentKeyHash,
  resolveScriptHash,
} from "@meshsdk/core";
import type { UTxO } from "@meshsdk/core";
import { Invoice } from "../types";

export interface ConnectedWalletInfo {
  id: string;
  name: string;
  address: string;
  pkh: string;
  tAdaBalance: number;
  wallet: BrowserWallet;
}

export interface CardanoConfig {
  network: string;
  hasBlockfrost: boolean;
  scriptAddress: string | null;
  scriptHash: string | null;
  compiledCode: string | null;
}

export function getInstalledCip30Wallets() {
  return BrowserWallet.getInstalledWallets();
}

export async function connectCip30Wallet(walletId = "lace"): Promise<ConnectedWalletInfo> {
  const installed = BrowserWallet.getInstalledWallets();
  if (installed.length === 0) {
    throw new Error("No CIP-30 wallet extension found (install Lace, Eternl, or Nami on Preprod).");
  }
  const target = installed.find((w) => w.id.toLowerCase() === walletId.toLowerCase()) || installed[0];
  const wallet = await BrowserWallet.enable(target.id);
  const address = await wallet.getChangeAddress();
  const pkh = resolvePaymentKeyHash(address);
  const lovelace = await wallet.getLovelace();
  const tAdaBalance = Number((Number(lovelace) / 1_000_000).toFixed(2));
  return {
    id: target.id,
    name: target.name,
    address,
    pkh,
    tAdaBalance,
    wallet,
  };
}

async function fetchAddressUtxos(address: string): Promise<UTxO[]> {
  const res = await fetch(`/api/cardano/utxos/${encodeURIComponent(address)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to fetch UTxOs from Blockfrost");
  return data.utxos || [];
}

function createProxyFetcher() {
  return {
    fetchAddressUTxOs: fetchAddressUtxos,
    fetchProtocolParameters: async () => {
      const res = await fetch("/api/cardano/protocol-params");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to fetch protocol parameters");
      return data.params;
    },
  };
}

function strToHex(s: string): string {
  return Array.from(new TextEncoder().encode(s))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// 1. MINT: SME mints 1 native token for the invoice with CIP-25 metadata; token stays in SME wallet
export async function mintInvoiceOnPreprod(wallet: BrowserWallet, inv: Invoice) {
  const smeAddress = await wallet.getChangeAddress();
  const smePkh = resolvePaymentKeyHash(smeAddress);
  const forgingScript = ForgeScript.withOneSignature(smeAddress);
  const policyId = resolveScriptHash(forgingScript);
  const assetName = inv.assetName;
  const assetNameHex = strToHex(assetName);
  const unit = policyId + assetNameHex;

  const tx = new Transaction({ initiator: wallet });
  tx.mintAsset(forgingScript, {
    assetName,
    assetQuantity: "1",
    metadata: {
      name: `CeyFund ${inv.id}`,
      invoiceId: inv.id,
      sme: inv.sme,
      buyer: inv.buyer,
      faceValueLovelace: String(inv.datum.face_value),
      dueDate: new Date(inv.datum.deadline).toISOString(),
    },
    label: "721",
    recipient: smeAddress,
  });

  const unsignedTx = await tx.build();
  const signedTx = await wallet.signTx(unsignedTx);
  const txHash = await wallet.submitTx(signedTx);

  return { txHash, policyId, unit, smeAddress, smePkh };
}

// 2A. FUND (Investor partial-sign): ONE tx sending advance to SME & moving NFT from SME to Investor
export async function buildAndPartialSignFund(wallet: BrowserWallet, inv: Invoice) {
  if (!inv.smeAddress || !inv.unit) {
    throw new Error("Invoice must have on-chain smeAddress and token unit (mint in Real mode first).");
  }
  const investorAddress = await wallet.getChangeAddress();
  const investorPkh = resolvePaymentKeyHash(investorAddress);
  const investorUtxos = await wallet.getUtxos();
  const smeUtxos = await fetchAddressUtxos(inv.smeAddress);
  const nftUtxo = smeUtxos.find((u) => u.output.amount.some((a) => a.unit === inv.unit));
  if (!nftUtxo) {
    throw new Error(`Invoice NFT (${inv.assetName}) not found in SME wallet UTxOs.`);
  }

  const advanceLovelace = Math.round(inv.datum.face_value * (1 - inv.discountPct / 100));
  const fetcher = createProxyFetcher();
  const txBuilder = new MeshTxBuilder({ fetcher: fetcher as never });

  // Spend SME UTxO containing the invoice NFT + Investor UTxOs for advance payment
  txBuilder
    .txIn(nftUtxo.input.txHash, nftUtxo.input.outputIndex, nftUtxo.output.amount, nftUtxo.output.address)
    .txOut(inv.smeAddress, [{ unit: "lovelace", quantity: String(advanceLovelace) }])
    .txOut(investorAddress, [
      { unit: "lovelace", quantity: "2000000" },
      { unit: inv.unit, quantity: "1" },
    ])
    .changeAddress(investorAddress)
    .selectUtxosFrom(investorUtxos);

  const unsignedTx = await txBuilder.complete();
  const pendingFundTx = await wallet.signTx(unsignedTx, true);
  return { pendingFundTx, investorAddress, investorPkh };
}

// 2B. FUND (SME co-sign & submit)
export async function cosignAndSubmitFund(wallet: BrowserWallet, pendingFundTx: string) {
  const fullySigned = await wallet.signTx(pendingFundTx, true);
  const txHash = await wallet.submitTx(fullySigned);
  return { txHash };
}

// 3A. REPAY Step 1: Buyer locks face_value at compiled Aiken script address with exact inline Datum
export async function lockRepaymentAtEscrow(wallet: BrowserWallet, inv: Invoice, scriptAddress: string) {
  const buyerAddress = await wallet.getChangeAddress();
  const buyerPkh = resolvePaymentKeyHash(buyerAddress);

  const datum = mConStr0([
    buyerPkh,
    inv.datum.investor,
    inv.datum.face_value,
    inv.datum.deadline,
  ]);

  const tx = new Transaction({ initiator: wallet });
  tx.sendLovelace(
    {
      address: scriptAddress,
      datum: { value: datum, inline: true },
    },
    String(inv.datum.face_value)
  );

  const unsignedTx = await tx.build();
  const signedTx = await wallet.signTx(unsignedTx);
  const txHash = await wallet.submitTx(signedTx);
  return { txHash, buyerPkh };
}

// 3B. REPAY Step 2: Anyone spends the script UTxO with Repay redeemer (Constructor 0) paying investor
export async function spendEscrowRepay(
  wallet: BrowserWallet,
  inv: Invoice,
  scriptAddress: string,
  compiledCode: string
) {
  if (!inv.escrowTxHash || !inv.investorAddress) {
    throw new Error("Missing escrowTxHash or investorAddress for on-chain Repay.");
  }
  const changeAddress = await wallet.getChangeAddress();
  const utxos = await wallet.getUtxos();
  const collateral = await wallet.getCollateral();
  if (!collateral.length) throw new Error("No collateral UTxO set in wallet (enable collateral in Lace).");

  const scriptUtxos = await fetchAddressUtxos(scriptAddress);
  const targetUtxo = scriptUtxos.find((u) => u.input.txHash === inv.escrowTxHash);
  if (!targetUtxo) throw new Error("Escrow UTxO not found at script address (already spent or unconfirmed).");

  const fetcher = createProxyFetcher();
  const txBuilder = new MeshTxBuilder({ fetcher: fetcher as never });

  txBuilder
    .spendingPlutusScriptV3()
    .txIn(
      targetUtxo.input.txHash,
      targetUtxo.input.outputIndex,
      targetUtxo.output.amount,
      targetUtxo.output.address
    )
    .txInInlineDatumPresent()
    .txInRedeemerValue(mConStr0([]))
    .txInScript(compiledCode)
    .txOut(inv.investorAddress, [{ unit: "lovelace", quantity: String(inv.datum.face_value) }])
    .txInCollateral(collateral[0].input.txHash, collateral[0].input.outputIndex)
    .changeAddress(changeAddress)
    .selectUtxosFrom(utxos);

  const unsignedTx = await txBuilder.complete();
  const signedTx = await wallet.signTx(unsignedTx);
  const txHash = await wallet.submitTx(signedTx);
  return { txHash };
}

// 4. REFUND: Buyer spends script UTxO with Refund redeemer (Constructor 1) after deadline + dispute_window
export async function spendEscrowRefund(
  wallet: BrowserWallet,
  inv: Invoice,
  scriptAddress: string,
  compiledCode: string
) {
  if (!inv.escrowTxHash) throw new Error("Missing escrowTxHash for on-chain Refund.");
  const buyerAddress = await wallet.getChangeAddress();
  const buyerPkh = resolvePaymentKeyHash(buyerAddress);
  const utxos = await wallet.getUtxos();
  const collateral = await wallet.getCollateral();
  if (!collateral.length) throw new Error("No collateral UTxO set in wallet.");

  const scriptUtxos = await fetchAddressUtxos(scriptAddress);
  const targetUtxo = scriptUtxos.find((u) => u.input.txHash === inv.escrowTxHash);
  if (!targetUtxo) throw new Error("Escrow UTxO not found at script address.");

  const fetcher = createProxyFetcher();
  const txBuilder = new MeshTxBuilder({ fetcher: fetcher as never });

  // Preprod Shelley start + slot conversion for validity_range lower_bound
  const preprodSlot = Math.floor((Date.now() - 1655683200000) / 1000);

  txBuilder
    .spendingPlutusScriptV3()
    .txIn(
      targetUtxo.input.txHash,
      targetUtxo.input.outputIndex,
      targetUtxo.output.amount,
      targetUtxo.output.address
    )
    .txInInlineDatumPresent()
    .txInRedeemerValue(mConStr1([]))
    .txInScript(compiledCode)
    .requiredSignerHash(buyerPkh)
    .invalidBefore(preprodSlot)
    .txInCollateral(collateral[0].input.txHash, collateral[0].input.outputIndex)
    .changeAddress(buyerAddress)
    .selectUtxosFrom(utxos);

  const unsignedTx = await txBuilder.complete();
  const signedTx = await wallet.signTx(unsignedTx);
  const txHash = await wallet.submitTx(signedTx);
  return { txHash };
}
