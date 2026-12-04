import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  Box,
  CheckCircle2,
  Code2,
  Coins,
  FileText,
  Layers,
  LayoutDashboard,
  Lock,
  LogIn,
  LogOut,
  Moon,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Wallet,
  UserCheck,
} from "lucide-react";
import { CalloutScreenPos, CameraPreset, SceneTheme, ThreeEnvironment } from "./components/ThreeEnvironment";
import { CityMinimap, LiquidityAreaChart, PortfolioDonutChart } from "./components/CockpitWidgets";
import { MarketPulse } from "./components/MarketPulse";
import { AuthUser, CorridorInfo, Invoice, LedgerEvent, Summary, UserRole } from "./types";
import {
  CardanoConfig,
  ConnectedWalletInfo,
  buildAndPartialSignFund,
  connectCip30Wallet,
  cosignAndSubmitFund,
  lockRepaymentAtEscrow,
  mintInvoiceOnPreprod,
  spendEscrowRefund,
  spendEscrowRepay,
} from "./lib/cardano";

type TabId = "hub" | "sme" | "investor" | "ledger" | "contract";

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: "hub", label: "Command", icon: <LayoutDashboard size={14} /> },
  { id: "sme", label: "SME Portal", icon: <FileText size={14} /> },
  { id: "investor", label: "Investor Pool", icon: <Coins size={14} /> },
  { id: "ledger", label: "Chain Ledger", icon: <Activity size={14} /> },
  { id: "contract", label: "Aiken Contract", icon: <Code2 size={14} /> },
];

const JOURNEY_STEPS = ["Draft", "Minted", "Funded", "Repaid"] as const;

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;

export function App() {
  const [tab, setTab] = useState<TabId>("hub");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [ledger, setLedger] = useState<LedgerEvent[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [corridors, setCorridors] = useState<Record<string, CorridorInfo>>({});
  const [selectedId, setSelectedId] = useState<string | null>("INV-001");
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>("overview");
  const [autoRotate, setAutoRotate] = useState(true);
  const [sceneTheme, setSceneTheme] = useState<SceneTheme>("dark");
  const [calloutPos, setCalloutPos] = useState<CalloutScreenPos>({ x: 0, y: 0, visible: false });
  const [pulseCount, setPulseCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [walletInfo, setWalletInfo] = useState<ConnectedWalletInfo | null>(null);
  const [demoMode, setDemoMode] = useState<boolean>(true);
  const [cardanoConfig, setCardanoConfig] = useState<CardanoConfig | null>(null);
  const [contractFiles, setContractFiles] = useState<{
    aikenCode: string;
    aikenToml: string;
    scriptAddress?: string;
    scriptHash?: string;
  } | null>(null);

  // Role auth state
  const [authToken, setAuthToken] = useState<string | null>(() => localStorage.getItem("ceyfund_token"));
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [showLogin, setShowLogin] = useState(false);
  const [loginRole, setLoginRole] = useState<UserRole>("SME");
  const [loginName, setLoginName] = useState("Ceylon Tea Exports");

  // SME Form state
  const [sme, setSme] = useState("");
  const [buyer, setBuyer] = useState("");
  const [corridor, setCorridor] = useState("Hamburg");
  const [amountUsd, setAmountUsd] = useState("14500");
  const [dueDays, setDueDays] = useState("60");
  const [busy, setBusy] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 4200);
  }, []);

  const fetchAll = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await fetch("/api/invoices");
      if (!res.ok) throw new Error(`API returned ${res.status}`);
      const data = await res.json();
      setInvoices(data.invoices || []);
      setLedger(data.ledger || []);
      setSummary(data.summary || null);
      setCorridors(data.corridors || {});
    } catch {
      setLoadError("Unable to reach CeyFund API on port 3001. Ensure the backend server is running.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
    fetch("/api/contract")
      .then((r) => r.json())
      .then((d) => setContractFiles(d))
      .catch(() => {});
    fetch("/api/cardano/config")
      .then((r) => r.json())
      .then((d) => setCardanoConfig(d))
      .catch(() => {});
    if (authToken) {
      fetch("/api/auth/me", { headers: { Authorization: `Bearer ${authToken}` } })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => setAuthUser(d.user))
        .catch(() => {
          localStorage.removeItem("ceyfund_token");
          setAuthToken(null);
          setAuthUser(null);
        });
    }
  }, [fetchAll, authToken]);

  const handleLogin = async (role: UserRole, name: string) => {
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, name: name.trim() || `${role} User` }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Login failed");
        return;
      }
      localStorage.setItem("ceyfund_token", data.token);
      setAuthToken(data.token);
      setAuthUser(data.user);
      setShowLogin(false);
      showToast(`Signed in as ${data.user.role}: ${data.user.name}`);
    } catch {
      showToast("Login failed: API unreachable");
    }
  };

  const handleLogout = async () => {
    if (authToken) {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }
    localStorage.removeItem("ceyfund_token");
    setAuthToken(null);
    setAuthUser(null);
    showToast("Signed out");
  };

  const selectedInvoice = useMemo(
    () => invoices.find((i) => i.id === selectedId) || invoices[0] || null,
    [invoices, selectedId]
  );

  const connectWallet = async () => {
    try {
      const info = await connectCip30Wallet("lace");
      setWalletInfo(info);
      setDemoMode(false);
      showToast(`Connected ${info.name}: ${info.tAdaBalance} tADA`);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Wallet connection failed");
    }
  };

  const triggerAction = async (url: string, body?: object, successMsg?: string) => {
    if (!authToken) {
      setShowLogin(true);
      showToast("Please sign in with a role first");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Action failed");
      } else {
        setPulseCount((c) => c + 1);
        await fetchAll();
        if (data.invoice?.id) setSelectedId(data.invoice.id);
        showToast(successMsg || data.event?.summary || "Action confirmed");
      }
    } catch {
      showToast("Network error contacting CeyFund API");
    } finally {
      setBusy(false);
    }
  };

  const handleMint = async (inv: Invoice) => {
    if (!demoMode) {
      if (!walletInfo) return showToast("Connect a CIP-30 wallet (Lace) or switch to Demo Mode.");
      setBusy(true);
      try {
        const res = await mintInvoiceOnPreprod(walletInfo.wallet, inv);
        await triggerAction(`/api/invoices/${inv.id}/mint`, { ...res, onChain: true });
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "On-chain Mint failed");
        setBusy(false);
      }
      return;
    }
    await triggerAction(`/api/invoices/${inv.id}/mint`, { onChain: false });
  };

  const handleFundOfferOrSubmit = async (inv: Invoice) => {
    if (!demoMode) {
      if (!walletInfo) return showToast("Connect a CIP-30 wallet (Lace) or switch to Demo Mode.");
      setBusy(true);
      try {
        if (authUser?.role === "Investor") {
          const offer = await buildAndPartialSignFund(walletInfo.wallet, inv);
          await triggerAction(`/api/invoices/${inv.id}/fund-offer`, offer, "Partial-signed Fund offer saved for SME co-sign");
        } else if (authUser?.role === "SME" && inv.pendingFundTx) {
          const { txHash } = await cosignAndSubmitFund(walletInfo.wallet, inv.pendingFundTx);
          await triggerAction(`/api/invoices/${inv.id}/fund`, { txHash, onChain: true });
        }
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "On-chain Fund failed");
        setBusy(false);
      }
      return;
    }
    await triggerAction(`/api/invoices/${inv.id}/fund`, {
      investor: walletInfo?.address || authUser?.name,
      onChain: false,
    });
  };

  const handleLockEscrow = async (inv: Invoice) => {
    if (!walletInfo || !cardanoConfig?.scriptAddress) {
      return showToast("Connect CIP-30 wallet and ensure plutus.json scriptAddress is loaded.");
    }
    setBusy(true);
    try {
      const res = await lockRepaymentAtEscrow(walletInfo.wallet, inv, cardanoConfig.scriptAddress);
      await triggerAction(`/api/invoices/${inv.id}/escrow-lock`, res);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Escrow lock failed");
      setBusy(false);
    }
  };

  const handleRepay = async (inv: Invoice) => {
    if (!demoMode) {
      if (!walletInfo || !cardanoConfig?.scriptAddress || !cardanoConfig?.compiledCode) {
        return showToast("Connect CIP-30 wallet and ensure plutus.json is loaded.");
      }
      setBusy(true);
      try {
        const { txHash } = await spendEscrowRepay(
          walletInfo.wallet,
          inv,
          cardanoConfig.scriptAddress,
          cardanoConfig.compiledCode
        );
        await triggerAction(`/api/invoices/${inv.id}/pay`, { txHash, onChain: true });
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "On-chain Repay failed");
        setBusy(false);
      }
      return;
    }
    await triggerAction(`/api/invoices/${inv.id}/pay`, { onChain: false });
  };

  const handleRefund = async (inv: Invoice) => {
    if (!demoMode) {
      if (!walletInfo || !cardanoConfig?.scriptAddress || !cardanoConfig?.compiledCode) {
        return showToast("Connect CIP-30 wallet and ensure plutus.json is loaded.");
      }
      setBusy(true);
      try {
        const { txHash } = await spendEscrowRefund(
          walletInfo.wallet,
          inv,
          cardanoConfig.scriptAddress,
          cardanoConfig.compiledCode
        );
        await triggerAction(`/api/invoices/${inv.id}/refund`, { buyerSigned: true, txHash, onChain: true });
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "On-chain Refund failed");
        setBusy(false);
      }
      return;
    }
    await triggerAction(`/api/invoices/${inv.id}/refund`, { buyerSigned: true, onChain: false });
  };

  const handleSubmitInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sme.trim() || !buyer.trim()) {
      showToast("Please enter both SME name and Buyer name");
      return;
    }
    await triggerAction(
      "/api/invoices",
      { sme, buyer, corridor, amountUsd: Number(amountUsd), dueDays: Number(dueDays) },
      "Invoice submitted & AI Risk Engine scored!"
    );
    setSme("");
    setBuyer("");
  };

  const handleReset = async () => {
    await triggerAction("/api/reset", {}, "Reset to initial Cardano Preprod demo state");
  };

  const handleLoadDemoData = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/seed", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Could not load demo data");
      } else {
        await fetchAll();
        setSelectedId("INV-001");
        showToast("Loaded 5 seeded demo invoices");
      }
    } catch {
      showToast("Network error loading demo data");
    } finally {
      setBusy(false);
    }
  };

  const getStepTx = (inv: Invoice, step: (typeof JOURNEY_STEPS)[number]) => {
    const typeMap: Record<string, string[]> = {
      Draft: ["AiRiskScored", "DuplicateFlagged", "AdminApproved"],
      Minted: ["TokenMinted"],
      Funded: ["EscrowFunded"],
      Repaid: ["RepayExecuted"],
    };
    const match = ledger.find((e) => e.invoiceId === inv.id && typeMap[step].includes(e.type));
    const explicitHash =
      step === "Minted" ? inv.mintTxHash : step === "Funded" ? inv.fundTxHash : step === "Repaid" ? inv.repayTxHash : null;
    const hash = explicitHash || match?.txHash || null;
    const onChain = Boolean(explicitHash || match?.onChain);
    return { hash, onChain };
  };

  const renderRowAction = (inv: Invoice) => {
    const needsAdmin = (inv.duplicate || inv.risk >= 90) && !inv.adminApproved;
    if (inv.status === "Draft") {
      if (needsAdmin && authUser?.role === "Admin") {
        return (
          <button
            className="btn btn-emerald"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              triggerAction(`/api/invoices/${inv.id}/approve`);
            }}
          >
            Approve
          </button>
        );
      }
      if (authUser?.role === "SME") {
        return (
          <button
            className="btn btn-primary"
            disabled={busy || needsAdmin}
            onClick={(e) => {
              e.stopPropagation();
              handleMint(inv);
            }}
          >
            Mint
          </button>
        );
      }
    }
    if (inv.status === "Minted" && authUser?.role === "Investor") {
      return (
        <button
          className="btn btn-gold"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            handleFundOfferOrSubmit(inv);
          }}
        >
          Fund
        </button>
      );
    }
    if (inv.status === "Funded" && authUser?.role === "Buyer") {
      return (
        <button
          className="btn btn-emerald"
          disabled={busy || (!demoMode && !inv.escrowTxHash)}
          onClick={(e) => {
            e.stopPropagation();
            handleRepay(inv);
          }}
        >
          Repay
        </button>
      );
    }
    return <span style={{ fontSize: 12, color: "var(--muted)" }}>Inspect</span>;
  };

  return (
    <div className="dash-shell">
      {/* Sticky Top Header */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-orb">
            <Box size={16} color="#fff" />
          </div>
          <span>CeyFund</span>
          <span className="brand-sub">Cardano Preprod</span>
        </div>

        <nav className="nav-pills">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`nav-pill ${tab === t.id ? "active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>

        <div className="topbar-actions">
          {authUser ? (
            <>
              <button className="role-pill" onClick={() => setShowLogin(true)} title="Switch Role">
                <UserCheck size={14} />
                {authUser.role}
              </button>
              <button className="btn btn-ghost" onClick={handleLogout} title="Sign out">
                <LogOut size={13} />
              </button>
            </>
          ) : (
            <button className="role-pill" onClick={() => setShowLogin(true)}>
              <LogIn size={14} />
              Role Login
            </button>
          )}
          <button
            className="mode-btn"
            onClick={() => setDemoMode((d) => !d)}
            title="Toggle Demo simulation vs Real Cardano Preprod transactions"
          >
            {demoMode ? "Mode: Demo" : "Mode: Preprod Live"}
            {demoMode && <span className="demo-tag">Demo</span>}
          </button>
          <button className="wallet-btn" onClick={connectWallet}>
            <Wallet size={14} />
            {walletInfo
              ? `${walletInfo.address.slice(0, 10)}… · ${walletInfo.tAdaBalance} tADA`
              : "Connect Wallet"}
          </button>
          {authUser?.role === "Admin" && (
            <button className="btn btn-ghost" onClick={handleReset} title="Admin: Reset demo state">
              <RefreshCw size={13} /> Reset
            </button>
          )}
        </div>
      </header>

      <main className="dash-main">
        {/* Error / Loading states */}
        {loadError && (
          <div className="error-banner">
            <span>{loadError}</span>
            <button className="btn btn-ghost" onClick={fetchAll}>
              Retry
            </button>
          </div>
        )}

        {/* KPI Strip */}
        <section className="kpi-strip">
          <div className="kpi-card">
            <span className="kpi-label">
              <Coins size={12} /> Total Financed
            </span>
            <span className="kpi-val">{summary ? money(summary.totalFinancedUsd) : "$0"}</span>
            <span className="kpi-sub">
              {summary ? `${Math.round(summary.totalFinancedUsd / summary.adaUsdRate).toLocaleString()} ADA` : "—"}
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">
              <Lock size={12} /> Active Escrow
            </span>
            <span className="kpi-val">{summary ? money(summary.activeEscrowUsd) : "$0"}</span>
            <span className="kpi-sub">Aiken Plutus v3</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">
              <ShieldCheck size={12} /> Avg AI Risk <span className="demo-tag">Demo</span>
            </span>
            <span className="kpi-val">{summary ? `${summary.avgRisk}/99` : "—"}</span>
            <span className="kpi-sub">Rule-based heuristic</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">
              <Layers size={12} /> Reserve Pool (1%)
            </span>
            <span className="kpi-val">{summary ? `$${summary.reservePoolUsd.toFixed(2)}` : "$0"}</span>
            <span className="kpi-sub">Default protection buffer</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">
              <Activity size={12} /> Preprod Block
            </span>
            <span className="kpi-val" style={{ fontSize: cardanoConfig?.hasBlockfrost ? 22 : 16 }}>
              {cardanoConfig?.hasBlockfrost && summary
                ? `#${summary.blockHeight.toLocaleString()}`
                : "not connected"}
            </span>
            <span className="kpi-sub">{invoices.length} tokenised invoices</span>
          </div>
        </section>

        {loading ? (
          <div className="dash-card" style={{ textAlign: "center", padding: 36, color: "var(--muted)" }}>
            Loading CeyFund dashboard…
          </div>
        ) : (
          <>
            {/* TAB 1: COMMAND */}
            {tab === "hub" && (
              <>
                {/* Full-width 2D Market Pulse Panel under KPI strip */}
                <MarketPulse
                  invoices={invoices}
                  ledger={ledger}
                  isLiveReal={Boolean(
                    !demoMode && cardanoConfig?.hasBlockfrost && ledger.some((e) => e.onChain)
                  )}
                />

                {/* Interactive 3D Smart Cityscape Viewport */}
                <section className="city-stage-card">
                  <ThreeEnvironment
                    invoices={invoices}
                    selectedId={selectedId}
                    onSelectInvoice={(id) => setSelectedId(id)}
                    onCalloutMove={setCalloutPos}
                    cameraPreset={cameraPreset}
                    autoRotate={autoRotate}
                    pulseCount={pulseCount}
                    theme={sceneTheme}
                  />
                  <CityMinimap
                    invoices={invoices}
                    selectedId={selectedId}
                    onSelect={(id) => setSelectedId(id)}
                  />
                  {selectedInvoice && calloutPos.visible && (
                    <div
                      className="building-callout"
                      style={{ left: `${calloutPos.x}px`, top: `${calloutPos.y}px` }}
                    >
                      <div className="row-between" style={{ marginBottom: 3 }}>
                        <strong>{selectedInvoice.id}</strong>
                        <span className={`badge badge-${selectedInvoice.status}`}>{selectedInvoice.status}</span>
                      </div>
                      <div style={{ fontWeight: 600 }}>{selectedInvoice.sme}</div>
                      <div style={{ color: "var(--muted)", fontSize: 10.5, marginTop: 2 }}>
                        {money(selectedInvoice.amountUsd)} · Risk {selectedInvoice.risk}/99
                      </div>
                    </div>
                  )}
                  <div className="camera-dock-inline">
                    {(
                      [
                        ["overview", "District"],
                        ["colombo", "Towers"],
                        ["escrow", "Vault Core"],
                        ["global", "Aerial"],
                      ] as [CameraPreset, string][]
                    ).map(([preset, label]) => (
                      <button
                        key={preset}
                        className={`cam-btn ${cameraPreset === preset ? "active" : ""}`}
                        onClick={() => setCameraPreset(preset)}
                      >
                        {label}
                      </button>
                    ))}
                    <button className="cam-btn" onClick={() => setAutoRotate((r) => !r)}>
                      {autoRotate ? <Pause size={12} /> : <Play size={12} />}
                      {autoRotate ? "Orbit" : "Paused"}
                    </button>
                    <button
                      className="cam-btn"
                      onClick={() => setSceneTheme((t) => (t === "dark" ? "light" : "dark"))}
                    >
                      {sceneTheme === "dark" ? <Sun size={12} /> : <Moon size={12} />}
                      {sceneTheme === "dark" ? "CityOS Light" : "Cockpit Dark"}
                    </button>
                  </div>
                  <div className="scene-legend-inline">
                    <span><i className="legend-dot" style={{ background: "#94a3b8" }} /> Draft</span>
                    <span><i className="legend-dot" style={{ background: "#38bdf8" }} /> Minted</span>
                    <span><i className="legend-dot" style={{ background: "#f59e0b" }} /> Funded</span>
                    <span><i className="legend-dot" style={{ background: "#10b981" }} /> Repaid</span>
                  </div>
                </section>

                <div className="charts-grid">
                  <LiquidityAreaChart
                    invoices={invoices}
                    isLivePreprod={Boolean(!demoMode && cardanoConfig?.hasBlockfrost)}
                  />
                  <PortfolioDonutChart invoices={invoices} />
                </div>

                {invoices.length === 0 ? (
                  <div className="dash-card" style={{ textAlign: "center", padding: 28 }}>
                    <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>No invoices loaded yet</div>
                    <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 14 }}>
                      Load the 5 seeded Sri Lankan export invoices or sign in as SME to submit a new invoice.
                    </div>
                    <button className="btn btn-primary" disabled={busy} onClick={handleLoadDemoData}>
                      Load demo data
                    </button>
                  </div>
                ) : (
                  <div className="command-split">
                    {/* Left: Invoice Table */}
                    <div className="dash-card">
                      <div className="row-between" style={{ marginBottom: 10 }}>
                        <strong style={{ fontSize: 15 }}>Export Invoices</strong>
                        <span style={{ fontSize: 12, color: "var(--muted)" }}>
                          Click any row to inspect Aiken Datum & journey
                        </span>
                      </div>
                      <div className="table-wrap">
                        <table className="inv-table">
                          <thead>
                            <tr>
                              <th>ID</th>
                              <th>SME</th>
                              <th>Buyer</th>
                              <th>Amount</th>
                              <th>Due</th>
                              <th>Risk</th>
                              <th>Status</th>
                              <th>Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {invoices.map((inv) => (
                              <tr
                                key={inv.id}
                                className={inv.id === selectedInvoice?.id ? "selected-row" : ""}
                                onClick={() => setSelectedId(inv.id)}
                              >
                                <td>
                                  <strong>{inv.id}</strong>
                                </td>
                                <td>{inv.sme}</td>
                                <td style={{ color: "var(--muted)" }}>{inv.buyer}</td>
                                <td>
                                  <strong>{money(inv.amountUsd)}</strong>
                                </td>
                                <td>{inv.dueDays}d</td>
                                <td>
                                  <span
                                    className="badge"
                                    style={{
                                      color: inv.risk >= 90 ? "var(--danger)" : inv.risk >= 50 ? "var(--gold)" : "var(--emerald)",
                                      borderColor: "var(--border-glass)",
                                    }}
                                  >
                                    {inv.risk}/99{inv.duplicate ? " ⚠" : ""}
                                  </span>
                                </td>
                                <td>
                                  <span className={`badge badge-${inv.status}`}>{inv.status}</span>
                                </td>
                                <td>{renderRowAction(inv)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Right: Side Detail Panel */}
                    {selectedInvoice && (
                      <aside className="dash-card">
                        <div className="row-between">
                          <div>
                            <strong style={{ fontSize: 16 }}>{selectedInvoice.id}</strong> · {selectedInvoice.sme}
                            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
                              Buyer: {selectedInvoice.buyer} ({selectedInvoice.corridor})
                            </div>
                          </div>
                          <span className={`badge badge-${selectedInvoice.status}`}>{selectedInvoice.status}</span>
                        </div>

                        {/* Horizontal Invoice Journey Stepper */}
                        <div style={{ marginTop: 14, fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>
                          Invoice Journey
                        </div>
                        <div className="journey-stepper">
                          {JOURNEY_STEPS.map((step, idx) => {
                            const currentIdx = JOURNEY_STEPS.indexOf(
                              selectedInvoice.status === "Refunded" ? "Funded" : selectedInvoice.status
                            );
                            const isDone = idx < currentIdx || (selectedInvoice.status === "Repaid" && idx === 3);
                            const isCurrent = idx === currentIdx && selectedInvoice.status !== "Repaid";
                            const { hash, onChain } = getStepTx(selectedInvoice, step);
                            return (
                              <div
                                key={step}
                                className={`journey-step ${isDone ? "done" : ""} ${isCurrent ? "current" : ""}`}
                              >
                                <div className="journey-step-title">{step}</div>
                                {hash ? (
                                  onChain ? (
                                    <a
                                      href={`https://preprod.cardanoscan.io/transaction/${hash}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="journey-step-hash"
                                    >
                                      {hash.slice(0, 10)}… ↗
                                    </a>
                                  ) : (
                                    <div className="journey-step-hash" title="Simulated demo hash">
                                      {hash.slice(0, 10)}… <span className="demo-tag">Demo</span>
                                    </div>
                                  )
                                ) : (
                                  <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>—</div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {(selectedInvoice.duplicate || selectedInvoice.risk >= 90) &&
                          !selectedInvoice.adminApproved && (
                            <div
                              style={{
                                marginBottom: 10,
                                fontSize: 12,
                                color: "var(--danger)",
                                display: "flex",
                                gap: 6,
                                alignItems: "center",
                              }}
                            >
                              <ShieldAlert size={14} /> Flagged for fraud/duplicate review — Admin approval required
                              before minting.
                            </div>
                          )}

                        {/* Action Buttons */}
                        <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
                          {selectedInvoice.status === "Draft" &&
                            (selectedInvoice.duplicate || selectedInvoice.risk >= 90) &&
                            !selectedInvoice.adminApproved &&
                            authUser?.role === "Admin" && (
                              <button
                                className="btn btn-emerald"
                                disabled={busy}
                                onClick={() => triggerAction(`/api/invoices/${selectedInvoice.id}/approve`)}
                              >
                                <ShieldCheck size={14} /> Approve Flagged Invoice
                              </button>
                            )}
                          {selectedInvoice.status === "Draft" && authUser?.role === "SME" && (
                            <button
                              className="btn btn-primary"
                              disabled={
                                busy ||
                                ((selectedInvoice.duplicate || selectedInvoice.risk >= 90) &&
                                  !selectedInvoice.adminApproved)
                              }
                              onClick={() => handleMint(selectedInvoice)}
                            >
                              Mint Invoice NFT {demoMode && <span className="demo-tag">Demo</span>}
                            </button>
                          )}
                          {selectedInvoice.status === "Minted" && authUser?.role === "Investor" && (
                            <button
                              className="btn btn-gold"
                              disabled={busy}
                              onClick={() => handleFundOfferOrSubmit(selectedInvoice)}
                            >
                              {demoMode
                                ? `Fund Escrow (${money(selectedInvoice.amountUsd * (1 - selectedInvoice.discountPct / 100))})`
                                : "Build & Partial-Sign Fund"}
                              {demoMode && <span className="demo-tag">Demo</span>}
                            </button>
                          )}
                          {selectedInvoice.status === "Minted" &&
                            !demoMode &&
                            selectedInvoice.pendingFundTx &&
                            authUser?.role === "SME" && (
                              <button
                                className="btn btn-emerald"
                                disabled={busy}
                                onClick={() => handleFundOfferOrSubmit(selectedInvoice)}
                              >
                                Co-Sign & Submit Fund
                              </button>
                            )}
                          {selectedInvoice.status === "Funded" && authUser?.role === "Buyer" && (
                            <>
                              {!demoMode && !selectedInvoice.escrowTxHash && (
                                <button
                                  className="btn btn-primary"
                                  disabled={busy}
                                  onClick={() => handleLockEscrow(selectedInvoice)}
                                >
                                  Lock Face Value at Script
                                </button>
                              )}
                              <button
                                className="btn btn-emerald"
                                disabled={busy || (!demoMode && !selectedInvoice.escrowTxHash)}
                                onClick={() => handleRepay(selectedInvoice)}
                              >
                                <CheckCircle2 size={14} /> Buyer Repay (Aiken C0)
                              </button>
                              <button
                                className="btn btn-danger"
                                disabled={busy || (!demoMode && !selectedInvoice.escrowTxHash)}
                                onClick={() => handleRefund(selectedInvoice)}
                              >
                                Dispute Refund (Aiken C1)
                              </button>
                            </>
                          )}
                          {!authUser && (
                            <button className="btn btn-ghost" onClick={() => setShowLogin(true)}>
                              <LogIn size={13} /> Sign in as SME / Investor / Buyer / Admin to act
                            </button>
                          )}
                        </div>

                        {/* Aiken Datum */}
                        <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 6 }}>
                          Aiken Escrow Datum (Plutus v3)
                        </div>
                        <pre className="code-block">{JSON.stringify(selectedInvoice.datum, null, 2)}</pre>
                      </aside>
                    )}
                  </div>
                )}

                {/* Flow Diagram Section */}
                <div className="dash-card">
                  <div className="row-between" style={{ marginBottom: 12 }}>
                    <strong style={{ fontSize: 15 }}>CeyFund On-Chain Payment & Token Flow</strong>
                    <span style={{ fontSize: 12, color: "var(--muted)" }}>
                      Atomic swap at funding · Script escrow only at repayment
                    </span>
                  </div>
                  <div className="flow-diagram">
                    <div className="flow-box">
                      <div className="flow-box-title">1. SME Exporter</div>
                      <div className="flow-box-sub">
                        Mints 1 CIP-25 Invoice NFT. Receives advance ADA directly when funded.
                      </div>
                    </div>
                    <div className="flow-arrow">
                      <ArrowRight size={18} />
                      <span>NFT ↔ Advance ADA</span>
                    </div>
                    <div className="flow-box">
                      <div className="flow-box-title">2. Investor</div>
                      <div className="flow-box-sub">
                        Sends discounted advance directly to SME; holds Invoice NFT until maturity.
                      </div>
                    </div>
                    <div className="flow-arrow">
                      <ArrowRight size={18} />
                      <span>Repay (C0) Payout</span>
                    </div>
                    <div className="flow-box">
                      <div className="flow-box-title">3. Escrow Contract</div>
                      <div className="flow-box-sub">
                        Aiken Plutus v3 validator verifies Investor receives ≥ face_value (or Buyer Refund after 30d).
                      </div>
                    </div>
                    <div className="flow-arrow">
                      <ArrowRight size={18} />
                      <span>Locks face_value</span>
                    </div>
                    <div className="flow-box">
                      <div className="flow-box-title">4. International Buyer</div>
                      <div className="flow-box-sub">
                        Locks full face_value at script with inline Datum on due date.
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: SME PORTAL */}
            {tab === "sme" && (
              <>
                {authUser?.role === "SME" ? (
                  <form className="dash-card" onSubmit={handleSubmitInvoice}>
                    <div style={{ fontWeight: 600, marginBottom: 12, fontSize: 15 }}>
                      Submit Export Invoice for AI Risk & Tokenisation <span className="demo-tag">Demo</span>
                    </div>
                    <div className="form-grid">
                      <div className="field">
                        <label>Sri Lankan SME Exporter</label>
                        <input
                          placeholder="e.g. Ratnapura Gems Ltd"
                          value={sme}
                          onChange={(e) => setSme(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label>International Buyer</label>
                        <input
                          placeholder="e.g. Zurich Fine Imports"
                          value={buyer}
                          onChange={(e) => setBuyer(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label>Trade Corridor</label>
                        <select value={corridor} onChange={(e) => setCorridor(e.target.value)}>
                          {Object.keys(corridors).map((c) => (
                            <option key={c} value={c}>
                              {corridors[c].label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label>Invoice Amount (USD)</label>
                        <input
                          type="number"
                          min={100}
                          value={amountUsd}
                          onChange={(e) => setAmountUsd(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label>Payment Tenor (Days)</label>
                        <input
                          type="number"
                          min={7}
                          max={180}
                          value={dueDays}
                          onChange={(e) => setDueDays(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="row-between" style={{ marginTop: 14 }}>
                      <span style={{ fontSize: 12, color: "var(--muted)" }}>
                        Same Buyer + Amount twice triggers AI duplicate flag (requires Admin approval).
                      </span>
                      <button type="submit" className="btn btn-primary" disabled={busy}>
                        Submit & Score Risk
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="dash-card row-between">
                    <span style={{ fontSize: 13, color: "var(--muted)" }}>
                      Sign in as <strong>SME</strong> to submit or mint invoices (current: {authUser?.role || "Guest"}).
                    </span>
                    <button
                      className="btn btn-primary"
                      onClick={() => {
                        setLoginRole("SME");
                        setShowLogin(true);
                      }}
                    >
                      Sign in as SME
                    </button>
                  </div>
                )}

                {invoices.length === 0 ? (
                  <div className="dash-card" style={{ textAlign: "center", padding: 24 }}>
                    <div style={{ marginBottom: 10, color: "var(--muted)" }}>No invoices yet.</div>
                    <button className="btn btn-primary" disabled={busy} onClick={handleLoadDemoData}>
                      Load demo data
                    </button>
                  </div>
                ) : (
                  invoices.map((inv) => {
                    const needsAdmin = (inv.duplicate || inv.risk >= 90) && !inv.adminApproved;
                    return (
                      <div key={inv.id} className="dash-card">
                        <div className="row-between">
                          <div>
                            <strong>{inv.id}</strong> · {inv.sme} → {inv.buyer}
                            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
                              {money(inv.amountUsd)} · {inv.dueDays}d · AI Risk: {inv.risk}/99 ({inv.riskGrade})
                            </div>
                            {needsAdmin && (
                              <div
                                style={{
                                  fontSize: 12,
                                  color: "var(--danger)",
                                  marginTop: 4,
                                  display: "flex",
                                  gap: 4,
                                  alignItems: "center",
                                }}
                              >
                                <ShieldAlert size={13} /> Flagged — requires Admin approval before minting
                              </div>
                            )}
                          </div>
                          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <span className={`badge badge-${inv.status}`}>{inv.status}</span>
                            {inv.status === "Draft" && needsAdmin && authUser?.role === "Admin" && (
                              <button
                                className="btn btn-emerald"
                                disabled={busy}
                                onClick={() => triggerAction(`/api/invoices/${inv.id}/approve`)}
                              >
                                Approve
                              </button>
                            )}
                            {inv.status === "Draft" && authUser?.role === "SME" && (
                              <button
                                className="btn btn-primary"
                                disabled={busy || needsAdmin}
                                onClick={() => handleMint(inv)}
                              >
                                Mint NFT {demoMode && <span className="demo-tag">Demo</span>}
                              </button>
                            )}
                            {inv.status === "Minted" &&
                              !demoMode &&
                              inv.pendingFundTx &&
                              authUser?.role === "SME" && (
                                <button
                                  className="btn btn-emerald"
                                  disabled={busy}
                                  onClick={() => handleFundOfferOrSubmit(inv)}
                                >
                                  Co-Sign Fund
                                </button>
                              )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </>
            )}

            {/* TAB 3: INVESTOR POOL */}
            {tab === "investor" && (
              <>
                <div className="dash-card">
                  <div style={{ fontSize: 13, color: "var(--muted)" }}>
                    Fund verified Sri Lankan export invoices. You send the discounted advance directly to the SME in
                    exchange for the Invoice NFT, and receive 100% face value at maturity via the Aiken escrow.
                  </div>
                </div>
                {invoices.filter((i) => i.status === "Minted").length === 0 ? (
                  <div className="dash-card" style={{ color: "var(--muted)", textAlign: "center", padding: 24 }}>
                    No Minted invoices currently open. Mint a Draft invoice in the SME Portal.
                  </div>
                ) : (
                  invoices
                    .filter((i) => i.status === "Minted")
                    .map((inv) => {
                      const advance = Math.round(inv.amountUsd * (1 - inv.discountPct / 100));
                      const profit = inv.amountUsd - advance;
                      const apy = Math.round((inv.discountPct / inv.dueDays) * 365);
                      return (
                        <div key={inv.id} className="dash-card">
                          <div className="row-between">
                            <div>
                              <strong>{inv.id}</strong> · {inv.sme}
                              <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
                                Buyer: {inv.buyer} ({inv.corridor}) · Maturity {inv.dueDays}d
                              </div>
                            </div>
                            <span className="badge badge-Minted">APY ~{apy}%</span>
                          </div>
                          <div className="row-between" style={{ marginTop: 12 }}>
                            <div style={{ fontSize: 13 }}>
                              Pay <strong>{money(advance)}</strong> → Receive{" "}
                              <strong style={{ color: "var(--emerald)" }}>{money(inv.amountUsd)}</strong> (+
                              {money(profit)} yield)
                            </div>
                            {authUser?.role === "Investor" ? (
                              <button
                                className="btn btn-gold"
                                disabled={busy}
                                onClick={() => handleFundOfferOrSubmit(inv)}
                              >
                                {demoMode ? "Fund Escrow" : "Partial-Sign Fund"}{" "}
                                {demoMode && <span className="demo-tag">Demo</span>}
                              </button>
                            ) : (
                              <button
                                className="btn btn-ghost"
                                onClick={() => {
                                  setLoginRole("Investor");
                                  setShowLogin(true);
                                }}
                              >
                                Sign in as Investor
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                )}
              </>
            )}

            {/* TAB 4: CHAIN LEDGER */}
            {tab === "ledger" && (
              <>
                <div className="dash-card row-between" style={{ fontSize: 12.5 }}>
                  <span>
                    Cardano Preprod Event Feed (
                    {cardanoConfig?.hasBlockfrost ? "Blockfrost Ready" : "No Blockfrost Key"})
                  </span>
                  {demoMode && <span className="demo-tag">Demo</span>}
                </div>
                {ledger.map((evt) => (
                  <div key={evt.id} className="dash-card">
                    <div className="row-between">
                      <strong>
                        {evt.invoiceId} · {evt.type}
                        {!evt.onChain && <span className="demo-tag">Demo</span>}
                      </strong>
                      <span style={{ fontSize: 12, color: "var(--accent)" }}>
                        {evt.onChain ? "Preprod On-Chain" : `Block #${evt.block}`}
                      </span>
                    </div>
                    <div style={{ fontSize: 13, marginTop: 4 }}>{evt.summary}</div>
                    <div className="row-between" style={{ marginTop: 8, fontSize: 11.5, color: "var(--muted)" }}>
                      {evt.onChain ? (
                        <a
                          href={`https://preprod.cardanoscan.io/transaction/${evt.txHash}`}
                          target="_blank"
                          rel="noreferrer"
                          className="mono"
                          style={{ color: "var(--accent)" }}
                        >
                          {evt.txHash.slice(0, 22)}… ↗ CardanoScan
                        </a>
                      ) : (
                        <span className="mono">{evt.txHash.slice(0, 26)}…</span>
                      )}
                      <span>{evt.redeemer ? `Redeemer: ${evt.redeemer}` : "ZK Commitment (Demo)"}</span>
                    </div>
                  </div>
                ))}
              </>
            )}

            {/* TAB 5: AIKEN SMART CONTRACT & LIVE DATUM */}
            {tab === "contract" && (
              <>
                {contractFiles?.scriptAddress && (
                  <div className="dash-card">
                    <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 4 }}>
                      Compiled Aiken Plutus V3 Preprod Script Address
                    </div>
                    <div className="mono" style={{ fontSize: 12, wordBreak: "break-all", color: "var(--accent)" }}>
                      {contractFiles.scriptAddress}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4 }}>
                      Validator Hash: <span className="mono">{contractFiles.scriptHash}</span>
                    </div>
                  </div>
                )}
                {selectedInvoice && (
                  <div className="dash-card">
                    <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 6 }}>
                      Live Plutus v3 Inline Datum ({selectedInvoice.id})
                    </div>
                    <pre className="code-block">{JSON.stringify(selectedInvoice.datum, null, 2)}</pre>
                  </div>
                )}
                <div className="dash-card">
                  <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 6 }}>
                    validators/invoice_escrow.ak (Aiken Plutus v3 Validator)
                  </div>
                  <pre className="code-block">{contractFiles?.aikenCode || "Loading Aiken contract..."}</pre>
                </div>
              </>
            )}
          </>
        )}
      </main>

      {/* Role Login Modal */}
      {showLogin && (
        <div className="modal-backdrop" onClick={() => setShowLogin(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="row-between" style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 16 }}>Role-Based Session Login</strong>
              <span className="demo-tag">Auth</span>
            </div>
            <div className="field" style={{ marginBottom: 12 }}>
              <label>Select Role</label>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                {(["SME", "Investor", "Buyer", "Admin"] as UserRole[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`btn ${loginRole === r ? "btn-primary" : "btn-ghost"}`}
                    onClick={() => {
                      setLoginRole(r);
                      setLoginName(
                        r === "SME"
                          ? "Ceylon Tea Exports"
                          : r === "Investor"
                          ? "LankaYield Fund"
                          : r === "Buyer"
                          ? "Hamburg Tea GmbH"
                          : "CeyFund Admin"
                      );
                    }}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <div className="field" style={{ marginBottom: 14 }}>
              <label>Participant Name</label>
              <input value={loginName} onChange={(e) => setLoginName(e.target.value)} />
            </div>
            <div className="row-between">
              <button type="button" className="btn btn-ghost" onClick={() => setShowLogin(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-emerald" onClick={() => handleLogin(loginRole, loginName)}>
                <LogIn size={14} /> Sign In as {loginRole}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

export default App;
