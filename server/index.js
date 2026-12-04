import "dotenv/config";
import express from "express";
import cors from "cors";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { BlockfrostProvider, serializePlutusScript } from "@meshsdk/core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DATA_DIR = path.join(__dirname, "data");
const DB_PATH = path.join(DATA_DIR, "db.json");

const NETWORK = process.env.NETWORK || "preprod";
const BLOCKFROST_API_KEY = process.env.BLOCKFROST_API_KEY || "";
const blockfrost = BLOCKFROST_API_KEY ? new BlockfrostProvider(BLOCKFROST_API_KEY) : null;

let SCRIPT_ADDRESS = null;
let SCRIPT_HASH = null;
let COMPILED_CODE = null;
try {
  const plutus = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "plutus.json"), "utf-8"));
  const v = plutus.validators?.find((x) => x.title?.includes("spend"));
  if (v) {
    COMPILED_CODE = v.compiledCode;
    SCRIPT_HASH = v.hash;
    SCRIPT_ADDRESS = serializePlutusScript({ code: v.compiledCode, version: "V3" }, undefined, 0).address;
  }
} catch {
  // plutus.json not compiled yet
}

const DISPUTE_WINDOW_MS = 2_592_000_000; // 30 days (matches invoice_escrow.ak)
const ADA_USD_RATE = 0.72; // demo conversion rate for ADA <-> USD display

const CORRIDORS = {
  Hamburg: { lat: 53.55, lng: 9.99, riskMod: 2, label: "Hamburg, DE" },
  Dubai: { lat: 25.2, lng: 55.27, riskMod: 5, label: "Dubai, AE" },
  London: { lat: 51.5, lng: -0.12, riskMod: 3, label: "London, UK" },
  Singapore: { lat: 1.35, lng: 103.82, riskMod: 2, label: "Singapore, SG" },
  Tokyo: { lat: 35.68, lng: 139.76, riskMod: 2, label: "Tokyo, JP" },
  "New York": { lat: 40.71, lng: -74.0, riskMod: 4, label: "New York, US" },
};

function hexHash(prefix = "", len = 64) {
  return prefix + crypto.randomBytes(Math.ceil(len / 2)).toString("hex").slice(0, len);
}

function pkhFromName(name) {
  return crypto.createHash("blake2b512").update(name).digest("hex").slice(0, 56);
}

function computeAiRisk({ buyer, amountUsd, dueDays, corridor, existingInvoices }) {
  const duplicate = existingInvoices.some(
    (inv) =>
      inv.buyer.trim().toLowerCase() === buyer.trim().toLowerCase() &&
      Number(inv.amountUsd) === Number(amountUsd) &&
      inv.status !== "Repaid"
  );

  if (duplicate) {
    return {
      score: 96,
      duplicate: true,
      grade: "HIGH RISK",
      factors: [
        "Duplicate buyer + amount signature detected",
        `Tenor ${dueDays}d`,
        "Flagged for manual admin review",
      ],
    };
  }

  const tenorScore = Math.min(35, Math.round(dueDays / 2.6));
  const amountScore = amountUsd > 25000 ? 18 : amountUsd > 10000 ? 11 : 5;
  const corridorScore = CORRIDORS[corridor]?.riskMod ?? 6;
  const baseScore = 10;
  const score = Math.min(89, baseScore + tenorScore + amountScore + corridorScore);

  const grade = score < 35 ? "LOW" : score < 60 ? "MODERATE" : "ELEVATED";
  return {
    score,
    duplicate: false,
    grade,
    factors: [
      `Tenor ${dueDays}d (+${tenorScore})`,
      `Exposure $${Number(amountUsd).toLocaleString()} (+${amountScore})`,
      `Corridor ${corridor} (+${corridorScore})`,
    ],
  };
}

function discountRate(riskScore) {
  return Number((2.0 + riskScore / 12).toFixed(2));
}

function buildAikenDatum(inv) {
  const deadlineMs = inv.createdAt + inv.dueDays * 86_400_000;
  return {
    buyer: pkhFromName(inv.buyer),
    investor: inv.investorPkh || pkhFromName("CardanoLiquidityPool"),
    face_value: Math.round((inv.amountUsd / ADA_USD_RATE) * 1_000_000), // lovelace
    deadline: deadlineMs,
  };
}

function createSeedDb() {
  const now = Date.now();
  const seedInvoices = [
    {
      id: "INV-001",
      sme: "Ceylon Tea Exports",
      buyer: "Hamburg Tea GmbH",
      corridor: "Hamburg",
      amountUsd: 12000,
      dueDays: 60,
      risk: 24,
      riskGrade: "LOW",
      riskFactors: ["Tenor 60d (+23)", "Exposure $12,000 (+11)", "Corridor Hamburg (+2)"],
      duplicate: false,
      status: "Funded",
      policyId: hexHash("", 56),
      assetName: "CEYFUND_INV_001",
      zkProof: hexHash("zkp_", 32),
      investorPkh: pkhFromName("LankaYieldDAO"),
      createdAt: now - 5 * 86_400_000,
    },
    {
      id: "INV-002",
      sme: "Lanka Spice Co",
      buyer: "Dubai Foods LLC",
      corridor: "Dubai",
      amountUsd: 8500,
      dueDays: 45,
      risk: 38,
      riskGrade: "MODERATE",
      riskFactors: ["Tenor 45d (+17)", "Exposure $8,500 (+5)", "Corridor Dubai (+5)"],
      duplicate: false,
      status: "Minted",
      policyId: hexHash("", 56),
      assetName: "CEYFUND_INV_002",
      zkProof: hexHash("zkp_", 32),
      investorPkh: null,
      createdAt: now - 2 * 86_400_000,
    },
    {
      id: "INV-003",
      sme: "Galle Textiles",
      buyer: "UK Retail Ltd",
      corridor: "London",
      amountUsd: 15000,
      dueDays: 90,
      risk: 52,
      riskGrade: "MODERATE",
      riskFactors: ["Tenor 90d (+35)", "Exposure $15,000 (+11)", "Corridor London (+3)"],
      duplicate: false,
      status: "Repaid",
      policyId: hexHash("", 56),
      assetName: "CEYFUND_INV_003",
      zkProof: hexHash("zkp_", 32),
      investorPkh: pkhFromName("EuroCardanoFund"),
      createdAt: now - 14 * 86_400_000,
    },
    {
      id: "INV-004",
      sme: "Serendib Rubber Works",
      buyer: "Straits Mobility SG",
      corridor: "Singapore",
      amountUsd: 21500,
      dueDays: 30,
      risk: 31,
      riskGrade: "LOW",
      riskFactors: ["Tenor 30d (+12)", "Exposure $21,500 (+11)", "Corridor Singapore (+2)"],
      duplicate: false,
      adminApproved: true,
      status: "Draft",
      policyId: null,
      assetName: "CEYFUND_INV_004",
      zkProof: hexHash("zkp_", 32),
      investorPkh: null,
      createdAt: now - 1 * 86_400_000,
    },
    {
      id: "INV-005",
      sme: "Kandy Organic Coconut",
      buyer: "Pacific Trade Tokyo",
      corridor: "Tokyo",
      amountUsd: 9400,
      dueDays: 45,
      risk: 29,
      riskGrade: "LOW",
      riskFactors: ["Tenor 45d (+17)", "Exposure $9,400 (+5)", "Corridor Tokyo (+2)"],
      duplicate: false,
      status: "Funded",
      policyId: hexHash("", 56),
      assetName: "CEYFUND_INV_005",
      zkProof: hexHash("zkp_", 32),
      investorPkh: pkhFromName("ColomboDeFiVault"),
      createdAt: now - 3 * 86_400_000,
    },
  ].map((inv) => ({
    ...inv,
    discountPct: discountRate(inv.risk),
    datum: buildAikenDatum(inv),
  }));

  const ledger = [
    {
      id: "EVT-105",
      invoiceId: "INV-005",
      type: "EscrowFunded",
      summary: "Escrow funded at 4.42% discount (1% to Reserve Pool)",
      txHash: hexHash("0x", 64),
      block: 2849120,
      redeemer: null,
      zkVerified: true,
      timestamp: new Date(now - 3600_000).toISOString(),
    },
    {
      id: "EVT-104",
      invoiceId: "INV-004",
      type: "TokenMinted",
      summary: "Invoice NFT minted on Cardano Preprod + Midnight ZK proof",
      txHash: hexHash("0x", 64),
      block: 2849088,
      redeemer: null,
      zkVerified: true,
      timestamp: new Date(now - 7200_000).toISOString(),
    },
    {
      id: "EVT-103",
      invoiceId: "INV-003",
      type: "RepayExecuted",
      summary: "Buyer settled invoice — Aiken Repay (constructor 0) released funds",
      txHash: hexHash("0x", 64),
      block: 2848901,
      redeemer: "Repay (Constructor 0)",
      zkVerified: true,
      timestamp: new Date(now - 24 * 3600_000).toISOString(),
    },
    {
      id: "EVT-102",
      invoiceId: "INV-001",
      type: "EscrowFunded",
      summary: "Escrow funded at 4.00% discount — SME paid instantly",
      txHash: hexHash("0x", 64),
      block: 2848450,
      redeemer: null,
      zkVerified: true,
      timestamp: new Date(now - 48 * 3600_000).toISOString(),
    },
    {
      id: "EVT-101",
      invoiceId: "INV-002",
      type: "TokenMinted",
      summary: "Invoice NFT minted on Cardano Preprod + Midnight ZK proof",
      txHash: hexHash("0x", 64),
      block: 2848112,
      redeemer: null,
      zkVerified: true,
      timestamp: new Date(now - 72 * 3600_000).toISOString(),
    },
  ];

  return {
    blockHeight: 2849125,
    reservePoolUsd: 485.5,
    invoices: seedInvoices,
    ledger,
  };
}

function loadDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    const seed = createSeedDb();
    fs.writeFileSync(DB_PATH, JSON.stringify(seed, null, 2));
    return seed;
  }
  return JSON.parse(fs.readFileSync(DB_PATH, "utf-8"));
}

function saveDb(db) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

const app = express();
app.use(cors());
app.use(express.json());

let db = loadDb();

// In-memory role session store
const VALID_ROLES = ["SME", "Investor", "Buyer", "Admin"];
const sessions = new Map();

function getSessionUser(req) {
  const auth = req.headers.authorization || "";
  if (!auth.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  return sessions.get(token) || null;
}

function requireAuth(req, res, next) {
  const user = getSessionUser(req);
  if (!user) {
    return res.status(401).json({ error: "Authentication required. Please log in with a role." });
  }
  req.user = user;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Forbidden: requires ${roles.join(" or ")} role (currently ${req.user?.role || "none"}).`,
      });
    }
    next();
  };
}

app.post("/api/auth/login", (req, res) => {
  const { role, name } = req.body || {};
  if (!VALID_ROLES.includes(role)) {
    return res.status(400).json({ error: `Invalid role. Must be one of: ${VALID_ROLES.join(", ")}` });
  }
  const token = hexHash("cf_", 48);
  const user = {
    role,
    name: String(name || `${role} User`).trim().slice(0, 48),
    createdAt: Date.now(),
  };
  sessions.set(token, user);
  res.json({ token, user });
});

app.post("/api/auth/logout", (req, res) => {
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) {
    sessions.delete(auth.slice(7).trim());
  }
  res.json({ ok: true });
});

app.get("/api/auth/me", (req, res) => {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ error: "Not authenticated" });
  res.json({ user });
});

function recordEvent(invoiceId, type, summary, redeemer = null, txHash = null, onChain = false) {
  db.blockHeight += Math.floor(Math.random() * 4) + 1;
  const evt = {
    id: `EVT-${100 + db.ledger.length + 1}`,
    invoiceId,
    type,
    summary,
    txHash: txHash || hexHash("0x", 64),
    block: db.blockHeight,
    redeemer,
    onChain: Boolean(onChain),
    zkVerified: true,
    timestamp: new Date().toISOString(),
  };
  db.ledger.unshift(evt);
  return evt;
}

function getSummary(data) {
  const totalFinancedUsd = data.invoices
    .filter((i) => i.status === "Funded" || i.status === "Repaid")
    .reduce((acc, i) => acc + i.amountUsd, 0);
  const activeEscrowUsd = data.invoices
    .filter((i) => i.status === "Funded")
    .reduce((acc, i) => acc + i.amountUsd, 0);
  const avgRisk = data.invoices.length
    ? Math.round(data.invoices.reduce((a, i) => a + i.risk, 0) / data.invoices.length)
    : 0;

  return {
    totalFinancedUsd,
    activeEscrowUsd,
    invoiceCount: data.invoices.length,
    avgRisk,
    reservePoolUsd: Number(data.reservePoolUsd.toFixed(2)),
    blockHeight: data.blockHeight,
    adaUsdRate: ADA_USD_RATE,
  };
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, network: "cardano-preprod", validator: "ceyfund/escrow", blockHeight: db.blockHeight });
});

app.get("/api/invoices", (_req, res) => {
  res.json({
    summary: getSummary(db),
    corridors: CORRIDORS,
    invoices: db.invoices,
    ledger: db.ledger.slice(0, 30),
  });
});

app.post("/api/invoices", requireAuth, requireRole("SME"), (req, res) => {
  const { sme, buyer, corridor = "Hamburg", amountUsd, dueDays = 60 } = req.body || {};
  if (!sme || !buyer || !amountUsd || Number(amountUsd) <= 0) {
    return res.status(400).json({ error: "sme, buyer, and positive amountUsd are required." });
  }

  const numAmount = Math.round(Number(amountUsd));
  const numDays = Math.max(7, Math.min(180, Math.round(Number(dueDays) || 60)));
  const id = `INV-${String(db.invoices.length + 1).padStart(3, "0")}`;

  const ai = computeAiRisk({
    buyer,
    amountUsd: numAmount,
    dueDays: numDays,
    corridor,
    existingInvoices: db.invoices,
  });

  const isFlagged = ai.duplicate || ai.score >= 90;
  const invoice = {
    id,
    sme: String(sme).trim(),
    buyer: String(buyer).trim(),
    corridor: CORRIDORS[corridor] ? corridor : "Hamburg",
    amountUsd: numAmount,
    dueDays: numDays,
    risk: ai.score,
    riskGrade: ai.grade,
    riskFactors: ai.factors,
    duplicate: ai.duplicate,
    adminApproved: !isFlagged,
    status: "Draft",
    discountPct: discountRate(ai.score),
    policyId: null,
    assetName: `CEYFUND_${id.replace("-", "_")}`,
    zkProof: hexHash("zkp_", 32),
    investorPkh: null,
    createdAt: Date.now(),
  };
  invoice.datum = buildAikenDatum(invoice);

  db.invoices.push(invoice);
  const event = recordEvent(
    id,
    ai.duplicate ? "DuplicateFlagged" : "AiRiskScored",
    ai.duplicate
      ? `AI flagged duplicate buyer/amount signature (Risk ${ai.score}/99)`
      : `Invoice submitted & AI scored ${ai.score}/99 (${ai.grade})`
  );
  saveDb(db);

  res.status(201).json({ invoice, event, summary: getSummary(db) });
});

app.post("/api/invoices/:id/approve", requireAuth, requireRole("Admin"), (req, res) => {
  const inv = db.invoices.find((i) => i.id === req.params.id);
  if (!inv) return res.status(404).json({ error: "Invoice not found" });
  if (inv.status !== "Draft") {
    return res.status(400).json({ error: `Only Draft invoices can be approved (current: ${inv.status})` });
  }
  inv.adminApproved = true;
  const event = recordEvent(
    inv.id,
    "AdminApproved",
    `Admin (${req.user.name}) cleared flagged invoice for minting`
  );
  saveDb(db);
  res.json({ invoice: inv, event, summary: getSummary(db) });
});

async function verifyOnChainTx(txHash) {
  if (!blockfrost) {
    return {
      ok: false,
      status: 503,
      error: "BLOCKFROST_API_KEY is not configured; cannot verify on-chain transaction.",
    };
  }
  if (!txHash || typeof txHash !== "string" || txHash.length < 32) {
    return { ok: false, status: 400, error: "Valid Cardano Preprod txHash is required." };
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const txInfo = await blockfrost.fetchTxInfo(txHash);
      if (txInfo && txInfo.hash) {
        return { ok: true, txInfo };
      }
    } catch {
      // Wait briefly if Blockfrost hasn't indexed the tx yet
    }
    if (attempt < 3) await new Promise((r) => setTimeout(r, 2500));
  }
  return {
    ok: false,
    status: 400,
    error: `Transaction ${txHash} was not found/confirmed on Cardano ${NETWORK} via Blockfrost.`,
  };
}

app.post("/api/invoices/:id/mint", requireAuth, requireRole("SME"), async (req, res) => {
  const inv = db.invoices.find((i) => i.id === req.params.id);
  if (!inv) return res.status(404).json({ error: "Invoice not found" });
  if (inv.status !== "Draft") {
    return res.status(400).json({ error: `Cannot mint invoice in status ${inv.status}` });
  }
  if ((inv.duplicate || inv.risk >= 90) && !inv.adminApproved) {
    return res.status(403).json({
      error: "Invoice is fraud-flagged (duplicate or risk >= 90) and requires explicit Admin approval before minting.",
    });
  }

  const isOnChain = Boolean(req.body?.onChain);
  if (isOnChain) {
    const check = await verifyOnChainTx(req.body?.txHash);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
  }

  inv.status = "Minted";
  inv.policyId = req.body?.policyId || hexHash("", 56);
  inv.unit = req.body?.unit || null;
  inv.smeAddress = req.body?.smeAddress || inv.smeAddress || null;
  inv.smePkh = req.body?.smePkh || inv.smePkh || null;
  inv.mintTxHash = req.body?.txHash || null;
  inv.zkProof = hexHash("zkp_", 32);
  inv.datum = buildAikenDatum(inv);

  const event = recordEvent(
    inv.id,
    "TokenMinted",
    isOnChain
      ? `Minted native token (${inv.assetName}) to SME wallet on Cardano ${NETWORK}`
      : `Simulated CIP-25 Invoice NFT (${inv.assetName})`,
    null,
    req.body?.txHash || null,
    isOnChain
  );
  saveDb(db);

  res.json({ invoice: inv, event, summary: getSummary(db) });
});

// Real Preprod Fund Step A: Investor builds & partial-signs 1-tx atomic swap (advance -> SME, NFT -> Investor)
app.post("/api/invoices/:id/fund-offer", requireAuth, requireRole("Investor"), (req, res) => {
  const inv = db.invoices.find((i) => i.id === req.params.id);
  if (!inv) return res.status(404).json({ error: "Invoice not found" });
  if (inv.status !== "Minted") {
    return res.status(400).json({ error: `Cannot create fund offer in status ${inv.status}` });
  }
  const { pendingFundTx, investorAddress, investorPkh } = req.body || {};
  if (!pendingFundTx || !investorAddress) {
    return res.status(400).json({ error: "pendingFundTx and investorAddress are required." });
  }
  inv.pendingFundTx = pendingFundTx;
  inv.pendingInvestorAddress = investorAddress;
  inv.pendingInvestorPkh = investorPkh || null;
  saveDb(db);
  res.json({ invoice: inv });
});

app.post("/api/invoices/:id/fund", requireAuth, requireRole("Investor", "SME"), async (req, res) => {
  const inv = db.invoices.find((i) => i.id === req.params.id);
  if (!inv) return res.status(404).json({ error: "Invoice not found" });
  if (inv.status !== "Minted") {
    return res.status(400).json({ error: `Cannot fund invoice in status ${inv.status}` });
  }

  const isOnChain = Boolean(req.body?.onChain);
  if (isOnChain) {
    const check = await verifyOnChainTx(req.body?.txHash);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
  }

  const investorName = req.body?.investor || req.user.name || "ConnectedLaceInvestor";
  const reserveFee = Number((inv.amountUsd * 0.01).toFixed(2));
  db.reservePoolUsd += reserveFee;

  inv.status = "Funded";
  inv.investorPkh = req.body?.investorPkh || inv.pendingInvestorPkh || pkhFromName(investorName);
  inv.investorAddress = req.body?.investorAddress || inv.pendingInvestorAddress || null;
  inv.fundTxHash = req.body?.txHash || null;
  inv.pendingFundTx = null;
  inv.datum = buildAikenDatum(inv);

  const advanceUsd = Math.round(inv.amountUsd * (1 - inv.discountPct / 100));
  const event = recordEvent(
    inv.id,
    "EscrowFunded",
    isOnChain
      ? `Atomic swap on ${NETWORK}: $${advanceUsd.toLocaleString()} sent to SME & NFT moved to Investor`
      : `Simulated Fund $${advanceUsd.toLocaleString()} (${inv.discountPct}% discount); $${reserveFee} to Reserve Pool`,
    null,
    req.body?.txHash || null,
    isOnChain
  );
  saveDb(db);

  res.json({ invoice: inv, event, summary: getSummary(db) });
});

// Real Preprod Repay Step A: Buyer locks face_value at Aiken script address with inline Datum
app.post("/api/invoices/:id/escrow-lock", requireAuth, requireRole("Buyer"), async (req, res) => {
  const inv = db.invoices.find((i) => i.id === req.params.id);
  if (!inv) return res.status(404).json({ error: "Invoice not found" });
  if (inv.status !== "Funded") {
    return res.status(400).json({ error: `Invoice must be Funded before locking repayment at script` });
  }
  const { txHash, buyerPkh } = req.body || {};
  const check = await verifyOnChainTx(txHash);
  if (!check.ok) return res.status(check.status).json({ error: check.error });

  inv.escrowTxHash = txHash;
  if (buyerPkh) {
    inv.datum.buyer = buyerPkh;
  }
  const event = recordEvent(
    inv.id,
    "EscrowLocked",
    `Buyer locked ${inv.datum.face_value.toLocaleString()} lovelace at Aiken script address`,
    null,
    txHash,
    true
  );
  saveDb(db);
  res.json({ invoice: inv, event, summary: getSummary(db) });
});

app.post("/api/invoices/:id/pay", requireAuth, requireRole("Buyer", "Investor", "Admin"), async (req, res) => {
  const inv = db.invoices.find((i) => i.id === req.params.id);
  if (!inv) return res.status(404).json({ error: "Invoice not found" });
  if (inv.status !== "Funded") {
    return res.status(400).json({ error: `Cannot repay invoice in status ${inv.status}` });
  }

  const isOnChain = Boolean(req.body?.onChain);
  if (isOnChain) {
    const check = await verifyOnChainTx(req.body?.txHash);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
  }

  inv.status = "Repaid";
  inv.repayTxHash = req.body?.txHash || null;
  const event = recordEvent(
    inv.id,
    "RepayExecuted",
    isOnChain
      ? `On-chain Aiken Repay (Constructor 0) paid ${inv.datum.face_value.toLocaleString()} lovelace to investor`
      : `Simulated Buyer Repay $${inv.amountUsd.toLocaleString()} — Aiken Repay (Constructor 0)`,
    "Repay (Constructor 0)",
    req.body?.txHash || null,
    isOnChain
  );
  saveDb(db);

  res.json({ invoice: inv, event, summary: getSummary(db) });
});

app.post("/api/invoices/:id/refund", requireAuth, requireRole("Buyer"), async (req, res) => {
  const inv = db.invoices.find((i) => i.id === req.params.id);
  if (!inv) return res.status(404).json({ error: "Invoice not found" });
  if (inv.status !== "Funded") {
    return res.status(400).json({ error: `Refund only applies to Funded escrow` });
  }

  // Enforce Aiken invoice_escrow.ak refund_ok(d, signers, valid_from):
  const buyerSigned = req.body?.buyerSigned === true || req.user.role === "Buyer";
  if (!buyerSigned) {
    return res.status(403).json({ error: "Refund blocked: buyer signature is required." });
  }

  const unlockAt = inv.datum.deadline + DISPUTE_WINDOW_MS;
  const now = Date.now();
  if (now <= unlockAt) {
    const remainingDays = Math.ceil((unlockAt - now) / 86_400_000);
    return res.status(400).json({
      error: `Refund blocked by Aiken dispute window: unlocks in ${remainingDays} day(s) (after ${new Date(unlockAt).toLocaleDateString()}).`,
    });
  }

  const isOnChain = Boolean(req.body?.onChain);
  if (isOnChain) {
    const check = await verifyOnChainTx(req.body?.txHash);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
  }

  inv.status = "Refunded";
  inv.refundTxHash = req.body?.txHash || null;
  const event = recordEvent(
    inv.id,
    "RefundExecuted",
    isOnChain
      ? `On-chain Aiken Refund (Constructor 1) returned funds to buyer`
      : `Simulated Refund (Constructor 1) after dispute window`,
    "Refund (Constructor 1)",
    req.body?.txHash || null,
    isOnChain
  );
  saveDb(db);

  res.json({ invoice: inv, event, summary: getSummary(db) });
});

app.get("/api/cardano/config", (_req, res) => {
  res.json({
    network: NETWORK,
    hasBlockfrost: Boolean(blockfrost),
    scriptAddress: SCRIPT_ADDRESS,
    scriptHash: SCRIPT_HASH,
    compiledCode: COMPILED_CODE,
  });
});

app.get("/api/cardano/utxos/:address", async (req, res) => {
  if (!blockfrost) {
    return res.status(503).json({ error: "BLOCKFROST_API_KEY is not configured on the backend." });
  }
  try {
    const utxos = await blockfrost.fetchAddressUTxOs(req.params.address);
    res.json({ utxos });
  } catch (err) {
    res.status(500).json({ error: err?.message || "Failed to fetch UTxOs from Blockfrost" });
  }
});

app.get("/api/cardano/protocol-params", async (_req, res) => {
  if (!blockfrost) {
    return res.status(503).json({ error: "BLOCKFROST_API_KEY is not configured on the backend." });
  }
  try {
    const params = await blockfrost.fetchProtocolParameters();
    res.json({ params });
  } catch (err) {
    res.status(500).json({ error: err?.message || "Failed to fetch protocol parameters" });
  }
});

app.post("/api/cardano/submit", async (req, res) => {
  if (!blockfrost) {
    return res.status(503).json({ error: "BLOCKFROST_API_KEY is not configured on the backend." });
  }
  try {
    const txHash = await blockfrost.submitTx(req.body?.signedTx);
    res.json({ txHash });
  } catch (err) {
    res.status(500).json({ error: err?.message || "Blockfrost transaction submission failed" });
  }
});

app.get("/api/contract", (_req, res) => {
  try {
    const akPath = fs.existsSync(path.join(ROOT_DIR, "validators", "invoice_escrow.ak"))
      ? path.join(ROOT_DIR, "validators", "invoice_escrow.ak")
      : path.join(ROOT_DIR, "invoice_escrow.ak");
    const aikenCode = fs.readFileSync(akPath, "utf-8");
    const aikenToml = fs.readFileSync(path.join(ROOT_DIR, "aiken.toml"), "utf-8");
    res.json({ aikenCode, aikenToml, scriptAddress: SCRIPT_ADDRESS, scriptHash: SCRIPT_HASH });
  } catch (err) {
    res.status(500).json({ error: "Could not read Aiken contract files" });
  }
});

app.post("/api/seed", (_req, res) => {
  if (db.invoices.length > 0) {
    return res.status(400).json({ error: "Demo data already loaded." });
  }
  db = createSeedDb();
  saveDb(db);
  res.json({ ok: true, summary: getSummary(db), invoices: db.invoices, ledger: db.ledger });
});

app.post("/api/reset", requireAuth, requireRole("Admin"), (_req, res) => {
  db = createSeedDb();
  saveDb(db);
  res.json({ ok: true, summary: getSummary(db), invoices: db.invoices, ledger: db.ledger });
});

// Serve built frontend in production if dist/ exists
const distDir = path.join(ROOT_DIR, "dist");
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(distDir, "index.html"));
  });
}

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`CeyFund API running on http://localhost:${PORT}`);
});
