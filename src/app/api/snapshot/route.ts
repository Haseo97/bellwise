import { NextResponse, type NextRequest } from "next/server";
import { themeById } from "@/config/themes";
import { buildSnapshot } from "@/lib/server/snapshot";

export const maxDuration = 30;

/**
 * GET /api/snapshot?theme=ai-compute&notional=150
 * Real Base mainnet reference data + execution quotes for a basket theme. Read-only.
 */
export async function GET(req: NextRequest) {
  const themeId = req.nextUrl.searchParams.get("theme") ?? "";
  const theme = themeById(themeId);
  if (!theme) return NextResponse.json({ error: "unknown theme" }, { status: 400 });
  const notional = Math.min(100_000, Math.max(1, Number(req.nextUrl.searchParams.get("notional")) || 100));
  try {
    const snap = await buildSnapshot(theme.tokenAddresses, Math.round(notional));
    return NextResponse.json(snap, { headers: { "cache-control": "public, s-maxage=20, stale-while-revalidate=40" } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message.slice(0, 200) }, { status: 502 });
  }
}
