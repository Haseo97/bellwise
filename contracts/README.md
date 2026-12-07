# Bellwise contracts (Foundry)

On-chain demo for Bellwise: recurring buys of themed baskets of Coinbase tokenized stocks that execute only
during the regular US equity session and only after pre-trade checks pass.

> **Paper ledger.** Deployed on Base Sepolia (chainId 84532). `BasketScheduler` holds **no funds and no
> tokens**: it records schedules and *virtual* holdings and emits events. Real tokenized stocks live on Base
> mainnet; their Chainlink NAV feeds are mirrored to Sepolia by an off-chain keeper into `MockNavFeed`s.

## Contracts

| File | Purpose |
| --- | --- |
| `src/MarketSessionGate.sol` | Reusable market-session primitive: attesters record regular sessions (`attestSession(s)`, holidays = none, early closes = earlier close), owner maps token → feed + heartbeat (`registerFeed`), `isSessionLive(token)` returns `(live, reason)`, `requireSessionLive(token)` reverts with a matching custom error. Two-step ownership. |
| `src/SessionGated.sol` | Abstract base with `modifier onlyDuringSession(address token)` for integrators. |
| `src/BasketScheduler.sol` | Schedules (token legs, cadence, guardrails), per-leg `isSessionLive` check against the gate, quote-vs-oracle deviation guard, virtual holdings, `reportSkip` for off-chain skip reasons. First `SessionGated` integrator. |
| `src/MockNavFeed.sol` | AggregatorV3-compatible mirror of a mainnet NAV feed (8 decimals) + `paused()`. Updated by the keeper (`updater`). |
| `src/interfaces/INavFeed.sol` | `AggregatorV3Interface` + `paused()`. |
| `script/Deploy.s.sol` | Deploys the gate, the scheduler and 10 feed mirrors (NVDAc, MSFTc, GOOGLc, METAc, SNDKc, TSLAc, SPCXc, MSTRc, AAPLc, AMZNc) and registers mainnet token → mirror feed. |

`isSessionLive(token)` is true only if: `block.timestamp` is inside an attested session minus the open/close margins
(5 min each); the feed is registered and not paused; its last round is within `heartbeat + grace` (24 h + 30 min) and at
or after the session's open; and no corporate action is pending within 24 h (B20 `effectiveAt()` if the token exposes it,
else a keeper-attested `corporateActionUntil`). Reasons: `Live, NoSession, BeforeOpenMargin, AfterCloseMargin, FeedStale,
FeedNotThisSession, Paused, CorporateActionPending, FeedNotRegistered`. Sessions are keyed by UTC day (a US regular
session never crosses UTC midnight). The authoritative NYSE holiday/early-close logic lives off-chain in the keeper;
the gate is keeper-attested, not trustless.

`BasketScheduler` records fills at the gate's oracle price (the caller's quote only feeds the deviation guard). Soft
failures emit `ExecutionSkipped` and return `false` without changing state when called by the keeper/owner, and revert
with `PreTradeCheckFailed` for anyone else; malformed calls revert. Ownership transfer is two-step on all contracts.

## Setup

Foundry v1.x. `forge-std` is vendored in `lib/forge-std` (no git submodule).

```bash
cd contracts
forge build
forge test -vv
forge fmt --check
```

## Deploy (Base Sepolia)

The key is supplied by the CLI only (never stored in this repo). Use a keystore account
(`cast wallet import deployer --interactive`) or `--private-key` / `--ledger`.

```bash
cd contracts
export KEEPER_ADDRESS=0xYourKeeper          # optional, defaults to the deployer
export ETHERSCAN_API_KEY=...                # Etherscan v2 key, needed only for --verify on Basescan
# base_sepolia = https://sepolia.base.org (see foundry.toml [rpc_endpoints])
forge script script/Deploy.s.sol:Deploy \
  --rpc-url base_sepolia \
  --account deployer \
  --broadcast --verify
```

Omit `--broadcast` for a dry-run simulation. The script logs the gate, scheduler and per-token feed addresses; `node ../scripts/write-deployment.mjs 84532`
writes them into the app config. Deployment artifacts land in `broadcast/` (git-ignored).

## Export ABIs to the app

```bash
forge build && node scripts/export-abi.mjs   # writes ../src/lib/contracts/abi.ts
```
