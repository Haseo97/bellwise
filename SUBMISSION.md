# Submission — Bellwise

**Track:** Programmable Stock Markets

## Pitch

Bellwise turns a theme into a rule-based basket of tokenized stocks on Base and schedules recurring buys that execute **only while the regular US equity session is open**. Pick a theme (e.g. AI Compute), set a max % per stock and a USDC cash buffer, and Bellwise builds capped, multiplier-aware weights from real Base mainnet data. Before any run it checks the NYSE calendar (holidays, early closes, DST), heartbeat-aware Chainlink oracle freshness (24 h heartbeat + grace, current-session rounds only) with a Coinbase `nav_price` cross-check and pause state, the gap between the Aerodrome execution quote and the Chainlink reference, the opening gap, price impact, a basket stress test, and pending corporate actions — and logs every skip with a plain-English reason. Simulation works with no wallet; schedules can also live onchain in a Base Sepolia `BasketScheduler` executed by a keeper. The market-hours logic is also exposed as **`MarketSessionGate`**, a reusable onchain primitive (`isSessionLive(token)` / `onlyDuringSession(token)`) that any Base protocol can call; Bellwise's scheduler is its first integrator.

## What was built during the Quest Period (Nov 5 – Dec 12, 2026)

- Next.js app (theme picker → rules with live weights → preview with live checks → schedule → activity/keeper log), Motion animations, Glass Desk visual theme.
- Pure TypeScript core with Vitest tests: `isUsMarketOpen` with the NYSE 2026–2027 holiday/early-close calendar, water-filling basket generator, all pre-trade checks, stress scenarios, ERC-8056 multiplier conversions.
- Mainnet data layer: Coinbase Tokenized Stocks API, B20 precompile reads, Chainlink NAV feeds and round history, Coinbase oracle registry pause flag, Aerodrome MetaDEX quotes, B20 `Announcement` scan + corporate-actions API.
- Solidity (Foundry): `MarketSessionGate` (attested sessions, margins, heartbeat-aware current-session feed checks, pause and corporate-action flags, custom-error reasons) + `SessionGated` modifier; `BasketScheduler` paper ledger gated per leg by the gate, oracle-price fills, a feed allowlist and spam-resistant skips (hardened after an internal audit), `MockNavFeed` mirrors, tests for every revert/skip path (100% line/branch coverage), deploy script.
- Keeper (route handler + a self-chaining GitHub Actions loop, every 5 min) that mirrors mainnet feeds to Sepolia, attests sessions and corporate actions in the gate, and calls `execute` only when every off-chain check passes; ERC-8021 Builder Code `dataSuffix` on every transaction.
- `/gate` page for builders (live `isSessionLive` table, integration snippet, trust assumptions).
- Experimental, flag-gated, user-signed Base mainnet execution: exact USDC approval, one Aerodrome swap per leg with `amountOutMin` from a fresh quote, $25 cap, token addresses re-verified against the Coinbase API; off by default in production. One real user-signed run (AI Compute, $1) on 2026-12-08, verified onchain: approve https://basescan.org/tx/0x2e16badd55d2c50dfa3b20ac7e707809de35ff7d625a3ee9045de475b51ef5d1 + 5 swaps (links in the README).

No pre-existing code. Open-source dependencies and licenses are listed in the README.

## Links

- MarketSessionGate (Base Sepolia): `0xcAb91fE8561762535A4FBC6772E98C4B0c8E09aE` — https://sepolia.basescan.org/address/0xcAb91fE8561762535A4FBC6772E98C4B0c8E09aE
- BasketScheduler (Base Sepolia): `0x9f4F8457169a7d1F5A6dBe83Ce903a49Fdf458b4` — https://sepolia.basescan.org/address/0x9f4F8457169a7d1F5A6dBe83Ce903a49Fdf458b4
- Gate status page: https://bellwise.vercel.app/gate
- Live demo: https://bellwise.vercel.app
- Repo: https://github.com/Haseo97/bellwise

## Reminder

- Submit via the form on the Quest Page (https://www.base.org/stocksmaxxing) **before Dec 12, 2026, 11:59 PM UTC**.
- One submission per track. Use the same identity throughout (same X account and form details).
