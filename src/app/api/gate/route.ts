import { NextResponse, connection } from "next/server";
import type { Address } from "viem";
import { SEPOLIA_DEPLOYMENT } from "@/config/deployment";
import { STOCK_TOKENS } from "@/config/tokens";
import { marketSessionGateAbi } from "@/lib/contracts/abi";
import { sepoliaClient } from "@/lib/server/clients";

export const maxDuration = 20;

/** Reason enum of MarketSessionGate.isSessionLive, in contract order. */
const GATE_REASONS = [
  "Live",
  "NoSession",
  "BeforeOpenMargin",
  "AfterCloseMargin",
  "FeedStale",
  "FeedNotThisSession",
  "Paused",
  "CorporateActionPending",
  "FeedNotRegistered",
] as const;

let memo: { at: number; body: unknown } | null = null;

/** GET /api/gate — live MarketSessionGate status for every registered token (Base Sepolia). */
export async function GET() {
  await connection();
  const gate = SEPOLIA_DEPLOYMENT.marketSessionGate as Address | null;
  if (!gate) return NextResponse.json({ configured: false });
  if (memo && Date.now() - memo.at < 15_000) return NextResponse.json(memo.body);
  try {
    const client = sepoliaClient();
    const block = await client.getBlock();
    const ts = block.timestamp;
    const per = STOCK_TOKENS.flatMap((t) => [
      { address: gate, abi: marketSessionGateAbi, functionName: "isSessionLive", args: [t.address] } as const,
      { address: gate, abi: marketSessionGateAbi, functionName: "feedOf", args: [t.address] } as const,
      { address: gate, abi: marketSessionGateAbi, functionName: "latestAnswer", args: [t.address] } as const,
      { address: gate, abi: marketSessionGateAbi, functionName: "corporateActionUntil", args: [t.address] } as const,
    ]);
    const res = await client.multicall({
      allowFailure: true,
      blockNumber: block.number,
      contracts: [
        { address: gate, abi: marketSessionGateAbi, functionName: "sessionAt", args: [ts] } as const,
        { address: gate, abi: marketSessionGateAbi, functionName: "openMargin" } as const,
        { address: gate, abi: marketSessionGateAbi, functionName: "closeMargin" } as const,
        { address: gate, abi: marketSessionGateAbi, functionName: "grace" } as const,
        { address: gate, abi: marketSessionGateAbi, functionName: "owner" } as const,
        ...per,
      ] as never,
    });
    const results = res as { status: string; result?: unknown }[];
    const ok = <T,>(i: number): T | null => (results[i]?.status === "success" ? (results[i].result as T) : null);
    const session = ok<{ sessionDate: bigint; openTs: bigint; closeTs: bigint }>(0);
    const tokens = STOCK_TOKENS.map((t, k) => {
      const b = 5 + k * 4;
      const live = ok<readonly [boolean, number]>(b);
      const feed = ok<{ feed: Address; heartbeat: number }>(b + 1);
      const ans = ok<readonly [bigint, bigint]>(b + 2);
      const ca = ok<bigint>(b + 3);
      return {
        ticker: t.ticker,
        symbol: t.symbol,
        token: t.address,
        live: live ? live[0] : false,
        reason: live ? GATE_REASONS[live[1]] ?? `Reason ${live[1]}` : "ReadFailed",
        feed: feed?.feed ?? null,
        heartbeat: feed ? Number(feed.heartbeat) : null,
        answer: ans ? Number(ans[0]) / 1e8 : null,
        updatedAt: ans && ans[1] > 0n ? Number(ans[1]) * 1000 : null,
        corporateActionUntil: ca && ca > 0n ? Number(ca) * 1000 : null,
      };
    });
    const body = {
      configured: true,
      gate,
      scheduler: SEPOLIA_DEPLOYMENT.basketScheduler,
      chainTime: Number(ts) * 1000,
      session:
        session && session.openTs > 0n
          ? { date: Number(session.sessionDate), openTs: Number(session.openTs) * 1000, closeTs: Number(session.closeTs) * 1000 }
          : null,
      params: { openMargin: ok<number>(1), closeMargin: ok<number>(2), grace: ok<number>(3), owner: ok<string>(4) },
      tokens,
    };
    memo = { at: Date.now(), body };
    return NextResponse.json(body);
  } catch (e) {
    return NextResponse.json({ configured: true, gate, error: (e as Error).message.slice(0, 160) });
  }
}
