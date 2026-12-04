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
  unit?: string | null;
  assetName: string;
  smeAddress?: string | null;
  smePkh?: string | null;
  investorAddress?: string | null;
  investorPkh: string | null;
  mintTxHash?: string | null;
  pendingFundTx?: string | null;
  pendingInvestorAddress?: string | null;
  fundTxHash?: string | null;
  escrowTxHash?: string | null;
  repayTxHash?: string | null;
  refundTxHash?: string | null;
  zkProof: string;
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
  onChain?: boolean;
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
