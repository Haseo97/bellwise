import { NextResponse, connection } from "next/server";
import { parseEventLogs, type Address } from "viem";
import { SEPOLIA_DEPLOYMENT } from "@/config/deployment";
import { tokenByAddress } from "@/config/tokens";
import { basketSchedulerAbi } from "@/lib/contracts/abi";
import { sepoliaClient, sepoliaLogsClient } from "@/lib/server/clients";
import { logWindows } from "@/lib/server/logWindows";

export const maxDuration = 30;

const SKIP_REASONS = ["MarketClosed", "StaleOracle", "OraclePaused", "Deviation", "InvalidOracle", "OffchainCheck", "FrozenOracle", "CorporateAction"];
// 50k blocks per eth_getLogs call (accepted by the logs RPC): ~5x fewer calls than 10k, so a full scan fits the function time limit.
const WINDOW = 49_999n;
const MAX_WINDOWS = 400; // 20M blocks; the deploy block ends the scan first
const PARALLEL = 8;

let memo: { at: number; body: unknown } | null = null;

/** GET /api/onchain-log — recent BasketScheduler events on Base Sepolia (keeper log). */
export async function GET() {
  await connection(); // always dynamic: reads live chain state
  const scheduler = SEPOLIA_DEPLOYMENT.basketScheduler as Address | null;
  if (!scheduler) return NextResponse.json({ configured: false, events: [] });
  if (memo && Date.now() - memo.at < 60_000) return NextResponse.json(memo.body);
  try {
    const client = sepoliaLogsClient();
    const head = await client.getBlockNumber();
    const floor = SEPOLIA_DEPLOYMENT.deployBlock;
    const logs = [];
    // Newest first, back to the deploy block, a few windows in parallel.
    const windows = logWindows(head, floor, WINDOW, MAX_WINDOWS);
    for (let i = 0; i < windows.length; i += PARALLEL) {
      const batch = windows.slice(i, i + PARALLEL);
      const res = await Promise.all(batch.map(([fromBlock, toBlock]) => client.getLogs({ address: scheduler, fromBlock, toBlock })));
      logs.push(...res.flat());
      if (logs.length >= 200) break;
    }
    const parsed = parseEventLogs({ abi: basketSchedulerAbi, logs }).filter((ev) =>
      ["ScheduleCreated", "ExecutionSkipped", "BasketExecuted", "LegFilled", "ScheduleCancelled"].includes(ev.eventName),
    );
    // Block timestamps from the regular RPC (block reads there are fast; the logs RPC took ~25 s for them), a few in parallel.
    const reader = sepoliaClient();
    const blocks = new Map<bigint, number>();
    const unique = [...new Set(parsed.map((ev) => ev.blockNumber))];
    for (let i = 0; i < unique.length; i += PARALLEL) {
      const got = await Promise.all(unique.slice(i, i + PARALLEL).map((blockNumber) => reader.getBlock({ blockNumber })));
      for (const b of got) blocks.set(b.number!, Number(b.timestamp));
    }
    const events = [];
    for (const ev of parsed) {
      const a = ev.args as Record<string, unknown>;
      events.push({
        name: ev.eventName,
        id: a.id?.toString(),
        tx: ev.transactionHash,
        block: ev.blockNumber.toString(),
        at: blocks.get(ev.blockNumber)! * 1000,
        reason: ev.eventName === "ExecutionSkipped" ? SKIP_REASONS[Number(a.reason)] : undefined,
        detail: (a.detail as string | undefined) ?? undefined,
        legIndex: a.legIndex !== undefined && (a.legIndex as bigint) < 1000n ? Number(a.legIndex) : undefined,
        run: a.run !== undefined ? Number(a.run) : undefined,
        investedUsd: a.investedUsd6 !== undefined ? Number(a.investedUsd6) / 1e6 : undefined,
        cashUsd: a.cashUsd6 !== undefined ? Number(a.cashUsd6) / 1e6 : undefined,
        ticker: a.token ? tokenByAddress(a.token as string)?.ticker : undefined,
        quote: a.quote8 !== undefined ? Number(a.quote8) / 1e8 : undefined,
        oracle: a.oracle8 !== undefined ? Number(a.oracle8) / 1e8 : undefined,
        units: a.units8 !== undefined ? Number(a.units8) / 1e8 : undefined,
        amountUsd: a.amountUsd6 !== undefined ? Number(a.amountUsd6) / 1e6 : undefined,
      });
    }
    events.sort((x, y) => y.at - x.at);
    // Current onchain schedule state (nextRunAt / runs / active) for the schedules list.
    const ids = [...new Set(events.filter((e) => e.name === "ScheduleCreated").map((e) => e.id!))].slice(0, 50);
    const schedules: Record<string, { nextRunAt: number; runs: number; active: boolean }> = {};
    if (ids.length) {
      const res = await client.multicall({
        allowFailure: true,
        contracts: ids.map((id) => ({ address: scheduler, abi: basketSchedulerAbi, functionName: "getSchedule", args: [BigInt(id)] }) as const),
      });
      res.forEach((r, i) => {
        if (r.status !== "success") return;
        const s = r.result as { nextRunAt: bigint; runs: number; active: boolean };
        schedules[ids[i]] = { nextRunAt: Number(s.nextRunAt) * 1000, runs: Number(s.runs), active: s.active };
      });
    }
    const body = { configured: true, scheduler, events: events.slice(0, 150), schedules };
    memo = { at: Date.now(), body };
    return NextResponse.json(body);
  } catch (e) {
    return NextResponse.json({ configured: true, scheduler, events: [], error: (e as Error).message.slice(0, 160) }, { status: 200 });
  }
}
