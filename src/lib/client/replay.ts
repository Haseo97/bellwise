import type { BasketTheme } from "@/config/themes";
import type { Snapshot, TokenSnapshot } from "@/lib/types";

/**
 * Replay mode data: a real Base mainnet snapshot captured by GET /api/snapshot during a regular US session.
 * Replay re-runs the pre-trade checks against it at its capture time. It is never presented as live data
 * and every receipt it produces is SIMULATED.
 */
export interface ReplayData {
  capturedAt: number;
  notionalUsd: number;
  note: string;
  snapshot: Snapshot;
}

/** Loaded on demand so the stored snapshot never ships in the initial bundle. */
export async function loadReplay(): Promise<ReplayData> {
  const mod = await import("@/data/replay-snapshot.json");
  return (mod.default ?? mod) as unknown as ReplayData;
}

export function themeTokensOf(r: ReplayData, theme: BasketTheme): TokenSnapshot[] {
  const want = theme.tokenAddresses.map((a) => a.toLowerCase());
  return want.map((a) => r.snapshot.tokens.find((t) => t.address.toLowerCase() === a)).filter((t): t is TokenSnapshot => !!t);
}
