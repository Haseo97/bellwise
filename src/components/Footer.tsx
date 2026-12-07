import { BUILD_COMMIT, BUILD_COMMIT_URL, CONTRACT_SOURCE_URL, CONTRACT_URL, REPO_URL } from "@/config/source";

export const DISCLAIMER =
  "Not investment advice. Informational and simulation tool. Tokenized stocks are available only to persons in eligible jurisdictions outside the United States. You are responsible for compliance with your local laws.";

export const AFFILIATION = "Independent project. Not affiliated with or endorsed by Base, Coinbase, Chainlink, or any listed company.";

export function Footer() {
  return (
    <footer className="relative z-10 mx-auto mt-24 w-full max-w-6xl border-t border-line px-5 py-10 text-xs leading-relaxed text-muted sm:px-8">
      <p className="max-w-3xl">{DISCLAIMER}</p>
      <p className="mt-2 max-w-3xl">{AFFILIATION}</p>
      <p className="mt-2 max-w-3xl">
        Tokens represent economic exposure via a multiplier (shares per token); one token is not one share. Tokens carry no voting
        rights, and cash dividends are not paid out: they are reflected by increasing the multiplier. Ticker symbols and company names
        are used only to identify the underlying asset. Prices shown are reference values and quotes, not guarantees of execution.
      </p>
      <p className="mt-4">
        Data: Coinbase Tokenized Stocks API, Chainlink NAV feeds and Aerodrome quotes on Base mainnet (read-only). Onchain schedules:
        Base Sepolia testnet. No accounts, no analytics, no personal data — your wallet address stays in your browser.
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className="font-medium text-fg">Open source</span>
        <a href={REPO_URL} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-fg">
          Source code on GitHub ↗
        </a>
        {BUILD_COMMIT && (
          <a href={BUILD_COMMIT_URL} target="_blank" rel="noreferrer" className="num underline underline-offset-4 hover:text-fg">
            This build: commit {BUILD_COMMIT.slice(0, 7)} ↗
          </a>
        )}
        {CONTRACT_URL && (
          <a href={CONTRACT_URL} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-fg">
            Contract on Basescan ↗
          </a>
        )}
        {CONTRACT_SOURCE_URL && (
          <a href={CONTRACT_SOURCE_URL} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-fg">
            Verified contract source (Sourcify) ↗
          </a>
        )}
        <a href="/gate" className="underline underline-offset-4 hover:text-fg">
          MarketSessionGate (for builders)
        </a>
        <span>MIT license</span>
      </div>
    </footer>
  );
}
