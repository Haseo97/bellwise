/**
 * Keeper: mirrors mainnet NAV feeds to the Sepolia mocks, attests NYSE sessions in MarketSessionGate,
 * and for each due schedule runs getExecutionWindow + every pre-trade check, then calls execute() only
 * when all pass. Every skip is recorded onchain via reportSkip() (throttled) with its reason.
 */
import { createWalletClient, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { DEFAULT_CHECKS, type CheckSettings } from "@/config/defaults";
import { SEPOLIA_DEPLOYMENT } from "@/config/deployment";
import { tokenByAddress, tokenByTicker } from "@/config/tokens";
import { basketSchedulerAbi, marketSessionGateAbi, mockNavFeedAbi } from "@/lib/contracts/abi";
import { aggregatorAbi, b20Abi, oracleRegistryAbi, ORACLE_REGISTRY } from "@/lib/abis";
import { NOTHING_TO_BUY } from "@/lib/basket/generate";
import { evaluate } from "@/lib/evaluate";
import { gateSessionAttestations, getExecutionWindow, shouldReportClosedSkip } from "@/lib/market/session";
import { DATA_SUFFIX } from "@/lib/builderCode";
import { baseClient, sepoliaClient } from "./clients";
import { buildSnapshot } from "./snapshot";

export interface KeeperAction {
  kind: "mirror" | "sessions" | "execute" | "skip" | "noop" | "error";
  detail: string;
  tx?: Hex;
}

function keeperWallet() {
  const pk = process.env.KEEPER_PRIVATE_KEY as Hex | undefined;
  if (!pk) throw new Error("KEEPER_PRIVATE_KEY not set");
  const account = privateKeyToAccount(pk);
  return createWalletClient({
    account,
    chain: baseSepolia,
    transport: http(process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org"),
    dataSuffix: DATA_SUFFIX,
  });
}

export async function runKeeper(now = new Date()): Promise<KeeperAction[]> {
  const actions: KeeperAction[] = [];
  const scheduler = SEPOLIA_DEPLOYMENT.basketScheduler as Address | null;
  if (!scheduler) return [{ kind: "error", detail: "scheduler not configured" }];
  const sep = sepoliaClient();
  const main = baseClient();
  const wallet = keeperWallet();
  const send = async (args: Parameters<typeof wallet.writeContract>[0]) => {
    const hash = await wallet.writeContract(args);
    await sep.waitForTransactionReceipt({ hash, timeout: 60_000 });
    return hash;
  };

  // 1. Mirror mainnet NAV feeds -> Sepolia mocks (answer + mainnet updatedAt + pause flag).
  const feeds = Object.entries(SEPOLIA_DEPLOYMENT.feeds);
  const [mainReads, mockReads] = await Promise.all([
    main.multicall({
      allowFailure: true,
      contracts: feeds.flatMap(([ticker]) => {
        const t = tokenByTicker(ticker);
        return [
          { address: t.navFeed, abi: aggregatorAbi, functionName: "latestRoundData" },
          { address: ORACLE_REGISTRY, abi: oracleRegistryAbi, functionName: "getOracleParams", args: [t.address] },
        ] as const;
      }),
    }),
    sep.multicall({
      allowFailure: true,
      contracts: feeds.flatMap(([, feed]) => [
        { address: feed, abi: mockNavFeedAbi, functionName: "latestRoundData" },
        { address: feed, abi: mockNavFeedAbi, functionName: "paused" },
      ]),
    }),
  ]);
  for (let i = 0; i < feeds.length; i++) {
    const [ticker, feed] = feeds[i];
    const ml = mainReads[2 * i];
    const mr = mainReads[2 * i + 1];
    const sl = mockReads[2 * i];
    const sp = mockReads[2 * i + 1];
    if (ml.status !== "success") continue;
    const [, answer, , updatedAt] = ml.result as readonly [bigint, bigint, bigint, bigint, bigint];
    const mockUpdated = sl.status === "success" ? (sl.result as readonly bigint[])[3] : 0n;
    try {
      if (updatedAt > mockUpdated) {
        const tx = await send({ address: feed, abi: mockNavFeedAbi, functionName: "setRound", args: [answer, updatedAt] } as never);
        actions.push({ kind: "mirror", detail: `${ticker} ${Number(answer) / 1e8} @ ${new Date(Number(updatedAt) * 1000).toISOString()}`, tx });
      }
      const paused = mr.status === "success" ? (mr.result as readonly [bigint, boolean])[1] : false;
      if (sp.status === "success" && (sp.result as boolean) !== paused) {
        const tx = await send({ address: feed, abi: mockNavFeedAbi, functionName: "setPaused", args: [paused] } as never);
        actions.push({ kind: "mirror", detail: `${ticker} paused=${paused}`, tx });
      }
    } catch (e) {
      actions.push({ kind: "error", detail: `mirror ${ticker}: ${(e as Error).message.slice(0, 120)}` });
    }
  }

  // 2. MarketSessionGate: attest the next 14 days of NYSE sessions (holidays omitted, early closes earlier)
  //    if the far end is missing, and mirror pending multiplier changes as keeper-attested corporate actions.
  const gate = SEPOLIA_DEPLOYMENT.marketSessionGate as Address | null;
  if (gate) {
    try {
      const sessions = gateSessionAttestations(now, 14);
      const last = sessions[sessions.length - 1];
      if (last) {
        const s = (await sep.readContract({ address: gate, abi: marketSessionGateAbi, functionName: "sessionAt", args: [BigInt(last.openTs)] })) as {
          openTs: bigint;
        };
        if (Number(s.openTs) !== last.openTs) {
          const tx = await send({
            address: gate,
            abi: marketSessionGateAbi,
            functionName: "attestSessions",
            args: [sessions.map((x) => BigInt(x.date)), sessions.map((x) => BigInt(x.openTs)), sessions.map((x) => BigInt(x.closeTs))],
          } as never);
          actions.push({ kind: "sessions", detail: `attested ${sessions.length} sessions ${sessions[0].date}…${last.date}`, tx });
        }
      }
    } catch (e) {
      actions.push({ kind: "error", detail: `sessions: ${(e as Error).message.slice(0, 120)}` });
    }
    try {
      const tickers = Object.keys(SEPOLIA_DEPLOYMENT.feeds);
      const toks = tickers.map((t) => tokenByTicker(t).address);
      const [eff, cur] = await Promise.all([
        main.multicall({ allowFailure: true, contracts: toks.map((a) => ({ address: a, abi: b20Abi, functionName: "effectiveAt" }) as const) }),
        sep.multicall({
          allowFailure: true,
          contracts: toks.map((a) => ({ address: gate, abi: marketSessionGateAbi, functionName: "corporateActionUntil", args: [a] }) as const),
        }),
      ]);
      const nowSec = Math.floor(now.getTime() / 1000);
      for (let i = 0; i < toks.length; i++) {
        if (eff[i].status !== "success" || cur[i].status !== "success") continue;
        const effectiveAt = Number(eff[i].result as bigint);
        const want = effectiveAt > nowSec && effectiveAt - nowSec <= 86_400 ? effectiveAt : 0;
        const have = Number(cur[i].result as bigint);
        if (want !== have && !(want === 0 && have <= nowSec)) {
          const tx = await send({ address: gate, abi: marketSessionGateAbi, functionName: "attestCorporateAction", args: [toks[i], BigInt(want)] } as never);
          actions.push({ kind: "sessions", detail: `${tickers[i]} corporate action until ${want ? new Date(want * 1000).toISOString() : "cleared"}`, tx });
        }
      }
    } catch (e) {
      actions.push({ kind: "error", detail: `corporate actions: ${(e as Error).message.slice(0, 120)}` });
    }
  }

  // 3. Due schedules.
  const count = Number(await sep.readContract({ address: scheduler, abi: basketSchedulerAbi, functionName: "scheduleCount" }));
  const market = getExecutionWindow(now, DEFAULT_CHECKS.sessionMarginMinutes);
  // Gas budget per tick: schedule creation is permissionless, so cap paid transactions per run.
  let txBudget = Number(process.env.KEEPER_TX_BUDGET ?? 6);
  const firstId = Math.max(1, count - Number(process.env.KEEPER_SCAN_LIMIT ?? 100) + 1);
  for (let id = firstId; id <= count; id++) {
    try {
      const due = await sep.readContract({ address: scheduler, abi: basketSchedulerAbi, functionName: "isDue", args: [BigInt(id)] });
      if (!due) continue;
      const s = (await sep.readContract({ address: scheduler, abi: basketSchedulerAbi, functionName: "getSchedule", args: [BigInt(id)] })) as {
        amountUsd6: bigint;
        maxDeviationBps: number;
        cashBufferBps: number;
        maxPerStockBps: number;
        lastSkipReportAt: bigint;
      };
      const canReport = Number(s.lastSkipReportAt) + 30 * 60 <= Math.floor(now.getTime() / 1000);

      // Only service schedules whose legs are all known Bellwise tokens (never pay gas for junk schedules).
      const legs = (await sep.readContract({ address: scheduler, abi: basketSchedulerAbi, functionName: "getLegs", args: [BigInt(id)] })) as {
        token: Address;
        weightBps: number;
      }[];
      const tickers = legs.map((l) => tokenByAddress(l.token)?.ticker);
      if (tickers.some((t) => !t)) {
        actions.push({ kind: "noop", detail: `#${id} ignored: unknown leg token` });
        continue;
      }

      if (!market.open) {
        // One skip per closed period (not every 30 min overnight / over the weekend).
        if (!shouldReportClosedSkip(Number(s.lastSkipReportAt), now)) {
          actions.push({ kind: "noop", detail: `#${id} ${market.detail} (skip already reported for this closed period)` });
          continue;
        }
        if (canReport && txBudget-- > 0) {
          const why = `${market.detail} ${market.headline}. ${market.subline}.`;
          const tx = await send({ address: scheduler, abi: basketSchedulerAbi, functionName: "reportSkip", args: [BigInt(id), `Off-chain check: ${why}`] } as never);
          actions.push({ kind: "skip", detail: `#${id} ${why}`, tx });
        } else actions.push({ kind: "noop", detail: `#${id} ${market.detail} (skip already reported)` });
        continue;
      }

      const amountUsd = Number(s.amountUsd6) / 1e6;
      const maxLegUsd = Math.max(...legs.map((l) => (amountUsd * l.weightBps) / 10000));
      const snap = await buildSnapshot(tickers.map((t) => tokenByTicker(t!).address), Math.max(1, Math.round(maxLegUsd)), now);
      const settings: CheckSettings = {
        ...DEFAULT_CHECKS,
        // Same freshness rule as MarketSessionGate (24 h heartbeat + 30 min grace, current-session rounds).
        maxGapPct: s.maxDeviationBps / 100,
      };
      const ev = evaluate(
        snap.tokens,
        { amountUsd, maxPerStockPct: s.maxPerStockBps / 100, cashBufferPct: s.cashBufferBps / 100, minOrderUsd: 0 },
        settings,
        now,
      );
      // Nothing investable (e.g. every leg rounds to zero): never send an empty execute(); log the skip.
      if (ev.nothingToBuy) {
        const why = `${NOTHING_TO_BUY}: ${ev.nothingToBuy}`;
        if (canReport && txBudget-- > 0) {
          const tx = await send({ address: scheduler, abi: basketSchedulerAbi, functionName: "reportSkip", args: [BigInt(id), `Off-chain check: ${why}`] } as never);
          actions.push({ kind: "skip", detail: `#${id} ${why}`, tx });
        } else actions.push({ kind: "noop", detail: `#${id} ${why} (skip already reported)` });
        continue;
      }
      // Token-level exclusions (pause / corporate action) cannot change onchain weights: skip the whole run.
      const excluded = ev.tokens.filter((t) => t.excludedReason);
      const reasons = [...excluded.map((t) => `${t.token.ticker}: ${t.excludedReason}`), ...ev.blockingReasons];
      if (!ev.canExecute || excluded.length) {
        if (canReport && txBudget-- > 0) {
          const tx = await send({
            address: scheduler,
            abi: basketSchedulerAbi,
            functionName: "reportSkip",
            args: [BigInt(id), `Off-chain check: ${reasons.join(" | ").slice(0, 600)}`],
          } as never);
          actions.push({ kind: "skip", detail: `#${id} ${reasons.join(" | ")}`, tx });
        } else actions.push({ kind: "noop", detail: `#${id} blocked (skip already reported): ${reasons[0]}` });
        continue;
      }
      if (txBudget-- <= 0) {
        actions.push({ kind: "noop", detail: `#${id} executable, but this tick's tx budget is used up` });
        continue;
      }
      const quotes8 = tickers.map((t) => {
        const q = snap.tokens.find((x) => x.ticker === t)?.quote?.priceUsd;
        if (!q) throw new Error(`no quote for ${t}`);
        return BigInt(Math.round(q * 1e8));
      });
      const tx = await send({ address: scheduler, abi: basketSchedulerAbi, functionName: "execute", args: [BigInt(id), quotes8] } as never);
      actions.push({ kind: "execute", detail: `#${id} execute() sent with quotes ${tickers.map((t, i) => `${t}=$${(Number(quotes8[i]) / 1e8).toFixed(2)}`).join(", ")}`, tx });
    } catch (e) {
      actions.push({ kind: "error", detail: `#${id}: ${(e as { shortMessage?: string }).shortMessage ?? (e as Error).message.slice(0, 160)}` });
    }
  }
  if (!actions.length) actions.push({ kind: "noop", detail: `nothing due; ${market.detail}` });
  return actions;
}
