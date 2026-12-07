import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/Footer";
import { ModeToggle } from "@/components/ModeToggle";
import { GateStatus } from "@/components/gate/GateStatus";
import { SEPOLIA_DEPLOYMENT, basescanSepolia } from "@/config/deployment";
import { REPO_URL } from "@/config/source";

export const metadata: Metadata = {
  title: "MarketSessionGate — for builders · Bellwise",
  description:
    "A reusable onchain market-session primitive on Base: is a tokenized stock's reference price live right now? Session attestation, feed freshness, pause and corporate-action checks in one call.",
};

const SNIPPET = `import {SessionGated} from "bellwise/contracts/src/SessionGated.sol";
import {MarketSessionGate} from "bellwise/contracts/src/MarketSessionGate.sol";

contract MyVault is SessionGated {
    constructor(MarketSessionGate gate) SessionGated(gate) {}

    function rebalance(address token) external onlyDuringSession(token) {
        /* runs only while the token's reference price is live */
    }
}`;

const CHECKS = [
  ["Attested session", "block.timestamp is inside a regular US session attested by the keeper (holidays: no attestation; early closes: 13:00 ET), minus a 5 min margin at the open and close."],
  ["Feed fresh", "The token's Chainlink NAV feed (AggregatorV3Interface) has a round within heartbeat (24 h) + 30 min grace."],
  ["Updated this session", "That round was published at or after this session's 09:30 ET open, so a value held since the previous close never counts."],
  ["Not paused", "The feed's paused() flag is false."],
  ["No corporate action", "No multiplier change within 24 h: read from the B20 token's effectiveAt() where available, else a keeper-attested flag."],
];

export default function GatePage() {
  const gate = SEPOLIA_DEPLOYMENT.marketSessionGate;
  const scheduler = SEPOLIA_DEPLOYMENT.basketScheduler;
  return (
    <>
      <div className="relative z-10 mx-auto w-full max-w-6xl px-5 sm:px-8">
        <header className="flex flex-wrap items-center justify-between gap-3 py-5">
          <Link href="/" className="display text-2xl">
            Bellwise
          </Link>
          <div className="flex items-center gap-3">
            <Link href="/" className="text-sm text-muted hover:text-fg">
              ← Basket app
            </Link>
            <ModeToggle />
          </div>
        </header>

        <main className="min-w-0 space-y-6">
          <section className="pt-4">
            <p className="num text-xs tracking-widest text-muted">FOR BUILDERS · BASE SEPOLIA</p>
            <h1 className="display mt-2 text-4xl break-words sm:text-6xl">
              Market&shy;Session&shy;Gate
            </h1>
            <p className="mt-4 max-w-2xl text-lg text-muted">
              One onchain call that tells your protocol whether a tokenized stock&apos;s reference price is live right now. Bellwise&apos;s
              recurring-buy scheduler is its first integrator; any vault, lender or index on Base can use the same check.
            </p>
          </section>

          <section className="card p-5 sm:p-6" aria-labelledby="checks-h">
            <h2 id="checks-h" className="display text-2xl">
              <code className="num text-xl">isSessionLive(token)</code> is true only if
            </h2>
            <ol className="mt-4 space-y-3 text-sm">
              {CHECKS.map(([t, d], i) => (
                <li key={t} className="grid grid-cols-[1.75rem_1fr] gap-2">
                  <span className="num text-muted">{String(i + 1).padStart(2, "0")}</span>
                  <span>
                    <span className="font-medium">{t}.</span> <span className="text-muted">{d}</span>
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-sm text-muted">
              Otherwise it returns the first failing <code className="num">reason</code>: NoSession, BeforeOpenMargin, AfterCloseMargin,
              FeedStale, FeedNotThisSession, Paused, CorporateActionPending (or FeedNotRegistered).{" "}
              <code className="num">requireSessionLive(token)</code> reverts with a matching custom error.
            </p>
          </section>

          <GateStatus />

          <section className="grid gap-6 lg:grid-cols-2">
            <div className="card min-w-0 p-5 sm:p-6">
              <h2 className="display text-2xl">Integrate in a few lines</h2>
              <pre className="num mt-4 overflow-x-auto rounded-[var(--radius)] bg-bg-2 p-4 text-xs leading-relaxed">
                <code>{SNIPPET}</code>
              </pre>
            </div>
            <div className="card min-w-0 p-5 text-sm sm:p-6">
              <h2 className="display text-2xl">Contracts &amp; trust</h2>
              <ul className="mt-4 space-y-2">
                {gate && (
                  <li>
                    MarketSessionGate:{" "}
                    <a className="num underline" href={basescanSepolia(`address/${gate}`)} target="_blank" rel="noreferrer">
                      {gate.slice(0, 10)}… ↗
                    </a>{" "}
                    ·{" "}
                    <a className="underline" href={`https://repo.sourcify.dev/84532/${gate}`} target="_blank" rel="noreferrer">
                      verified source ↗
                    </a>
                  </li>
                )}
                {scheduler && (
                  <li>
                    BasketScheduler (first integrator):{" "}
                    <a className="num underline" href={basescanSepolia(`address/${scheduler}`)} target="_blank" rel="noreferrer">
                      {scheduler.slice(0, 10)}… ↗
                    </a>
                  </li>
                )}
                <li>
                  <a className="underline" href={`${REPO_URL}/tree/main/contracts/src`} target="_blank" rel="noreferrer">
                    Source on GitHub ↗
                  </a>
                </li>
              </ul>
              <p className="mt-4 text-muted">
                Not trustless. The session calendar is attested by an allowlisted keeper from the NYSE calendar computed off-chain; the
                owner (two-step transfer) can add or remove attesters, register token → feed mappings and heartbeats, and tune margins and
                grace within hard caps. On Base Sepolia the feeds are keeper-maintained mirrors of the Base mainnet Chainlink feeds. Testnet
                demo, unaudited.
              </p>
            </div>
          </section>
        </main>
      </div>
      <Footer />
    </>
  );
}
