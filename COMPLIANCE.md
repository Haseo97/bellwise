# Compliance checklist

Maps each item of the official rules (https://www.base.org/stocksmaxxing/rules, Quest Page https://www.base.org/stocksmaxxing) to where it is satisfied.

| # | Requirement | Status | Where |
| --- | --- | --- | --- |
| 1 | Built on / meaningfully integrates with Base; fits Programmable Stock Markets (net-new primitive) | ✅ | Reads Base mainnet tokenized stocks (B20 precompiles, Chainlink NAV feeds, oracle registry, Aerodrome quotes): `src/lib/server/snapshot.ts`. Onchain `BasketScheduler` on Base Sepolia: `contracts/src/BasketScheduler.sol`. Primitive: rule-based themed basket + market-hours-gated execution (`src/lib/basket/generate.ts`, `src/lib/market/session.ts`, `src/lib/checks/`). |
| 2 | Original work; what was built in the Quest Period; pre-existing code; OSS deps + licenses | ✅ | README → “Built during the Quest Period”, “Open-source dependencies”; `SUBMISSION.md`. No pre-existing code. |
| 3 | No IP infringement: no third-party logos; nominative use of tickers/names; permissive fonts/icons | ✅ | Tickers rendered as text monograms (`src/components/Monogram.tsx`); no images/logos in `public/`; the API `icon_url` is never used. Fonts SIL OFL via `next/font` (`src/app/layout.tsx`). Footer states nominative use (`src/components/Footer.tsx`). |
| 4 | No objectionable content, no malware | ✅ | Plain informational UI; no third-party scripts; no trackers. |
| 5 | No unnecessary personal information | ✅ | No accounts, email, name, KYC, cookies or analytics. Wallet address used client-side only (wagmi). Market data fetched server-side; fonts self-hosted. Footer: “No accounts, no analytics, no personal data”. |
| 6 | Legal compliance: footer + pre-trade disclaimer; no return predictions / “guaranteed” / recommendations | ✅ | Exact disclaimer text in `src/components/Footer.tsx` (`DISCLAIMER`), rendered in the footer and above the Buy/Schedule buttons (`src/components/steps/Preview.tsx`). Themes described as “descriptive groupings, not recommendations” (`src/config/themes.ts`, theme picker). Stress test labelled “hypothetical shocks … not a forecast”. No trading for anyone: simulation + testnet paper ledger only (Quest Page: projects enabling trading for US users are not eligible). |
| 7 | No misrepresented relationships | ✅ | Footer `AFFILIATION`: “Independent project. Not affiliated with or endorsed by Base, Coinbase, Chainlink, or any listed company.” The word “official” is not used in the UI. |
| 8 | No claimed rights the asset doesn’t provide | ✅ | Footer: no voting rights, cash dividends reflected via the multiplier, one token is not one share. Preview shows the multiplier per token and “tok ≈ sh” conversions; basket note “Token amount ≠ share count”. |
| 9 | No manipulated metrics | ✅ | No user counts, TVL or testimonials anywhere. Simulated receipts are labelled **SIMULATED**; Sepolia fills labelled “paper ledger, no funds moved”. Execution history shows only real `BasketExecuted` events read from the contract (`src/components/ExecutionHistory.tsx`), with an explicit empty state. Replay mode is bannered “REPLAY of snapshot from <time> — not live data, SIMULATED” and its receipts carry a REPLAY tag (`src/components/steps/Preview.tsx`, `Activity.tsx`). |
| 10 | No purchase required | ✅ | Simulate mode works with no wallet and no funds (default). Sepolia path needs only free testnet ETH. |
| 11 | Submission package | ✅ | `SUBMISSION.md` (pitch, track, Quest-Period work, contract + basescan, live demo URL, repo URL, deadline reminder). Demo video and X post are prepared by the author outside the repo. |

Additional engineering requirements

| Requirement | Status | Where |
| --- | --- | --- |
| Real data, no hardcoded prices; addresses verified | ✅ | `npm run verify:addresses` (all 10 OK on 2026-12-07); prices always fetched live. |
| Multiplier formula verified numerically and documented | ✅ | `npm run verify:multiplier`; table in README. |
| NYSE 2026–2027 holidays + early closes with a test per date, source cited | ✅ | `src/lib/market/nyseCalendar.ts` (cites https://www.nyse.com/trade/hours-calendars), `test/session.test.ts`. |
| Builder Code (ERC-8021) on every transaction | ✅ | `src/lib/builderCode.ts`; `dataSuffix` on wallet writes (`OnchainSchedule.tsx`) and on the keeper wallet client (`src/lib/server/keeper.ts`). Code via `NEXT_PUBLIC_BUILDER_CODE`. |
| No secrets committed | ✅ | `.env*` git-ignored, `.env.example` only; keeper key exists only in `.env.local` / hosting env. |
| Heartbeat-aware oracle freshness, same rule off-chain and onchain | ✅ | `checkOracleFresh` + `checkNavCrossCheck` (`src/lib/checks/index.ts`), used by preview and keeper via `evaluate`; onchain `MarketSessionGate.isSessionLive` (heartbeat + grace, round at/after the attested session open), checked per leg by `BasketScheduler`. |
| Mainnet path: off by default | ✅ | Only rendered (and only bundled) when `NEXT_PUBLIC_MAINNET_EXECUTION=1` (`mainnetExecutionEnabled`, `src/components/App.tsx`); unit-tested. |
| Mainnet path: eligibility self-confirmation | ✅ | Unticked checkbox "I am not a U.S. person and tokenized stocks are available in my jurisdiction." required; kept in component state only, never stored or sent (no KYC, no personal data). |
| Mainnet path: user-signed, no custody | ✅ | Every transaction is sent from the user's wallet via wagmi; the app has no mainnet key and no contract holding funds. The agent/keeper never sends mainnet transactions. |
| Mainnet path: exact approvals | ✅ | `buildApprove(plan.approveAmount)` = sum of leg amounts (never `maxUint256`); unit test asserts approve amount = exact sum. |
| Mainnet path: $25 cap + experimental notice | ✅ | `MAINNET_MAX_USD = 25` enforced in gating (button disabled with reason above the cap); red notice "Experimental, unaudited, use small amounts". |
| Mainnet path: slippage + verified addresses | ✅ | `amountOutMinimum` = fresh quote × (1 − max impact), swap reverts if not met; tokens re-verified against the Coinbase API before building (`/api/verify-tokens`), pools checked against the Aerodrome CL factory; router verified on Sourcify and documented in README. |
| Mainnet receipts are real | ✅ | MAINNET receipts are only written after the user's wallet returns tx hashes, with the amount actually received read from the swap receipt; no pre-filled rows. "Clear simulated receipts" never deletes MAINNET receipts. |
| Mainnet run is real and verified | ✅ | One user-signed $1 run on 2026-12-08 (approve + 5 swaps); every tx checked onchain by `scripts/verify-mainnet-run.ts` (status, router, B20 token out, recipient = signer, received ≥ min, Builder Code, exact approval, allowance back to 0) and recorded from chain data (`src/data/mainnet-runs.json`). README lists the Basescan links. The agent never held a key or sent a transaction. |
| MarketSessionGate powers disclosed | ✅ | README "MarketSessionGate" + `/gate` page: attester can attest/revoke sessions and corporate actions; owner (two-step) manages attesters, feed mappings, margins/grace within caps; calendar is keeper-attested, not trustless. |
| `npm test` and `forge test` green | ✅ | Vitest 131/131; Foundry 78/78 in 3 suites (100% line/branch coverage on all four contracts). |

Changelog: 9 Dec 2026 (UTC), bug fixes after submission (see README "Changes after submission"); compliance items unchanged; Vitest 150/150, Foundry 78/78.
