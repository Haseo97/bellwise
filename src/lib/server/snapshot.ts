/**
 * Server-side snapshot of real Base mainnet data for a set of tokenized stocks.
 * Read-only. Sources:
 *  - Coinbase Tokenized Stocks API (symbol, name, multiplier, nav_price, paused_features)
 *  - B20 token precompiles (uiMultiplier, pending multiplier, isPaused)
 *  - Chainlink NAV feeds (latestRoundData + round history for the open-gap check)
 *  - Coinbase oracle registry (feed pause flag)
 *  - Aerodrome MetaDEX Metaquoter (execution quote + price impact), pools discovered via DexScreener
 *  - B20 Announcement events + Coinbase corporate-actions API
 */
import { decodeAbiParameters, getAddress, parseAbiParameters, parseUnits, type Address } from "viem";
import { STOCK_TOKENS, USDC_BASE, tokenByAddress, type StockToken } from "@/config/tokens";
import {
  AERO_METADEX_FACTORY,
  AERO_METAQUOTER,
  ANNOUNCEMENT_TOPIC,
  ORACLE_REGISTRY,
  aeroPoolAbi,
  aggregatorAbi,
  b20Abi,
  metaquoterAbi,
  oracleRegistryAbi,
} from "@/lib/abis";
import { openGapFromRounds, previousRoundId, type Round } from "@/lib/checks/rounds";
import { isUsMarketOpen, previousSession } from "@/lib/market/session";
import { feedToUsd, wadToNumber } from "@/lib/units";
import type { AnnouncementInfo, QuoteInfo, Snapshot, TokenSnapshot } from "@/lib/types";
import { baseClient, baseLogsClient } from "./clients";

const COINBASE_API = "https://api.coinbase.com/v1/tokenized-stocks";

type CacheEntry<T> = { at: number; value: T };
const cache = new Map<string, CacheEntry<unknown>>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key) as CacheEntry<T> | undefined;
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

// ---------------------------------------------------------------- Coinbase API
interface ApiToken {
  contract_address: string;
  symbol: string;
  name: string;
  decimals: number;
  multiplier: number;
  nav_price?: number;
  nav_price_updated_at?: string;
  paused_features?: string[];
}

export async function fetchApiTokens(): Promise<Map<string, ApiToken>> {
  return cached("api-tokens", 60_000, async () => {
    const out = new Map<string, ApiToken>();
    let pageToken: string | undefined;
    for (let i = 0; i < 20; i++) {
      const url = pageToken ? `${COINBASE_API}?page_token=${encodeURIComponent(pageToken)}` : COINBASE_API;
      const res = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store" });
      if (!res.ok) throw new Error(`Tokenized Stocks API ${res.status}`);
      const body = (await res.json()) as { tokens: ApiToken[]; next_page_token?: string };
      for (const t of body.tokens) out.set(t.contract_address.toLowerCase(), t);
      pageToken = body.next_page_token || undefined;
      if (!pageToken) break;
    }
    return out;
  });
}

// ---------------------------------------------------------------- Pools & quotes
interface DexPair {
  dexId: string;
  pairAddress: string;
  baseToken: { address: string };
  quoteToken: { address: string };
  liquidity?: { usd?: number };
}

async function discoverPool(token: Address): Promise<{ pool: Address; liquidityUsd: number | null } | null> {
  return cached(`pool:${token.toLowerCase()}`, 30 * 60_000, async () => {
    const res = await fetch(`https://api.dexscreener.com/token-pairs/v1/base/${token}`, { cache: "no-store" });
    if (!res.ok) return null;
    const pairs = (await res.json()) as DexPair[];
    const usdc = USDC_BASE.toLowerCase();
    const candidates = pairs
      .filter((p) => p.dexId === "aero")
      .filter((p) => {
        const a = p.baseToken.address.toLowerCase();
        const b = p.quoteToken.address.toLowerCase();
        return (a === usdc && b === token.toLowerCase()) || (b === usdc && a === token.toLowerCase());
      })
      .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
    const client = baseClient();
    for (const c of candidates.slice(0, 3)) {
      try {
        const pool = getAddress(c.pairAddress);
        const factory = await client.readContract({ address: pool, abi: aeroPoolAbi, functionName: "factory" });
        if (factory.toLowerCase() === AERO_METADEX_FACTORY.toLowerCase()) return { pool, liquidityUsd: c.liquidity?.usd ?? null };
      } catch {
        /* try next */
      }
    }
    return null;
  });
}

async function metaquote(pool: Address, usdIn: number): Promise<number> {
  const client = baseClient();
  const amountIn = parseUnits(usdIn.toFixed(6), 6);
  const { result } = await client.simulateContract({
    address: AERO_METAQUOTER,
    abi: metaquoterAbi,
    functionName: "quoteExactInput",
    args: [[pool], USDC_BASE, amountIn],
  });
  return Number(result[0]);
}

export async function quoteToken(token: StockToken, decimals: number, notionalUsd: number): Promise<QuoteInfo> {
  const at = Date.now();
  const found = await discoverPool(token.address).catch(() => null);
  if (!found) return { source: "none", priceUsd: null, spotUsd: null, impactPct: null, notionalUsd, at, note: "No verified Aerodrome USDC pool found." };
  try {
    const [outBig, outSpot] = await Promise.all([metaquote(found.pool, notionalUsd), metaquote(found.pool, 1)]);
    const scale = 10 ** decimals;
    const tokensBig = outBig / scale;
    const tokensSpot = outSpot / scale;
    if (!(tokensBig > 0) || !(tokensSpot > 0)) throw new Error("empty quote");
    const priceUsd = notionalUsd / tokensBig;
    const spotUsd = 1 / tokensSpot;
    return {
      source: "aerodrome-metaquoter",
      pool: found.pool,
      priceUsd,
      spotUsd,
      impactPct: Math.max(0, (priceUsd / spotUsd - 1) * 100),
      notionalUsd,
      liquidityUsd: found.liquidityUsd,
      at,
    };
  } catch (e) {
    return { source: "none", pool: found.pool, priceUsd: null, spotUsd: null, impactPct: null, notionalUsd, at, note: `Quote failed: ${(e as Error).message.slice(0, 120)}` };
  }
}

// ---------------------------------------------------------------- Round history
async function roundHistory(feed: Address, latest: Round, stopBeforeSec: number, maxRounds = 240): Promise<Round[]> {
  const client = baseClient();
  const rounds: Round[] = [latest];
  let cursor: bigint | null = previousRoundId(latest.roundId);
  while (cursor !== null && rounds.length < maxRounds && rounds[rounds.length - 1].updatedAt > stopBeforeSec) {
    const ids: bigint[] = [];
    let c: bigint | null = cursor;
    for (let i = 0; i < 24 && c !== null; i++) {
      ids.push(c);
      c = previousRoundId(c);
    }
    const res = await client.multicall({
      contracts: ids.map((id) => ({ address: feed, abi: aggregatorAbi, functionName: "getRoundData", args: [id] }) as const),
      allowFailure: true,
    });
    for (let i = 0; i < res.length; i++) {
      const r = res[i];
      if (r.status !== "success") continue;
      const [roundId, answer, , updatedAt] = r.result as readonly [bigint, bigint, bigint, bigint, bigint];
      if (updatedAt > 0n) rounds.push({ roundId, answer: feedToUsd(answer), updatedAt: Number(updatedAt) });
    }
    cursor = c;
    if (res.every((r) => r.status !== "success")) break;
  }
  return rounds;
}

// ---------------------------------------------------------------- Announcements
const LOG_WINDOW = 50_000n; // publicnode limit
async function scanAnnouncements(tokens: Address[]): Promise<{ byToken: Map<string, AnnouncementInfo[]>; error?: string }> {
  return cached(`ann:${tokens.join(",")}`, 10 * 60_000, async () => {
    const byToken = new Map<string, AnnouncementInfo[]>();
    try {
      const client = baseLogsClient();
      const head = await client.getBlockNumber();
      const windows = 2n; // ~55 hours at 2s blocks
      for (let w = 0n; w < windows; w++) {
        const toBlock = head - w * LOG_WINDOW;
        const fromBlock = toBlock - LOG_WINDOW + 1n;
        const logs = await client.request({
          method: "eth_getLogs",
          params: [{ address: tokens, topics: [ANNOUNCEMENT_TOPIC], fromBlock: `0x${fromBlock.toString(16)}`, toBlock: `0x${toBlock.toString(16)}` }],
        });
        for (const log of logs as { address: string; data: `0x${string}` }[]) {
          try {
            const [id, description, uri] = decodeAbiParameters(parseAbiParameters("string, string, string"), log.data);
            const info: AnnouncementInfo = { id, description, uri, active: true };
            const uuid = uri.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)?.[0];
            if (uuid) {
              const res = await fetch(`${COINBASE_API}/corporate-actions/${uuid}`, { cache: "no-store" });
              if (res.ok) {
                const ca = (await res.json()) as { status?: string; announced_at?: string };
                info.status = ca.status;
                info.blockTime = ca.announced_at;
                info.active = ca.status === "CORPORATE_ACTION_STATUS_ANNOUNCED";
              }
            }
            const key = log.address.toLowerCase();
            byToken.set(key, [...(byToken.get(key) ?? []), info]);
          } catch {
            /* undecodable announcement: ignore */
          }
        }
      }
      return { byToken };
    } catch (e) {
      return { byToken, error: `Announcement scan unavailable: ${(e as Error).message.slice(0, 100)}` };
    }
  });
}

// ---------------------------------------------------------------- Snapshot
export async function buildSnapshot(addresses: Address[], notionalPerLegUsd: number, now = new Date()): Promise<Snapshot> {
  const tokens = addresses.map((a) => {
    const t = tokenByAddress(a);
    if (!t) throw new Error(`Unsupported token ${a}`);
    return t;
  });
  const client = baseClient();
  const [api, onchain, ann] = await Promise.all([
    fetchApiTokens().catch(() => new Map<string, ApiToken>()),
    client.multicall({
      allowFailure: true,
      contracts: tokens.flatMap((t) => [
        { address: t.address, abi: b20Abi, functionName: "decimals" },
        { address: t.address, abi: b20Abi, functionName: "uiMultiplier" },
        { address: t.address, abi: b20Abi, functionName: "newUIMultiplier" },
        { address: t.address, abi: b20Abi, functionName: "effectiveAt" },
        { address: t.address, abi: b20Abi, functionName: "isPaused", args: [0] },
        { address: t.address, abi: b20Abi, functionName: "isPaused", args: [1] },
        { address: t.address, abi: b20Abi, functionName: "isPaused", args: [2] },
        { address: t.address, abi: b20Abi, functionName: "isPaused", args: [3] },
        { address: t.navFeed, abi: aggregatorAbi, functionName: "latestRoundData" },
        { address: t.navFeed, abi: aggregatorAbi, functionName: "description" },
        { address: ORACLE_REGISTRY, abi: oracleRegistryAbi, functionName: "getOracleParams", args: [t.address] },
      ]),
    }),
    scanAnnouncements(tokens.map((t) => t.address)),
  ]);

  const market = isUsMarketOpen(now, { marginMinutes: 0 });
  const prev = previousSession(now);
  const todayOpen = market.sessionOpen && market.session ? market.session.open : null;
  const N = 11;

  const out: TokenSnapshot[] = await Promise.all(
    tokens.map(async (t, i) => {
      const r = onchain.slice(i * N, i * N + N);
      const errors: string[] = [];
      const ok = <T,>(k: number): T | null => (r[k]?.status === "success" ? (r[k].result as T) : null);
      const a = api.get(t.address.toLowerCase());

      const decimals = ok<number>(0) ?? a?.decimals ?? 8;
      const mWad = ok<bigint>(1);
      const newM = ok<bigint>(2);
      const effAt = ok<bigint>(3);
      const paused = [0, 1, 2, 3].filter((f) => ok<boolean>(4 + f) === true);
      const lrd = ok<readonly [bigint, bigint, bigint, bigint, bigint]>(8);
      const desc = ok<string>(9) ?? "";
      const reg = ok<readonly [bigint, boolean]>(10);
      if (mWad === null) errors.push("Could not read uiMultiplier() onchain; using API multiplier.");
      if (!lrd) errors.push("Could not read the Chainlink feed.");

      const multiplier = mWad !== null ? wadToNumber(mWad) : (a?.multiplier ?? 1);
      const nowSec = Math.floor(now.getTime() / 1000);
      const pending = effAt !== null && newM !== null && Number(effAt) > nowSec ? { newMultiplier: wadToNumber(newM), effectiveAt: Number(effAt) } : null;

      const oracle = lrd
        ? { feed: t.navFeed, description: desc, answer: feedToUsd(lrd[1]), updatedAt: Number(lrd[3]), roundId: lrd[0].toString(), paused: reg ? reg[1] : null }
        : null;

      let openGap: TokenSnapshot["openGap"] = null;
      if (oracle && prev) {
        try {
          const latest: Round = { roundId: BigInt(oracle.roundId), answer: oracle.answer, updatedAt: oracle.updatedAt };
          const hist = await roundHistory(t.navFeed, latest, prev.close.getTime() / 1000);
          const g = openGapFromRounds(hist, prev.close, todayOpen);
          openGap = { priorClose: g.priorClose, priorCloseAt: g.priorCloseAt, sessionPrint: g.sessionPrint, sessionPrintAt: g.sessionPrintAt };
          if (!g.complete) errors.push("Round history did not reach the prior close.");
        } catch (e) {
          errors.push(`Round history unavailable: ${(e as Error).message.slice(0, 80)}`);
        }
      }

      const quote = await quoteToken(t, decimals, notionalPerLegUsd);
      if (quote.note) errors.push(quote.note);
      if (ann.error) errors.push(ann.error);

      return {
        address: t.address,
        ticker: t.ticker,
        symbol: a?.symbol ?? t.symbol,
        name: a?.name ?? t.company,
        decimals,
        multiplierWad: (mWad ?? 0n).toString(),
        multiplier,
        apiMultiplier: a?.multiplier ?? null,
        pending,
        pausedFeatures: paused,
        apiPausedFeatures: a?.paused_features ?? [],
        oracle,
        nav: a?.nav_price ? { price: a.nav_price, updatedAt: a.nav_price_updated_at ?? null } : null,
        quote,
        openGap,
        announcements: ann.byToken.get(t.address.toLowerCase()) ?? [],
        errors,
      } satisfies TokenSnapshot;
    }),
  );

  return {
    at: now.getTime(),
    chainId: 8453,
    tokens: out,
    sources: [
      "api.coinbase.com/v1/tokenized-stocks",
      "Base mainnet: B20 token precompiles, Chainlink NAV feeds, Coinbase oracle registry",
      "Aerodrome MetaDEX Metaquoter (eth_call)",
    ],
  };
}

export const ALL_TOKEN_ADDRESSES = STOCK_TOKENS.map((t) => t.address);
