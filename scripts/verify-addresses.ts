/**
 * Re-verifies every token/feed address in src/config/tokens.ts against official sources:
 *  - api.coinbase.com/v1/tokenized-stocks          (address -> symbol, decimals)
 *  - api.coinbase.com/v1/tokenized-stocks/nav-feeds (address -> Chainlink NAV feed)
 *  - onchain: feed.description() == "Coinbase <TICKER>", token.decimals()
 * Usage: npm run verify:addresses
 */
import { STOCK_TOKENS } from "../src/config/tokens";
import { aggregatorAbi, b20Abi } from "../src/lib/abis";
import { fetchApiTokens } from "../src/lib/server/snapshot";
import { baseClient } from "../src/lib/server/clients";

async function main() {
  const api = await fetchApiTokens();
  const feedsRes = await fetch("https://api.coinbase.com/v1/tokenized-stocks/nav-feeds");
  const feeds = new Map(
    ((await feedsRes.json()) as { nav_feeds: { contract_address: string; nav_feed_address: string }[] }).nav_feeds.map((f) => [
      f.contract_address.toLowerCase(),
      f.nav_feed_address.toLowerCase(),
    ]),
  );
  const client = baseClient();
  let failures = 0;
  for (const t of STOCK_TOKENS) {
    const a = api.get(t.address.toLowerCase());
    const [desc, dec] = await Promise.all([
      client.readContract({ address: t.navFeed, abi: aggregatorAbi, functionName: "description" }),
      client.readContract({ address: t.address, abi: b20Abi, functionName: "decimals" }),
    ]);
    const checks = {
      inApi: Boolean(a),
      symbol: a?.symbol === t.symbol,
      feedMatchesApi: feeds.get(t.address.toLowerCase()) === t.navFeed.toLowerCase(),
      feedDescription: desc === `Coinbase ${t.ticker}`,
      decimals: dec === a?.decimals,
    };
    const ok = Object.values(checks).every(Boolean);
    if (!ok) failures++;
    console.log(`${ok ? "OK  " : "FAIL"} ${t.symbol.padEnd(7)} ${t.address} feed ${t.navFeed} "${desc}" dec=${dec}`, ok ? "" : checks);
  }
  if (failures) {
    console.error(`${failures} token(s) failed verification`);
    process.exit(1);
  }
  console.log("All addresses verified.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
