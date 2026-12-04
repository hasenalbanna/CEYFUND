// NOTE: These wallets are for Cardano Preprod testnet only — never send real ADA/funds to them.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MeshWallet } from "@meshsdk/core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const GITIGNORE_PATH = path.join(ROOT_DIR, ".gitignore");
const ENV_PATH = path.join(ROOT_DIR, ".env");

// 1. Refuse to run if .env is not listed in .gitignore
if (!fs.existsSync(GITIGNORE_PATH)) {
  console.error("Refusing to run: .gitignore not found.");
  process.exit(1);
}
const gitignoreLines = fs
  .readFileSync(GITIGNORE_PATH, "utf-8")
  .split(/\r?\n/)
  .map((l) => l.trim());
if (!gitignoreLines.includes(".env")) {
  console.error("Refusing to run: '.env' is not listed in .gitignore.");
  process.exit(1);
}

async function generatePreprodWallet() {
  const words = MeshWallet.brew() as string[];
  const wallet = new MeshWallet({
    networkId: 0, // Preprod testnet
    key: {
      type: "mnemonic",
      words,
    },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  if (!address.startsWith("addr_test1")) {
    throw new Error(`Expected Preprod address (addr_test1...), got: ${address}`);
  }
  return {
    mnemonic: words.join(" "),
    address,
  };
}

function upsertEnvKeys(filePath: string, updates: Record<string, string>) {
  const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf-8") : "";
  const lines = existing ? existing.split(/\r?\n/) : [];
  const remaining = new Map(Object.entries(updates));

  const nextLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) return line;
    const key = line.slice(0, eqIdx).trim();
    if (remaining.has(key)) {
      const val = remaining.get(key)!;
      remaining.delete(key);
      return `${key}=${val}`;
    }
    return line;
  });

  if (nextLines.length > 0 && nextLines[nextLines.length - 1] !== "") {
    nextLines.push("");
  }
  for (const [key, val] of remaining.entries()) {
    nextLines.push(`${key}=${val}`);
  }

  fs.writeFileSync(filePath, nextLines.join("\n").replace(/\n+$/, "\n"), "utf-8");
}

async function main() {
  const sme = await generatePreprodWallet();
  const investor = await generatePreprodWallet();
  const buyer = await generatePreprodWallet();

  upsertEnvKeys(ENV_PATH, {
    TEST_SME_MNEMONIC: sme.mnemonic,
    TEST_INVESTOR_MNEMONIC: investor.mnemonic,
    TEST_BUYER_MNEMONIC: buyer.mnemonic,
  });

  console.log("Generated 3 Preprod-only test wallets (mnemonics saved to .env):");
  console.log(`SME:      ${sme.address}`);
  console.log(`Investor: ${investor.address}`);
  console.log(`Buyer:    ${buyer.address}`);
}

main().catch((err) => {
  console.error("Failed to generate wallets:", err);
  process.exit(1);
});
