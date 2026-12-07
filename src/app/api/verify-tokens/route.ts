import { NextResponse, type NextRequest } from "next/server";
import { tokenByAddress } from "@/config/tokens";
import { fetchApiTokens } from "@/lib/server/snapshot";

export const maxDuration = 20;

/**
 * GET /api/verify-tokens?addresses=0x..,0x.. — re-verifies basket tokens against the Coinbase Tokenized Stocks API
 * right before a mainnet transaction is built: the address must be listed, with the expected symbol, 8 decimals and
 * NAV feed. Any mismatch aborts the mainnet execution client-side.
 */
export async function GET(req: NextRequest) {
  const addrs = (req.nextUrl.searchParams.get("addresses") ?? "").split(",").filter(Boolean).slice(0, 10);
  if (!addrs.length) return NextResponse.json({ ok: false, mismatches: ["no addresses"] }, { status: 400 });
  try {
    const [api, feedsRes] = await Promise.all([
      fetchApiTokens(),
      fetch("https://api.coinbase.com/v1/tokenized-stocks/nav-feeds", { cache: "no-store" }).then((r) => r.json() as Promise<{ nav_feeds: { contract_address: string; nav_feed_address: string }[] }>),
    ]);
    const feeds = new Map(feedsRes.nav_feeds.map((f) => [f.contract_address.toLowerCase(), f.nav_feed_address.toLowerCase()]));
    const mismatches: string[] = [];
    const checked = addrs.map((a) => {
      const cfg = tokenByAddress(a);
      const listed = api.get(a.toLowerCase());
      if (!cfg) mismatches.push(`${a}: not a Bellwise token`);
      else if (!listed) mismatches.push(`${cfg.ticker}: address not listed by the Coinbase Tokenized Stocks API`);
      else {
        if (listed.symbol !== cfg.symbol) mismatches.push(`${cfg.ticker}: API symbol ${listed.symbol} != ${cfg.symbol}`);
        if (listed.decimals !== 8) mismatches.push(`${cfg.ticker}: API decimals ${listed.decimals} != 8`);
        if (feeds.get(a.toLowerCase()) !== cfg.navFeed.toLowerCase()) mismatches.push(`${cfg.ticker}: NAV feed mismatch`);
      }
      return { address: a, ticker: cfg?.ticker ?? null, symbol: listed?.symbol ?? null };
    });
    return NextResponse.json({ ok: mismatches.length === 0, mismatches, checked, source: "api.coinbase.com/v1/tokenized-stocks" });
  } catch (e) {
    return NextResponse.json({ ok: false, mismatches: [`verification unavailable: ${(e as Error).message.slice(0, 120)}`] });
  }
}
