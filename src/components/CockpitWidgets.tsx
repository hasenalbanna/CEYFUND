import React from "react";
import { Invoice, InvoiceStatus } from "../types";
import { getBuildingSlot } from "./ThreeEnvironment";

const STATUS_HEX: Record<InvoiceStatus, string> = {
  Draft: "#94a3b8",
  Minted: "#38bdf8",
  Funded: "#f59e0b",
  Repaid: "#10b981",
  Refunded: "#f43f5e",
};

export const CityMinimap: React.FC<{
  invoices: Invoice[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}> = ({ invoices, selectedId, onSelect }) => {
  return (
    <div className="minimap-card">
      <div className="minimap-title">Colombo Export District</div>
      <svg viewBox="-10 -8 20 16" className="minimap-svg">
        {/* Streets */}
        {[-5.3, -1.8, 1.8, 5.3].map((p) => (
          <React.Fragment key={p}>
            <line x1="-10" y1={p} x2="10" y2={p} stroke="currentColor" strokeOpacity="0.16" strokeWidth="0.6" />
            <line x1={p} y1="-8" x2={p} y2="8" stroke="currentColor" strokeOpacity="0.16" strokeWidth="0.6" />
          </React.Fragment>
        ))}

        {/* Central Cardano Escrow Vault */}
        <circle cx="0" cy="0" r="1.1" fill="#38bdf8" fillOpacity="0.22" stroke="#38bdf8" strokeWidth="0.22" />
        <circle cx="0" cy="0" r="0.35" fill="#38bdf8" />

        {/* Invoice Towers */}
        {invoices.map((inv, idx) => {
          const slot = getBuildingSlot(idx);
          const active = inv.id === selectedId;
          const color = STATUS_HEX[inv.status] || "#38bdf8";
          return (
            <g key={inv.id} style={{ cursor: "pointer" }} onClick={() => onSelect(inv.id)}>
              <rect
                x={slot.x - slot.w / 2}
                y={slot.z - slot.d / 2}
                width={slot.w}
                height={slot.d}
                rx="0.2"
                fill={color}
                fillOpacity={active ? 0.95 : 0.5}
                stroke={active ? "#ffffff" : color}
                strokeWidth={active ? 0.35 : 0.15}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export const LiquidityAreaChart: React.FC<{ invoices: Invoice[]; isLivePreprod?: boolean }> = ({
  invoices,
  isLivePreprod = false,
}) => {
  const points = invoices.map((inv, i) => ({
    label: inv.id.replace("INV-", "#"),
    val: inv.amountUsd,
    x: invoices.length > 1 ? (i / (invoices.length - 1)) * 220 + 10 : 120,
  }));
  const maxVal = Math.max(25000, ...points.map((p) => p.val));
  const coords = points.map((p) => ({
    ...p,
    y: 68 - (p.val / maxVal) * 52,
  }));

  const linePath = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ");
  const areaPath = coords.length
    ? `${linePath} L${coords[coords.length - 1].x},72 L${coords[0].x},72 Z`
    : "";

  return (
    <div className="glass-card">
      <div className="row-between" style={{ marginBottom: 6 }}>
        <span style={{ fontSize: 12, fontWeight: 600 }}>Liquidity & Invoice Volume</span>
        <span style={{ fontSize: 11, color: "var(--accent)" }}>
          {isLivePreprod ? "Live Cardano Feed" : "Demo data"}
          {!isLivePreprod && <span className="demo-tag">Demo</span>}
        </span>
      </div>
      <svg viewBox="0 0 240 82" style={{ width: "100%", height: 82 }}>
        <defs>
          <linearGradient id="liqGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {areaPath && <path d={areaPath} fill="url(#liqGrad)" />}
        {linePath && <path d={linePath} fill="none" stroke="#38bdf8" strokeWidth="2.2" strokeLinecap="round" />}
        {coords.map((c) => (
          <g key={c.label}>
            <circle cx={c.x} cy={c.y} r="3.2" fill="#0ea5e9" stroke="#fff" strokeWidth="1.2" />
            <text x={c.x} y="80" textAnchor="middle" fontSize="8" fill="currentColor" opacity="0.65">
              {c.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
};

export const PortfolioDonutChart: React.FC<{ invoices: Invoice[] }> = ({ invoices }) => {
  const statuses: InvoiceStatus[] = ["Minted", "Funded", "Repaid", "Draft"];
  const total = Math.max(1, invoices.length);
  let cumulative = 0;
  const radius = 26;
  const circumference = 2 * Math.PI * radius;

  return (
    <div className="glass-card">
      <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>Portfolio Status Mix</div>
      <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
        <svg width="74" height="74" viewBox="0 0 74 74">
          <circle cx="37" cy="37" r={radius} fill="none" stroke="rgba(148,163,184,0.16)" strokeWidth="10" />
          {statuses.map((st) => {
            const count = invoices.filter((i) => i.status === st).length;
            if (count === 0) return null;
            const frac = count / total;
            const dash = frac * circumference;
            const offset = -cumulative * circumference;
            cumulative += frac;
            return (
              <circle
                key={st}
                cx="37"
                cy="37"
                r={radius}
                fill="none"
                stroke={STATUS_HEX[st]}
                strokeWidth="10"
                strokeDasharray={`${dash} ${circumference}`}
                strokeDashoffset={offset}
                transform="rotate(-90 37 37)"
              />
            );
          })}
          <text x="37" y="40" textAnchor="middle" fontSize="13" fontWeight="700" fill="currentColor">
            {invoices.length}
          </text>
        </svg>

        <div style={{ flex: 1, display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 12px", fontSize: 11.5 }}>
          {statuses.map((st) => {
            const count = invoices.filter((i) => i.status === st).length;
            const pct = Math.round((count / total) * 100);
            return (
              <div key={st} style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
                  <i style={{ width: 8, height: 8, borderRadius: "50%", background: STATUS_HEX[st], display: "inline-block" }} />
                  {st}
                </span>
                <strong>{pct}%</strong>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
