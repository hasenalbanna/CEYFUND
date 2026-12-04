import React, { useEffect, useMemo, useState } from "react";
import { Activity, ArrowDownRight, ArrowUpRight, TrendingUp } from "lucide-react";
import { Invoice, InvoiceStatus, LedgerEvent } from "../types";

interface MarketPulseProps {
  invoices: Invoice[];
  ledger: LedgerEvent[];
  isLiveReal: boolean;
}

interface WeekBucket {
  label: string;
  Minted: number;
  Funded: number;
  Repaid: number;
  isDemoPad?: boolean;
}

const STATUS_COLORS: Record<Extract<InvoiceStatus, "Minted" | "Funded" | "Repaid">, string> = {
  Minted: "#38bdf8",
  Funded: "#f59e0b",
  Repaid: "#10b981",
};

export const MarketPulse: React.FC<MarketPulseProps> = ({ invoices, ledger, isLiveReal }) => {
  const [pulseAnim, setPulseAnim] = useState(false);

  // Trigger a short highlight animation whenever invoice/ledger counts or totals change
  const totalFinanced = useMemo(
    () =>
      invoices
        .filter((i) => i.status === "Funded" || i.status === "Repaid")
        .reduce((sum, i) => sum + i.amountUsd, 0),
    [invoices]
  );

  useEffect(() => {
    setPulseAnim(true);
    const id = setTimeout(() => setPulseAnim(false), 650);
    return () => clearTimeout(id);
  }, [totalFinanced, invoices.length, ledger.length]);

  // 1. Weekly Funding Volume grouped by week
  const { weeklyBars, usedDemoPadding } = useMemo(() => {
    const now = Date.now();
    const weekMs = 7 * 86_400_000;
    const buckets: WeekBucket[] = [
      { label: "3w ago", Minted: 0, Funded: 0, Repaid: 0, isDemoPad: true },
      { label: "2w ago", Minted: 0, Funded: 0, Repaid: 0 },
      { label: "1w ago", Minted: 0, Funded: 0, Repaid: 0 },
      { label: "This wk", Minted: 0, Funded: 0, Repaid: 0 },
    ];

    let hasEarlier = false;
    for (const inv of invoices) {
      if (inv.status !== "Minted" && inv.status !== "Funded" && inv.status !== "Repaid") continue;
      const ageWeeks = Math.min(3, Math.max(0, Math.floor((now - inv.createdAt) / weekMs)));
      const idx = 3 - ageWeeks;
      if (idx === 0) hasEarlier = true;
      buckets[idx][inv.status] += inv.amountUsd;
    }

    let padded = false;
    if (!hasEarlier && buckets[0].Minted + buckets[0].Funded + buckets[0].Repaid === 0) {
      buckets[0] = { label: "3w ago (Demo)", Minted: 6000, Funded: 8000, Repaid: 5000, isDemoPad: true };
      padded = true;
    }
    if (buckets[1].Minted + buckets[1].Funded + buckets[1].Repaid === 0) {
      buckets[1] = { label: "2w ago (Demo)", Minted: 4500, Funded: 11000, Repaid: 9000, isDemoPad: true };
      padded = true;
    }

    return { weeklyBars: buckets, usedDemoPadding: padded };
  }, [invoices]);

  const maxWeekTotal = Math.max(
    1000,
    ...weeklyBars.map((b) => b.Minted + b.Funded + b.Repaid)
  );

  // 2. Investor APY Yield Trend
  const { yieldPoints, yieldPadded } = useMemo(() => {
    const sorted = [...invoices].sort((a, b) => a.createdAt - b.createdAt);
    const pts = sorted.map((inv) => ({
      label: inv.id.replace("INV-", "#"),
      apy: Math.round((inv.discountPct / Math.max(1, inv.dueDays)) * 365),
      isDemo: false,
    }));

    let padded = false;
    if (pts.length < 4) {
      const demoBase = [
        { label: "W-3", apy: 28, isDemo: true },
        { label: "W-2", apy: 31, isDemo: true },
        { label: "W-1", apy: 29, isDemo: true },
      ];
      while (pts.length < 4 && demoBase.length > 0) {
        pts.unshift(demoBase.pop()!);
        padded = true;
      }
    }
    return { yieldPoints: pts, yieldPadded: padded };
  }, [invoices]);

  const latestApy = yieldPoints.length ? yieldPoints[yieldPoints.length - 1].apy : 0;
  const maxApy = Math.max(50, ...yieldPoints.map((p) => p.apy));
  const minApy = Math.max(0, Math.min(...yieldPoints.map((p) => p.apy)) - 6);

  const yieldCoords = yieldPoints.map((p, idx) => {
    const x = yieldPoints.length > 1 ? 16 + (idx / (yieldPoints.length - 1)) * 208 : 120;
    const norm = maxApy === minApy ? 0.5 : (p.apy - minApy) / (maxApy - minApy);
    const y = 78 - norm * 56;
    return { ...p, x, y };
  });

  const yieldLinePath = yieldCoords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ");
  const latestCoord = yieldCoords[yieldCoords.length - 1];

  // 3. Growth Card (% change in financed volume: recent 7d vs previous period)
  const growthStats = useMemo(() => {
    const weekMs = 7 * 86_400_000;
    const cutoff = Date.now() - weekMs;
    const financed = invoices.filter((i) => i.status === "Funded" || i.status === "Repaid");
    const currentPeriod = financed.filter((i) => i.createdAt >= cutoff).reduce((s, i) => s + i.amountUsd, 0);
    const prevPeriod = financed.filter((i) => i.createdAt < cutoff).reduce((s, i) => s + i.amountUsd, 0);

    const baseline = prevPeriod > 0 ? prevPeriod : 15000;
    const pct = Number((((currentPeriod - baseline) / baseline) * 100).toFixed(1));
    return {
      currentPeriod,
      baseline,
      pct,
      isUp: pct >= 0,
      isDemoBaseline: prevPeriod === 0,
    };
  }, [invoices]);

  // 4. Risk Distribution (<35 Low, 35-69 Medium, 70+ High)
  const riskDist = useMemo(() => {
    const total = Math.max(1, invoices.length);
    const low = invoices.filter((i) => i.risk < 35).length;
    const med = invoices.filter((i) => i.risk >= 35 && i.risk < 70).length;
    const high = invoices.filter((i) => i.risk >= 70).length;
    return [
      { label: "Low (<35)", count: low, pct: Math.round((low / total) * 100), color: "#10b981" },
      { label: "Medium (35-69)", count: med, pct: Math.round((med / total) * 100), color: "#f59e0b" },
      { label: "High (70+)", count: high, pct: Math.round((high / total) * 100), color: "#f43f5e" },
    ];
  }, [invoices]);

  const showDemoBadge = !isLiveReal || usedDemoPadding || yieldPadded || growthStats.isDemoBaseline;

  const tickerItems = ledger.length
    ? ledger.slice(0, 12).map((e) => `${e.invoiceId} · ${e.type} · ${e.summary}`)
    : ["No ledger events yet — submit or fund an invoice to stream events."];

  return (
    <section className={`market-pulse ${pulseAnim ? "pulse-flash" : ""}`} aria-label="Market Pulse Analytics">
      <div className="row-between" style={{ marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <TrendingUp size={17} color="#10b981" />
          <strong style={{ fontSize: 16, fontFamily: "var(--font-display)" }}>Market Pulse</strong>
          {showDemoBadge && <span className="demo-tag">Demo data</span>}
          {!showDemoBadge && (
            <span className="badge badge-Repaid" style={{ fontSize: 10.5 }}>
              Preprod Live
            </span>
          )}
        </div>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>
          Refreshes automatically on Mint, Fund & Repay
        </span>
      </div>

      {/* Holographic Perspective Market Chart Strip (CSS 3D + SVG, zero Three.js) */}
      <div
        className="holo-market-stage"
        role="img"
        aria-label={`Holographic market chart: ${invoices.length} invoices, total financed $${totalFinanced.toLocaleString()}, growth ${growthStats.pct}%, latest yield ${latestApy}% APY.`}
      >
        <div className="holo-grid-bg" />
        <svg viewBox="0 0 800 180" preserveAspectRatio="none" className="holo-svg">
          <defs>
            <linearGradient id="holoBlueBar" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0.35" />
            </linearGradient>
            <linearGradient id="holoRedBar" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fb7185" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#dc2626" stopOpacity="0.35" />
            </linearGradient>
            <pattern id="greenDotMatrix" width="6" height="6" patternUnits="userSpaceOnUse">
              <circle cx="3" cy="3" r="1.7" fill="#22c55e" />
            </pattern>
            <filter id="holoGlow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <marker id="holoBlueArrow" markerWidth="10" markerHeight="10" refX="6" refY="5" orient="auto">
              <path d="M0,1 L9,5 L0,9 Z" fill="#3b82f6" />
            </marker>
          </defs>

          {/* 16 Perspective Volume Bars (blue & red/crimson) */}
          {Array.from({ length: 16 }).map((_, idx) => {
            const inv = invoices[idx % Math.max(1, invoices.length)];
            const baseVal = inv ? inv.amountUsd : 10000;
            const h = 28 + ((baseVal / 25000) * 62 + ((idx * 17) % 34)) * (0.65 + (idx / 16) * 0.45);
            const barH = Math.min(126, h);
            const x = 18 + idx * 27;
            const y = 162 - barH;
            const isBlue = idx % 3 === 0 || (inv && (inv.status === "Minted" || inv.status === "Repaid"));
            return (
              <rect
                key={idx}
                x={x}
                y={y}
                width="17"
                height={barH}
                rx="1.5"
                fill={isBlue ? "url(#holoBlueBar)" : "url(#holoRedBar)"}
                className="pulse-bar-anim"
              />
            );
          })}

          {/* Glowing Blue Zigzag Trend Line + Arrow */}
          <polyline
            points="22,126 68,108 112,122 158,86 205,104 252,72 298,94 344,58 390,82 436,42"
            fill="none"
            stroke="#3b82f6"
            strokeWidth="3"
            strokeLinejoin="round"
            markerEnd="url(#holoBlueArrow)"
            filter="url(#holoGlow)"
          />

          {/* Faint Secondary Upper Trend Line */}
          <polyline
            points="28,95 92,78 152,92 214,56 276,72 338,34 402,52"
            fill="none"
            stroke="#94a3b8"
            strokeOpacity="0.38"
            strokeWidth="1.5"
          />

          {/* Giant Dotted Neon-Green Upward Growth Ribbon Arrow */}
          <path
            d="M448,166 L488,104 L548,118 L644,32 L620,24 L708,10 L692,68 L668,54 L562,146 L502,132 L478,168 Z"
            fill="url(#greenDotMatrix)"
            stroke="#22c55e"
            strokeOpacity="0.55"
            strokeWidth="1.2"
            filter="url(#holoGlow)"
          />

          {/* Floating Candlesticks */}
          {[
            { x: 492, y: 66, h: 24, c: "#22c55e" },
            { x: 526, y: 78, h: 18, c: "#ef4444" },
            { x: 560, y: 54, h: 28, c: "#22c55e" },
            { x: 604, y: 64, h: 16, c: "#ef4444" },
            { x: 646, y: 38, h: 22, c: "#22c55e" },
          ].map((cs, i) => (
            <g key={i} filter="url(#holoGlow)">
              <line x1={cs.x + 3} y1={cs.y - 8} x2={cs.x + 3} y2={cs.y + cs.h + 8} stroke={cs.c} strokeWidth="1.4" />
              <rect x={cs.x} y={cs.y} width="6" height={cs.h} rx="1" fill={cs.c} />
            </g>
          ))}

          {/* Floating Numeric Telemetry Labels */}
          <text x="456" y="48" fill="#86efac" fontSize="10" fontFamily="monospace">
            {`+${growthStats.pct}%`}
          </text>
          <text x="530" y="34" fill="#e2e8f0" fontSize="10" fontFamily="monospace">
            {`${latestApy}.00% APY`}
          </text>
          <text x="394" y="152" fill="#93c5fd" fontSize="10" fontFamily="monospace">
            {`$${totalFinanced.toLocaleString()}`}
          </text>
        </svg>

        <div className="holo-telemetry">
          <div>CARDANO PREPROD · AIKEN V3</div>
          <div>ESCROW TVL: ${totalFinanced.toLocaleString()}</div>
          <div>YIELD: ~{latestApy}% APY</div>
        </div>
      </div>

      {/* Main 4-column Market Pulse Grid */}
      <div className="pulse-grid">
        {/* a. Weekly Funding Volume Bar Chart */}
        <div className="pulse-subcard">
          <div className="row-between" style={{ marginBottom: 6 }}>
            <span className="pulse-title">Weekly Funding Volume</span>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>By Status</span>
          </div>
          <svg
            viewBox="0 0 240 102"
            role="img"
            aria-label={`Weekly funding volume bar chart across 4 weeks. Peak week total $${maxWeekTotal.toLocaleString()}.`}
            style={{ width: "100%", height: 102 }}
          >
            {weeklyBars.map((b, i) => {
              const x = 18 + i * 56;
              const barW = 28;
              const hRepaid = (b.Repaid / maxWeekTotal) * 68;
              const hFunded = (b.Funded / maxWeekTotal) * 68;
              const hMinted = (b.Minted / maxWeekTotal) * 68;
              const yRepaid = 82 - hRepaid;
              const yFunded = yRepaid - hFunded;
              const yMinted = yFunded - hMinted;
              return (
                <g key={b.label}>
                  {hRepaid > 0 && (
                    <rect
                      x={x}
                      y={yRepaid}
                      width={barW}
                      height={hRepaid}
                      rx="2"
                      fill={STATUS_COLORS.Repaid}
                      className="pulse-bar-anim"
                    />
                  )}
                  {hFunded > 0 && (
                    <rect
                      x={x}
                      y={yFunded}
                      width={barW}
                      height={hFunded}
                      rx="2"
                      fill={STATUS_COLORS.Funded}
                      className="pulse-bar-anim"
                    />
                  )}
                  {hMinted > 0 && (
                    <rect
                      x={x}
                      y={yMinted}
                      width={barW}
                      height={hMinted}
                      rx="2"
                      fill={STATUS_COLORS.Minted}
                      className="pulse-bar-anim"
                    />
                  )}
                  <text x={x + barW / 2} y="96" textAnchor="middle" fontSize="8.5" fill="currentColor" opacity="0.72">
                    {b.label.replace(" (Demo)", "*")}
                  </text>
                </g>
              );
            })}
          </svg>
          <div className="pulse-caption">
            <span style={{ color: STATUS_COLORS.Minted }}>■ Minted</span> ·{" "}
            <span style={{ color: STATUS_COLORS.Funded }}>■ Funded</span> ·{" "}
            <span style={{ color: STATUS_COLORS.Repaid }}>■ Repaid</span>
            {usedDemoPadding ? " (*Demo baseline)" : ""}
          </div>
        </div>

        {/* b. Investor Yield (APY) Trend Line with Glowing Arrow Marker */}
        <div className="pulse-subcard">
          <div className="row-between" style={{ marginBottom: 6 }}>
            <span className="pulse-title">Investor Yield (APY)</span>
            <strong style={{ fontSize: 13, color: "#10b981" }}>~{latestApy}% APY</strong>
          </div>
          <svg
            viewBox="0 0 240 102"
            role="img"
            aria-label={`Investor APY trend line. Latest implied yield is ${latestApy}% APY.`}
            style={{ width: "100%", height: 102 }}
          >
            <defs>
              <filter id="glowArrow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <marker
                id="apyArrow"
                markerWidth="8"
                markerHeight="8"
                refX="5"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="#10b981" />
              </marker>
            </defs>
            {yieldLinePath && (
              <path
                d={yieldLinePath}
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2.4"
                strokeLinecap="round"
                markerEnd="url(#apyArrow)"
                filter="url(#glowArrow)"
              />
            )}
            {yieldCoords.map((c, idx) => {
              const isLast = idx === yieldCoords.length - 1;
              return (
                <g key={`${c.label}-${idx}`}>
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={isLast ? 4.5 : 2.8}
                    fill={isLast ? "#10b981" : "#38bdf8"}
                    stroke="#fff"
                    strokeWidth="1.1"
                    filter={isLast ? "url(#glowArrow)" : undefined}
                  />
                  <text x={c.x} y="96" textAnchor="middle" fontSize="8" fill="currentColor" opacity="0.7">
                    {c.label}
                  </text>
                </g>
              );
            })}
          </svg>
          <div className="pulse-caption">
            Latest point: {latestCoord ? `${latestCoord.label} (${latestCoord.apy}% APY)` : "—"}
          </div>
        </div>

        {/* c. Growth Card */}
        <div className="pulse-subcard" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div className="pulse-title">Financed Growth</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, margin: "8px 0" }}>
            <span
              style={{
                fontFamily: "var(--font-display)",
                fontSize: 28,
                fontWeight: 700,
                color: growthStats.isUp ? "#10b981" : "#f43f5e",
              }}
            >
              {growthStats.isUp ? "+" : ""}
              {growthStats.pct}%
            </span>
            <span
              aria-label={growthStats.isUp ? "Upward growth" : "Downward growth"}
              style={{
                display: "inline-flex",
                alignItems: "center",
                color: growthStats.isUp ? "#10b981" : "#f43f5e",
              }}
            >
              {growthStats.isUp ? <ArrowUpRight size={22} /> : <ArrowDownRight size={22} />}
            </span>
          </div>
          <div className="pulse-caption">
            ${growthStats.currentPeriod.toLocaleString()} this period vs ${growthStats.baseline.toLocaleString()} prior
            {growthStats.isDemoBaseline ? " (Demo baseline)" : ""}
          </div>
        </div>

        {/* e. Risk Distribution Horizontal Bars */}
        <div className="pulse-subcard">
          <div className="row-between" style={{ marginBottom: 8 }}>
            <span className="pulse-title">Risk Distribution</span>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>{invoices.length} invoices</span>
          </div>
          <div
            role="img"
            aria-label={`Risk distribution: ${riskDist.map((r) => `${r.label} ${r.count}`).join(", ")}`}
            style={{ display: "flex", flexDirection: "column", gap: 9 }}
          >
            {riskDist.map((r) => (
              <div key={r.label}>
                <div className="row-between" style={{ fontSize: 11.5, marginBottom: 3 }}>
                  <span>{r.label}</span>
                  <strong>
                    {r.count} ({r.pct}%)
                  </strong>
                </div>
                <div className="risk-bar-track">
                  <div
                    className="risk-bar-fill"
                    style={{ width: `${r.pct}%`, background: r.color }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* d. Live Ticker Strip (pauses on hover) */}
      <div className="ticker-wrap" aria-label="Live ledger event ticker">
        <div className="ticker-label">
          <Activity size={13} /> LIVE FEED
        </div>
        <div className="ticker-viewport">
          <div className="ticker-track">
            {[...tickerItems, ...tickerItems].map((item, idx) => (
              <span key={idx} className="ticker-item">
                {item}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
