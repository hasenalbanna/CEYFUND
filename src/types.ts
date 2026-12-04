export type InvoiceStatus = "Draft" | "Minted" | "Funded" | "Repaid" | "Refunded";
export type UserRole = "SME" | "Investor" | "Buyer" | "Admin";

export interface AuthUser {
  role: UserRole;
  name: string;
}

export interface AikenDatum {
  buyer: string;
  investor: string;
  face_value: number;
  deadline: number;
  dispute_window_ms: number;
}

export interface Invoice {
  id: string;
  sme: string;
  buyer: string;
  corridor: string;
  amountUsd: number;
  dueDays: number;
  risk: number;
  riskGrade: string;
  riskFactors: string[];
  duplicate: boolean;
  adminApproved?: boolean;
  status: InvoiceStatus;
  discountPct: number;
  policyId: string | null;
  assetName: string;
  zkProof: string;
  investorPkh: string | null;
  createdAt: number;
  datum: AikenDatum;
}

export interface LedgerEvent {
  id: string;
  invoiceId: string;
  type: string;
  summary: string;
  txHash: string;
  block: number;
  redeemer: string | null;
  zkVerified: boolean;
  timestamp: string;
}

export interface Summary {
  totalFinancedUsd: number;
  activeEscrowUsd: number;
  invoiceCount: number;
  avgRisk: number;
  reservePoolUsd: number;
  blockHeight: number;
  adaUsdRate: number;
}

export interface CorridorInfo {
  lat: number;
  lng: number;
  riskMod: number;
  label: string;
}
