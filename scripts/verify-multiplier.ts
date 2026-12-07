/**
 * Numerically verifies: token reference price = underlying price x multiplier.
 *
 * For each token we take the Chainlink NAV value at (or just before) the prior
 * regular-session close and divide it by the onchain uiMultiplier(); the result
 * should match the underlying's official close. The underlying close comes from
 * Yahoo Finance's public chart endpoint (used ONLY for this one-off check, not by the app).
 * We also confirm the API's nav_price equals the feed's latest answer.
 *
 * Usage: npm run verify:multiplier -- NVDA SNDK GOOGL META
 */
import { tokenByTicker } from "../src/config/tokens";
import { aggregatorAbi, b20Abi } from "../src/lib/abis";
import { fetchApiTokens } from "../src/lib/server/snapshot";
import { baseClient } from "../src/lib/server/clients";
import { previousRoundId } from "../src/lib/checks/rounds";
import { previousSession } from "../src/lib/market/session";
import { feedToUsd, wadToNumber } from "../src/lib/units";

async function yahooClose(ticker: string, closeAt: Date): Promise<number | null> {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?range=10d&interval=1d`, {
    headers: { "user-agent": "Mozilla/5.0" },
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { chart: { result: { timestamp: number[]; indicators: { quote: { close: number[] }[] } }[] } };
  const r = j.chart.result[0];
  const day = closeAt.toISOString().slice(0, 10);
  for (let i = r.timestamp.length - 1; i >= 0; i--) {
    if (new Date(r.timestamp[i] * 1000).toISOString().slice(0, 10) === day) return r.indicators.quote[0].close[i];
  }
  return null;
}

async function main() {
  const tickers = process.argv.slice(2).length ? process.argv.slice(2) : ["NVDA", "SNDK", "GOOGL", "META"];
  const client = baseClient();
  const api = await fetchApiTokens();
  const prev = previousSession(new Date())!;
  console.log(`Prior session close: ${prev.close.toISOString()} (${prev.date})\n`);
  console.log("ticker | multiplier | feed@close | feed/mult | official close | diff | api nav == feed latest");
  for (const ticker of tickers) {
    const t = tokenByTicker(ticker);
    const [mWad, latest] = await Promise.all([
      client.readContract({ address: t.address, abi: b20Abi, functionName: "uiMultiplier" }),
      client.readContract({ address: t.navFeed, abi: aggregatorAbi, functionName: "latestRoundData" }),
    ]);
    const m = wadToNumber(mWad);
    let rid: bigint | null = latest[0];
    let atClose: number | null = null;
    for (let i = 0; i < 300 && rid !== null; i++) {
      const r = await client.readContract({ address: t.navFeed, abi: aggregatorAbi, functionName: "getRoundData", args: [rid] });
      if (Number(r[3]) <= prev.close.getTime() / 1000) {
        atClose = feedToUsd(r[1]);
        break;
      }
      rid = previousRoundId(rid);
    }
    const official = await yahooClose(ticker, prev.close);
    const implied = atClose !== null ? atClose / m : null;
    const diff = implied && official ? ((implied - official) / official) * 100 : null;
    const nav = api.get(t.address.toLowerCase())?.nav_price;
    console.log(
      `${ticker} | ${m} | ${atClose?.toFixed(4)} | ${implied?.toFixed(4)} | ${official?.toFixed(4)} | ${diff?.toFixed(3)}% | ${nav} vs ${feedToUsd(latest[1])} ${nav === feedToUsd(latest[1]) ? "MATCH" : "DIFF"}`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
