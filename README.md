# CeyFund 3D · InvoiceChain on Cardano

Get paid today, not in 90 days. Tokenised invoice financing for Sri Lankan SMEs on Cardano, featuring an interactive **Three.js 3D Global Trade & Escrow Command Center**, **AI Risk & Duplicate Fraud Engine**, and **Aiken Plutus v3 Smart Contract**.

## Quick Start (Full-Stack 3D Web App)

```bash
npm install
npm run dev
```

- Frontend (Vite + React + Three.js): `http://localhost:5173`
- Backend API (Express): `http://localhost:3001`

### Production Build
```bash
npm run build
npm run server
```

## Smart Contract (Aiken Plutus v3)
- Contract: `invoice_escrow.ak`
- Config: `aiken.toml`

```bash
aiken check      # run the unit tests
aiken build      # writes plutus.json (the compiled validator)
```

## Features
- **Interactive 3D Trade Globe**: Colombo export hub connected via glowing 3D Bezier arcs to Hamburg, Dubai, London, Singapore, Tokyo, and New York, with clickable 3D Invoice Crystals and a gyroscopic Cardano Escrow Core.
- **SME Portal**: Submit export invoices, run multi-factor AI risk scoring & duplicate fraud detection, and mint invoice NFTs.
- **Investor Pool**: Fund minted invoices at risk-adjusted discounts with 1% Reserve Pool protection.
- **Chain Ledger & Aiken Inspector**: Live Cardano Preprod event feed, Midnight ZK proof commitments, and live Plutus v3 inline Datum viewer.
