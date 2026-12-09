# Bellwise

**One-click themed baskets of tokenized stocks on Base, with recurring buys that execute only while the US market is open — and only after a gap and stress check passes.**

Built for the Base “Stocksmaxxing” Builder Quest, track **Programmable Stock Markets**.

> Not investment advice. Informational and simulation tool. Tokenized stocks are available only to persons in eligible jurisdictions outside the United States. You are responsible for compliance with your local laws.
>
> Independent project. Not affiliated with or endorsed by Base, Coinbase, Chainlink, or any listed company.

- Live demo: https://bellwise.vercel.app
- MarketSessionGate (Base Sepolia): `0xcAb91fE8561762535A4FBC6772E98C4B0c8E09aE` — https://sepolia.basescan.org/address/0xcAb91fE8561762535A4FBC6772E98C4B0c8E09aE · live status: https://bellwise.vercel.app/gate
- BasketScheduler (Base Sepolia, first gate integrator): `0x9f4F8457169a7d1F5A6dBe83Ce903a49Fdf458b4` — https://sepolia.basescan.org/address/0x9f4F8457169a7d1F5A6dBe83Ce903a49Fdf458b4

## What it does

1. **Pick a basket theme** (AI Compute, Big Tech, Frontier, BTC Treasury + Tech). Themes are descriptive groupings, not recommendations.
2. **Set rules**: amount per buy, max % per stock, USDC cash buffer, minimum order size. Weights recompute live while you drag.
3. **Preview with live checks** using real Base mainnet data: token quote vs Chainlink reference price, deviation, multiplier, and a pass/fail chip with a plain-English reason for every pre-trade check.
4. **Buy now (simulate)** or **schedule** daily/weekly/monthly buys. Runs execute **only in the regular US session** (NYSE calendar, holidays, early closes, DST-safe, 5-minute safety margins) and only after every check passes. Skips are logged with the reason.
5. **Execution history** (landing + Activity) lists real `BasketExecuted` events read from the Sepolia contract and verified user-signed Base mainnet runs, with Basescan links. No placeholder rows.
6. **Optional, user-signed Base mainnet execution** (feature flag `NEXT_PUBLIC_MAINNET_EXECUTION`, off by default in production), with one [verified mainnet run](#verified-mainnet-run). See [Mainnet execution (experimental)](#mainnet-execution-experimental).
7. **MarketSessionGate** (`/gate`): the market-hours logic as a reusable onchain primitive for other Base protocols. See [MarketSessionGate](#marketsessiongate).
8. **Replay mode** (preview toggle) re-runs every check against a real mainnet snapshot captured during a regular session (`src/data/replay-snapshot.json`, captured 2026-12-07 12:22 ET). It is bannered "REPLAY … not live data, SIMULATED" so reviewers outside market hours can see a passing run without it ever being presented as live.

### Pre-trade checks

| Check | Rule (defaults, all configurable) |
| --- | --- |
| Market open | 09:30–16:00 America/New_York, Mon–Fri, NYSE holidays + 13:00 early closes for 2026–2027, no execution in the first/last 5 min |
| Oracle fresh | Heartbeat-aware: feed and token not paused, `now − updatedAt ≤ heartbeat (24 h) + grace (30 min)`, and the round is from the current session (at/after the latest 09:30 ET open, never a value frozen since the previous session) |
| API in sync | Chainlink value and the Coinbase API `nav_price` agree within the gap limit (same source, so a sync check; fails closed if the API value is missing) |
| Gap | \|execution quote − reference\| / reference ≤ 1.0% |
| Open gap | if today's first reference print vs prior close > 3%, hold until 30 min after the open |
| Stress | −5 / −10 / −20 % uniform and −30 % on the largest weight; cash must stay ≥ 5 % of value |
| Price impact | quoted impact for the largest leg ≤ 0.5 % |
| Corporate action | skip a token if an ERC-8056 multiplier change takes effect within 24 h or a B20 `Announcement` is still `ANNOUNCED` |

A token whose transfers are paused, whose feed is paused, or which has a pending corporate action is **excluded from the basket with a visible reason**; the rest is re-weighted.

## Data sources (real, read-only)

| Data | Source |
| --- | --- |
| Token list, symbol, decimals, multiplier, `nav_price` | `GET https://api.coinbase.com/v1/tokenized-stocks` (paginated) |
| NAV feed per token | `GET https://api.coinbase.com/v1/tokenized-stocks/nav-feeds` + `src/config/tokens.ts` |
| Reference price | Chainlink NAV feed proxy `latestRoundData()` on Base mainnet (8 decimals, total return) |
| Round history (open-gap) | `getRoundData()` walking back to the prior session close |
| Multiplier / pending change | B20 `uiMultiplier()`, `newUIMultiplier()`, `effectiveAt()` |
| Pause state | B20 `isPaused(TRANSFER/MINT/BURN/SEIZE)`, oracle registry `getOracleParams(token)` at `0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD` |
| Corporate actions | B20 `Announcement` events + `GET /v1/tokenized-stocks/corporate-actions/{uuid}` |
| Execution quote + price impact | Aerodrome MetaDEX Metaquoter `quoteExactInput` (eth_call) on the deepest verified USDC pool (pool discovery via DexScreener; factory verified onchain) |

Tokens are identified **by address**, never by ticker. `npm run verify:addresses` re-checks every token/feed pair against the API and onchain (`feed.description() == "Coinbase <TICKER>"`, decimals).

### Multiplier verification (token reference price = underlying price × multiplier)

`npm run verify:multiplier` takes the Chainlink value at the prior session close, divides by the onchain `uiMultiplier()`, and compares with the official close of the underlying (Yahoo Finance chart endpoint, used only for this one-off check). It also confirms the API `nav_price` equals the feed's latest answer. Result on 2026-12-07 (prior close 2026-12-04 16:00 ET):

| ticker | multiplier | feed @ close | feed / multiplier | official close | diff | API nav == feed |
| --- | --- | --- | --- | --- | --- | --- |
| NVDA | 1.000537939 | 139.2874 | 139.2125 | 138.81 | +0.29 % | match |
| SNDK | **8** | 819.1280 | 102.3910 | 102.46 | −0.07 % | match |
| GOOGL | 1.000377118 | 285.2718 | 285.1643 | 285.39 | −0.08 % | match |
| META | 1.000313792 | 624.3865 | 624.1906 | 625.70 | −0.24 % | match |
| AAPL | 1.000500389 | 346.1331 | 345.9600 | 345.87 | +0.03 % | match |

All within the feed's 0.5 % deviation threshold. SNDK confirms the formula: without the ×8 multiplier the token price would be off by 700 %. The app therefore always converts with the multiplier: shares = tokens × multiplier.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js UI<br/>theme → rules → preview → schedule → activity]
    SIM[Simulated scheduler<br/>localStorage, SIMULATED receipts]
    W[Wallet via wagmi<br/>Base Sepolia, ERC-8021 dataSuffix]
  end
  subgraph Server[Next.js route handlers]
    SNAP[/api/snapshot/]
    KEEP[/api/keeper/]
    LOG[/api/onchain-log/]
  end
  subgraph Mainnet[Base mainnet · read-only]
    API[(Coinbase Tokenized Stocks API)]
    B20[B20 token precompiles]
    CL[Chainlink NAV feeds]
    REG[Oracle registry]
    AERO[Aerodrome Metaquoter]
  end
  subgraph Sepolia[Base Sepolia]
    GATE[MarketSessionGate<br/>attested sessions · feed checks]
    BS[BasketScheduler<br/>paper ledger · SessionGated]
    MF[MockNavFeed ×10<br/>mainnet mirrors]
  end
  GH[GitHub Actions loop<br/>every 5 min] --> KEEP
  UI --> SNAP --> API & B20 & CL & REG & AERO
  UI --> SIM --> SNAP
  W -->|createSchedule| BS
  KEEP -->|mirror feeds| MF
  KEEP -->|attestSessions · attestCorporateAction| GATE
  KEEP -->|execute · reportSkip| BS
  KEEP --> SNAP
  BS -->|isSessionLive per leg| GATE
  GATE -->|latestRoundData / paused| MF
  UI --> LOG --> BS
```

Core logic is pure TypeScript with no I/O and is unit-tested:

| Module | Purpose |
| --- | --- |
| `src/lib/market/session.ts`, `nyseCalendar.ts` | `isUsMarketOpen(now)` → `{ open, reason, nextOpen, nextClose }`, Luxon + IANA zone |
| `src/lib/basket/generate.ts` | equal weight → cap with water-filling → cash buffer → round down to token units → drop dust |
| `src/lib/checks/*` | every pre-trade check, stress scenarios, round-history helpers |
| `src/lib/evaluate.ts` | snapshot + rules + settings → basket + all checks (used by UI and keeper) |
| `src/lib/server/*` | snapshot builder (mainnet reads), keeper |
| `src/lib/mainnet/execution.ts` | mainnet path gating, amount math (exact approval, amountOutMin), tx builders |
| `contracts/` | `MarketSessionGate`, `SessionGated`, `BasketScheduler`, `MockNavFeed`, Foundry tests, deploy script |

### Onchain demo (Base Sepolia) and the market-hours split

`BasketScheduler` is a **paper ledger**: it never holds funds or tokens. It stores schedules (owner, theme, legs = token address + weight, amount, cadence, `nextRunAt`, guardrails) and virtual holdings, and `execute(id, quotes)` is callable by anyone. It inherits `SessionGated` and asks `MarketSessionGate.isSessionLive(token)` for **every leg** (session, margins, freshness, current-session round, pause, corporate action), then checks the quote against the gate's oracle answer (`maxDeviationBps`). It uses the non-reverting `isSessionLive` rather than the `onlyDuringSession` modifier so a failed check can be logged as an `ExecutionSkipped` event with the reason. Malformed calls revert.

Hardening (from an internal audit with PoC tests):

- **Fills are recorded at the oracle price.** The caller's quote is only used for the deviation guard, so nobody can bias recorded fills by picking a quote inside the band.
- **Registered tokens only.** Schedules can only use tokens registered in the gate (8-decimal feeds); minimum $1 per run.
- **No skip spam.** Soft pre-trade failures emit `ExecutionSkipped(reason)` only for the keeper/owner; any other caller gets a `PreTradeCheckFailed` revert. `reportSkip` is keeper-only and throttled to once per 30 min.
- **Untrusted-feed safety.** Oracle calls are gas-capped staticcalls; short return data, reverts and out-of-range answers become `InvalidOracle` skips; `paused()` return data is capped at 32 bytes.
- **Two-step ownership** (`transferOwnership` + `acceptOwnership`) on the scheduler and the mock feeds.
- **Keeper gas budget.** The keeper ignores schedules with unknown feeds and sends at most `KEEPER_TX_BUDGET` (default 6) paid transactions per tick.

The market calendar is split honestly:

- **Off-chain (authoritative):** the keeper runs `isUsMarketOpen` (full NYSE holiday/early-close calendar, DST) and every pre-trade check, and only calls `execute` when all pass. Market-closed and other off-chain skips are written onchain with `reportSkip(reason)` (throttled to once per 30 min).
- **On-chain (guard):** the keeper attests each regular session in `MarketSessionGate` from the same calendar (`attestSessions`; holidays are never attested, early closes carry 13:00 ET). The gate rejects rounds older than heartbeat + grace and rounds published before the session's open. Anyone can call `execute`, but it cannot record a fill outside an attested session or against a stale, frozen or paused feed.

The Sepolia mock feeds mirror the mainnet feeds' answer **and** `updatedAt`, so onchain freshness checks reflect real mainnet staleness.

## MarketSessionGate

`contracts/src/MarketSessionGate.sol` + `SessionGated.sol` turn "only while the market is open" into infrastructure any Base protocol can call. Live status for all ten tokens: [/gate](https://bellwise.vercel.app/gate).

- `attestSession(sessionDate, openTs, closeTs)` / `attestSessions(...)`: allowlisted attesters record regular sessions (date as `YYYYMMDD`, unix open/close). Holidays = no attestation; early closes = earlier `closeTs`; `revokeSession(utcDay)` for corrections. Emits `SessionAttested`.
- `registerFeed(token, feed, heartbeat)`: owner maps a token to its 8-decimal `AggregatorV3Interface` feed and heartbeat. Emits `FeedRegistered`.
- `isSessionLive(token) → (bool live, uint8 reason)`: live only if inside an attested session minus open/close margins (5 min), the feed is not paused, its last round is within `heartbeat + grace` (24 h + 30 min) **and** at/after the session open, and no corporate action is pending within 24 h (B20 `effectiveAt()` where readable, otherwise a keeper-attested `corporateActionUntil`). Reasons: `Live, NoSession, BeforeOpenMargin, AfterCloseMargin, FeedStale, FeedNotThisSession, Paused, CorporateActionPending, FeedNotRegistered`.
- `requireSessionLive(token)` reverts with a matching custom error; `SessionGated.onlyDuringSession(token)` wraps it:

```solidity
contract MyVault is SessionGated {
    constructor(MarketSessionGate gate) SessionGated(gate) {}
    function rebalance(address token) external onlyDuringSession(token) { /* ... */ }
}
```

**Trust assumptions.** Not trustless. (1) **Attesters** (the Bellwise keeper) publish the calendar computed off-chain from the NYSE calendar and keeper-attested corporate actions; a malicious or compromised attester can open or close the gate, but the gate holds no funds. (2) The **owner** (two-step transfer) can add/remove attesters, register/unregister token → feed mappings and heartbeats, and change margins (≤ 1 h), grace (≤ 6 h) and the corporate-action lookahead (≤ 7 days). Owner and attester today: the testnet keeper wallet `0x4Bf77E386A8a10B7f6Da865068e3e313Bb7303eC`. (3) **Feeds**: on Base Sepolia the registered feeds are keeper-maintained `MockNavFeed` mirrors of the Base mainnet Chainlink feeds, keyed by the **mainnet** token addresses. **Known limits:** the calendar is keeper-attested, not derived onchain; unscheduled closures need a `revokeSession`; mainnet Chainlink proxies have no `paused()`, so a mainnet deployment should read pause state from the Coinbase oracle registry instead. Unaudited.

## Mainnet execution (experimental)

Off by default (the public site shows a read-only "Base mainnet execution · off on this deployment" card with the verified run). With `NEXT_PUBLIC_MAINNET_EXECUTION=1` the Preview shows **Execute on Base mainnet**, enabled only when a wallet is connected on Base mainnet (8453), every pre-trade check passes on live data (not replay), the amount is ≤ $25 (`MAINNET_MAX_USD`) and the user ticks "I am not a U.S. person and tokenized stocks are available in my jurisdiction." (not stored, no KYC). Flow (`src/lib/mainnet/execution.ts`, `src/components/onchain/MainnetExecute.tsx`):

1. Re-verify every token against the Coinbase Tokenized Stocks API and nav-feeds endpoint (`/api/verify-tokens`); abort on any mismatch.
2. Split the amount by basket weight; the cash buffer stays in the wallet as USDC.
3. For each leg: verify the pool (`factory()` = Aerodrome Slipstream CL factory `0x9CB220581b91b0C83223012FE69688b92aD07a76`, pair = USDC/token), take a fresh Metaquoter quote, abort if it is more than the gap limit away from the reference, set `amountOutMinimum` = quote × (1 − max impact).
4. One **exact** USDC approval (never unlimited) to the Aerodrome SwapRouter, then one `exactInputSingle` swap per leg. The user signs every transaction; the ERC-8021 Builder Code suffix is appended to each.
5. A **MAINNET** receipt (legs, amounts, tx hashes) is stored in the browser and shown in Activity and the landing Execution history with Basescan links.

Router: **Aerodrome Slipstream SwapRouter `0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418`** — listed in the official Aero docs (https://app.aero.xyz/docs/security, "Aero Slipstream"), source verified on Sourcify (exact match, `SwapRouter`), and `factory()` returns the CL factory that created the tokenized-stock USDC pools (checked onchain). Swaps send an explicit gas limit (estimate × 1.5, min 600k): the pools' swap hook checks `gasleft()`, so a raw wallet estimate can be a few hundred gas short and revert with `IG`. Every quote is refreshed right before its swap. If a run stops after the approval, the card offers a one-click reset of the remaining allowance to 0. The whole flow (exact approval, one swap per leg for all ten tokens, `amountOutMinimum` revert, interrupted run + reset) was also exercised on a local Base mainnet fork with `scripts/fork-mainnet-exec.ts`. Experimental and unaudited: use small amounts.

### Verified mainnet run

One user-signed run on Base mainnet, AI Compute basket, $1 order ($0.90 swapped, $0.10 cash buffer kept as USDC), 2026-12-08 09:43–09:44 ET, wallet [`0x26a8…9858`](https://basescan.org/address/0x26a836E733377A91b89b3a2fBaD24d2D2d179858). Every transaction was checked onchain with `scripts/verify-mainnet-run.ts` (status success, `to` = the router above, token out = a verified B20 address, recipient = the signing wallet, received ≥ `amountOutMinimum`, Builder Code `bc_57otucwv` present, approval = sum of swap inputs, allowance back to 0) and recorded from chain data in `src/data/mainnet-runs.json`:

| Step | Amount | Transaction |
| --- | --- | --- |
| Approve USDC (exact) | 0.90 USDC | [0x2e16badd…](https://basescan.org/tx/0x2e16badd55d2c50dfa3b20ac7e707809de35ff7d625a3ee9045de475b51ef5d1) |
| Swap → NVDAc | 0.18 USDC → 0.00136626 | [0xe63c082c…](https://basescan.org/tx/0xe63c082c32fb7b2123b083e208f901e771ce05f5c34eb61fdbf86d3fea939710) |
| Swap → MSFTc | 0.18 USDC → 0.00038077 | [0xc917371b…](https://basescan.org/tx/0xc917371bf728f00b83185b645ae137c999205696350360304d9146aae2a80e07) |
| Swap → GOOGLc | 0.18 USDC → 0.00062356 | [0xc13346d4…](https://basescan.org/tx/0xc13346d4130dd68d1a43d2a6fed45faef7d7d5e249d430303b39d5790b2d46b2) |
| Swap → METAc | 0.18 USDC → 0.00026993 | [0x06ca650e…](https://basescan.org/tx/0x06ca650e687b99cd6d501ca24702a5714c1f4174625cfa907234f94fe5069943) |
| Swap → SNDKc | 0.18 USDC → 0.00024829 | [0x6a886caa…](https://basescan.org/tx/0x6a886caa434da5e04b27e59e420a5b973524e05607bb91998d643ba75c0a088b) |

The run is shown in the Execution history (landing + Activity) labelled **MAINNET**. In the production build the flag is off; the run was made from a Vercel preview deployment with the flag on.

## Setup

Requirements: Node 20+, npm, Foundry (for contracts).

```bash
npm install
cp .env.example .env.local     # all optional for local read-only use
npm run dev                    # http://localhost:3000
npm test                       # Vitest: calendar, basket, checks, rounds
cd contracts && forge test     # Foundry: every revert/skip path
```

Scripts: `npm run verify:addresses`, `npm run verify:multiplier`, `npx tsx --env-file=.env.local scripts/keeper.ts` (one keeper tick), `npx tsx scripts/feed-update-gaps.ts NVDA AAPL` (how often feeds update in-session), `node scripts/write-deployment.mjs` (writes `src/config/deployment.base-sepolia.json` from the Foundry broadcast).

### Environment variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `BASE_RPC_URL` | server | Base mainnet RPC (default `https://mainnet.base.org`, publicnode fallback) |
| `BASE_LOGS_RPC_URL` | server | RPC with a ≥ 50k-block `eth_getLogs` range for announcement scans (default publicnode) |
| `BASE_SEPOLIA_RPC_URL`, `NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL` | server / client | Base Sepolia RPC (default `https://sepolia.base.org`) |
| `BASE_SEPOLIA_LOGS_RPC_URL` | server | Sepolia RPC for keeper-log `eth_getLogs` (default publicnode) |
| `KEEPER_PRIVATE_KEY`, `KEEPER_ADDRESS` | server | Testnet-only keeper key (mirrors feeds, publishes sessions, executes) |
| `CRON_SECRET` | server + GitHub secret | Bearer token for `GET /api/keeper` |
| `NEXT_PUBLIC_SCHEDULER_ADDRESS` | client | Overrides the deployed scheduler address |
| `NEXT_PUBLIC_BUILDER_CODE` | client + keeper | ERC-8021 Builder Code; appended to every transaction as `dataSuffix` |

Keeper trigger: `.github/workflows/keeper.yml` calls `KEEPER_URL` (e.g. `https://<host>/api/keeper`) with `CRON_SECRET` every 5 minutes. GitHub runs `*/5` schedules best-effort (observed: about twice a day for this repo, which left the Sepolia feed mirrors hours behind), so each run loops for ~5h40m and then dispatches the next run itself; the schedule only restarts the chain if it breaks.

### Deploy the contracts

```bash
cd contracts
forge script script/Deploy.s.sol:Deploy --rpc-url base_sepolia --private-key $KEEPER_PRIVATE_KEY --broadcast
cd .. && node scripts/write-deployment.mjs 84532
```

## Known limitations

- **On-chain market-hours check is keeper-attested.** `MarketSessionGate` enforces attested sessions and oracle freshness; the NYSE holiday logic itself lives off-chain. A compromised keeper key could attest wrong sessions (the Sepolia contracts hold no funds).
- **Mainnet path is experimental**: user-signed, capped at $25 per execution, unaudited, and off by default in production (`NEXT_PUBLIC_MAINNET_EXECUTION`). One small verified run is documented above.
- **Chainlink NAV feeds are deviation-triggered** (0.5 % / 24 h heartbeat). A quiet stock can go hours without a new round while the market is open, so freshness is heartbeat-aware (24 h + 30 min grace) plus a "must be from the current session" rule; the quote-vs-reference gap check (1 %) is the primary guard against a wrong price. A stock that has not moved 0.5 % since the open has no round in the current session yet, so its runs wait until the feed's first in-session update.
- **Execution quotes** come from Aerodrome MetaDEX pools only; if no verified pool exists the price-impact check fails closed.
- **Sepolia is a paper ledger.** No real swaps happen onchain; fills are recorded at the oracle reference price, and the execution quote only has to pass the in-contract deviation check.
- **Monthly cadence is a fixed 30 days**, not a calendar month.
- **Calendar data** covers 2026–2027; outside those years `isUsMarketOpen` blocks execution.
- **Simulated schedules** run only while the page is open (localStorage).

## Built during the Quest Period (Nov 5 – Dec 12, 2026)

Everything in this repository was written during the Quest Period:

- Next.js app: landing, theme picker, rules with live weights, preview with live checks and replay mode, scheduling (simulated + Base Sepolia), activity, execution history and keeper log, wallet connect (Base Account + browser wallets), Glass Desk visual theme with light/dark mode and Motion animations.
- Pure TS core: NYSE session/holiday calendar 2026–2027, basket generation with water-filling cap, all pre-trade checks, stress scenarios, multiplier conversions; Vitest suite.
- Server: mainnet snapshot builder (Coinbase API, B20 reads, Chainlink rounds, oracle registry, Aerodrome quotes, announcement scan), keeper, route handlers.
- Solidity: `MarketSessionGate`, `SessionGated`, `BasketScheduler`, `MockNavFeed`, Foundry tests, deploy script; GitHub Actions keeper workflow.
- Experimental user-signed mainnet execution path (exact approvals, Aerodrome swaps, $25 cap) and the `/gate` builder page.

No pre-existing code was reused.

### Open-source dependencies

| Package | License |
| --- | --- |
| next, react, react-dom | MIT |
| motion (Framer Motion) | MIT |
| viem, wagmi, ox | MIT |
| @tanstack/react-query | MIT |
| luxon | MIT |
| tailwindcss, @tailwindcss/turbopack | MIT |
| vitest, tsx, eslint, eslint-config-next | MIT |
| typescript, @base-org/account | Apache-2.0 |
| forge-std (vendored in `contracts/lib`) | MIT OR Apache-2.0 |
| Fonts: Nunito, IBM Plex Mono | SIL OFL 1.1 |

No logos or third-party imagery are used; tickers are shown as text monograms. Company names and tickers are used only to identify the underlying asset.

## License

MIT

## Changes after submission

Bug fixes only, made on 9–10 Dec 2026 (UTC) after the version tagged [`submission-v1`](https://github.com/Haseo97/bellwise/releases/tag/submission-v1) (`ee2df9c`), plus responsive CSS fixes. No contract was redeployed.

- [`908eb67`](https://github.com/Haseo97/bellwise/commit/908eb67) Dust-only baskets (every leg below the minimum order, invested $0) now show **Nothing to buy** instead of "Blocked by 0 checks"; Buy now, Schedule and mainnet execute are disabled with the reason, and the simulated scheduler and keeper skip such runs with reason `NothingToBuy`.
- [`f840629`](https://github.com/Haseo97/bellwise/commit/f840629) Every leg is formatted the same way everywhere (`NVDA 0.687654 · fill $131.60 · oracle $130.88 (+0.55%)`), from event data only; Execution history no longer showed the oracle price as the fill.
- [`a5adc36`](https://github.com/Haseo97/bellwise/commit/a5adc36) Mainnet path (flag still off in production): `amountOutMin` always comes from the fresh quote minus the slippage tolerance; the re-quote no longer keeps an older, higher minimum, and a leg whose fresh quote breaks the gap or tolerance is skipped with a reason. No transaction was sent.
- [`9807fd9`](https://github.com/Haseo97/bellwise/commit/9807fd9) Execution history lists the 5 most recent Sepolia runs (the log scan now reaches back to the deploy block).
- [`a1c216d`](https://github.com/Haseo97/bellwise/commit/a1c216d) Step changes exit in 120 ms and never fade to an empty frame; reduced motion switches instantly.
- [`35b4372`](https://github.com/Haseo97/bellwise/commit/35b4372) The NAV chip is renamed **API in sync**: the Coinbase API `nav_price` and the Chainlink feed share a source, so it is a sync check (pass/fail unchanged).
