"use client";

import { m } from "motion/react";
import { useEffect, useState } from "react";
import type { Address, Hex } from "viem";
import { base } from "wagmi/chains";
import { useConnection, useSendTransaction, useSwitchChain } from "wagmi";
import { getPublicClient, waitForTransactionReceipt } from "wagmi/actions";
import type { CheckSettings } from "@/config/defaults";
import { USDC_BASE } from "@/config/tokens";
import { AERO_METADEX_FACTORY, AERO_METAQUOTER, metaquoterAbi } from "@/lib/abis";
import { DATA_SUFFIX } from "@/lib/builderCode";
import type { Evaluation } from "@/lib/evaluate";
import { uid, type MainnetLeg, type Receipt } from "@/lib/client/store";
import {
  MAINNET_CHAIN_ID,
  MAINNET_MAX_USD,
  buildApprove,
  buildRevoke,
  buildSwap,
  swapGasLimit,
  clPoolAbi,
  erc20Abi,
  formatUsdc,
  mainnetPathState,
  legMinOut,
  minReceivedLabel,
  planExecution,
  quoteWithinGap,
  requoteLeg,
  type LegInput,
} from "@/lib/mainnet/execution";
import { Web3Provider, wagmiConfig } from "./Web3Provider";
import { ConnectorList } from "./ConnectorList";
import { useNow } from "../hooks";

const basescan = (path: string) => `https://basescan.org/${path}`;
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

interface Props {
  evaluation: Evaluation | null;
  themeName: string;
  /** When the live snapshot behind `evaluation` was built (ms). */
  dataAt: number | null;
  settings: CheckSettings;
  replay: boolean;
  onReceipt: (r: Receipt) => void;
}

function Inner({ evaluation, themeName, dataAt, settings, replay, onReceipt }: Props) {
  const conn = useConnection();
  const now = useNow(5_000);
  const [leftover, setLeftover] = useState<bigint>(0n);
  // Keep the header wallet button in sync when this card connects (or wagmi auto-reconnects).
  useEffect(() => {
    if (conn.isConnected) window.dispatchEvent(new Event("bw-wallet-connected"));
  }, [conn.isConnected]);
  const switchChain = useSwitchChain();
  const send = useSendTransaction();
  const [eligible, setEligible] = useState(false);
  const [amount, setAmount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<{ t: string; tx?: string; bad?: boolean }[]>([]);

  const state = mainnetPathState({
    flagOn: true,
    connected: conn.isConnected,
    chainId: conn.chainId,
    canExecute: !!evaluation?.canExecute,
    blockingReasons: evaluation?.blockingReasons ?? [],
    nothingToBuy: evaluation?.nothingToBuy ?? null,
    replay,
    eligibilityConfirmed: eligible,
    amountUsd: amount,
    dataAgeSec: dataAt && now ? Math.max(0, (now.getTime() - dataAt) / 1000) : null,
  });
  const say = (t: string, tx?: string, bad?: boolean) => setLog((l) => [...l, { t, tx, bad }]);

  const run = async () => {
    if (!evaluation || !conn.address || !state.enabled) return;
    setBusy(true);
    setLog([]);
    const account = conn.address;
    const legsOut: MainnetLeg[] = [];
    let approveTx: string | undefined;
    try {
      const legs = evaluation.basket.legs;
      // 1. Re-verify every token address against the Coinbase Tokenized Stocks API (abort on any mismatch).
      say("Verifying token addresses against the Coinbase Tokenized Stocks API…");
      const v = (await (await fetch(`/api/verify-tokens?addresses=${legs.map((l) => l.address).join(",")}`)).json()) as { ok: boolean; mismatches: string[] };
      if (!v.ok) throw new Error(`Token verification failed: ${v.mismatches.join("; ")}`);

      // 2. Plan (exact amounts) and fresh quotes per leg from the Aerodrome Metaquoter.
      const inputs: LegInput[] = legs.map((l) => {
        const te = evaluation.tokens.find((t) => t.token.address === l.address)!;
        return { ticker: l.ticker, token: l.address as Address, weightBps: l.weightBps, decimals: te.token.decimals, multiplier: te.token.multiplier, referencePrice: te.reference ?? 0 };
      });
      const plan = planExecution(inputs, amount);
      const pc = getPublicClient(wagmiConfig, { chainId: base.id })!;
      const usdcBal = await pc.readContract({ address: USDC_BASE, abi: erc20Abi, functionName: "balanceOf", args: [account] });
      if (usdcBal < plan.approveAmount) throw new Error(`USDC balance ${formatUsdc(usdcBal)} is below ${formatUsdc(plan.approveAmount)}.`);

      const freshQuote = async (pool: Address, amountIn: bigint) => {
        const { result } = await pc.simulateContract({ address: AERO_METAQUOTER, abi: metaquoterAbi, functionName: "quoteExactInput", args: [[pool], USDC_BASE, amountIn] });
        return result[0];
      };
      const prepared = [];
      for (const leg of plan.legs) {
        const pool = evaluation.tokens.find((t) => t.token.address === leg.token)?.token.quote?.pool as Address | undefined;
        if (!pool) throw new Error(`${leg.ticker}: no verified Aerodrome pool.`);
        const [factory, tickSpacing, t0, t1] = await Promise.all([
          pc.readContract({ address: pool, abi: clPoolAbi, functionName: "factory" }),
          pc.readContract({ address: pool, abi: clPoolAbi, functionName: "tickSpacing" }),
          pc.readContract({ address: pool, abi: clPoolAbi, functionName: "token0" }),
          pc.readContract({ address: pool, abi: clPoolAbi, functionName: "token1" }),
        ]);
        const pair = [t0.toLowerCase(), t1.toLowerCase()];
        if (factory.toLowerCase() !== AERO_METADEX_FACTORY.toLowerCase() || !pair.includes(USDC_BASE.toLowerCase()) || !pair.includes(leg.token.toLowerCase())) {
          throw new Error(`${leg.ticker}: pool ${pool} failed verification.`);
        }
        const quotedOut = await freshQuote(pool, leg.amountIn);
        if (!quoteWithinGap(quotedOut, leg.referenceOut, settings.maxGapPct)) {
          throw new Error(`${leg.ticker}: fresh quote is more than ${settings.maxGapPct}% away from the reference price. Aborted before any transaction.`);
        }
        // amountOutMin = quote x (1 - tolerance); tolerance = the user's max price-impact setting.
        const amountOutMin = legMinOut(quotedOut, settings.maxSlippagePct);
        const symbol = evaluation.tokens.find((t) => t.token.address === leg.token)?.token.symbol ?? leg.ticker;
        prepared.push({ leg, pool, tickSpacing: Number(tickSpacing), quotedOut, amountOutMin, symbol });
        legsOut.push({ ticker: leg.ticker, token: leg.token, usdcIn: leg.amountIn.toString(), minOut: amountOutMin.toString(), quotedOut: quotedOut.toString(), status: "not-sent" });
        say(
          `${leg.ticker}: ${formatUsdc(leg.amountIn)} USDC, quote ${(Number(quotedOut) / 10 ** leg.decimals).toFixed(6)} ${symbol}. ` +
            minReceivedLabel({ minOut: amountOutMin, decimals: leg.decimals, multiplier: leg.multiplier, symbol, tolerancePct: settings.maxSlippagePct }),
        );
      }

      // 3. Exact USDC approval (never unlimited), then one swap per leg. The user signs each in their wallet.
      const approve = buildApprove(plan.approveAmount, DATA_SUFFIX);
      say(`Approve exactly ${formatUsdc(plan.approveAmount)} USDC for the Aerodrome router — confirm in your wallet.`);
      const ah = (await send.mutateAsync({ to: approve.to, data: approve.data, chainId: base.id })) as Hex;
      approveTx = ah;
      // Offer the allowance reset even if waiting for this receipt fails (the approval may still land).
      setLeftover(plan.approveAmount);
      const ar = await waitForTransactionReceipt(wagmiConfig, { hash: ah, chainId: base.id });
      if (ar.status !== "success") throw new Error("Approval reverted.");
      say("Approval confirmed.", ah);
      let unspent = plan.approveAmount;

      for (let i = 0; i < prepared.length; i++) {
        const p = prepared[i];
        // Re-quote right before signing (approval may have taken a while). amountOutMin comes from the fresh quote;
        // if the fresh quote breaks the gap limit or fell more than the tolerance since confirmation, skip this leg.
        const q = await freshQuote(p.pool, p.leg.amountIn);
        const rq = requoteLeg({
          ticker: p.leg.ticker,
          shownQuote: p.quotedOut,
          freshQuote: q,
          referenceOut: p.leg.referenceOut,
          maxGapPct: settings.maxGapPct,
          tolerancePct: settings.maxSlippagePct,
        });
        if (!rq.ok) {
          legsOut[i] = { ...legsOut[i], quotedOut: q.toString(), status: "aborted", reason: rq.reason };
          say(rq.reason, undefined, true);
          continue;
        }
        const amountOutMin = rq.amountOutMin;
        legsOut[i] = { ...legsOut[i], minOut: amountOutMin.toString(), quotedOut: q.toString() };
        const tx = buildSwap(
          { token: p.leg.token, tickSpacing: p.tickSpacing, amountIn: p.leg.amountIn, amountOutMin, recipient: account, deadline: BigInt(Math.floor(Date.now() / 1000) + 600) },
          DATA_SUFFIX,
        );
        say(`Swap ${i + 1}/${prepared.length}: ${p.leg.ticker} — confirm in your wallet.`);
        // Explicit, padded gas limit (see swapGasLimit): wallet-side raw estimates can be just short for these pools.
        const gas = swapGasLimit(await pc.estimateGas({ account, to: tx.to, data: tx.data }));
        const h = (await send.mutateAsync({ to: tx.to, data: tx.data, chainId: base.id, gas })) as Hex;
        const r = await waitForTransactionReceipt(wagmiConfig, { hash: h, chainId: base.id });
        // Actual output = the token's Transfer(pool -> account) in this receipt.
        const got = r.logs
          .filter((lg) => lg.address.toLowerCase() === p.leg.token.toLowerCase() && lg.topics[0] === TRANSFER_TOPIC && lg.topics[2] && BigInt(lg.topics[2]) === BigInt(account))
          .reduce((a, lg) => a + BigInt(lg.data), 0n);
        legsOut[i] = { ...legsOut[i], tx: h, status: r.status === "success" ? "confirmed" : "failed", received: r.status === "success" ? got.toString() : undefined };
        if (r.status === "success") {
          unspent -= p.leg.amountIn;
          setLeftover(unspent);
        }
        say(
          r.status === "success"
            ? `${p.leg.ticker} swap confirmed: received ${(Number(got) / 10 ** p.leg.decimals).toFixed(6)} tokens.`
            : `${p.leg.ticker} swap reverted (amountOutMin not met?).`,
          h,
          r.status !== "success",
        );
        if (r.status !== "success") break;
      }
    } catch (e) {
      say((e as { shortMessage?: string }).shortMessage ?? (e as Error).message, undefined, true);
    } finally {
      setBusy(false);
      if (approveTx || legsOut.some((l) => l.tx)) {
        const ok = legsOut.length > 0 && legsOut.every((l) => l.status === "confirmed");
        onReceipt({
          id: uid(),
          kind: "MAINNET",
          themeName,
          at: Date.now(),
          status: ok ? "executed" : "skipped",
          reasons: ok ? [] : ["Mainnet execution incomplete — see transaction links."],
          legs: [],
          cashUsd: 0,
          amountUsd: amount,
          mainnet: { chainId: 8453, account, approveTx, legs: legsOut },
        });
      }
    }
  };

  // If a run stopped after the approval, the unused allowance can be reset to 0 (one more signed tx).
  const revoke = async () => {
    setBusy(true);
    try {
      const tx = buildRevoke(DATA_SUFFIX);
      const h = (await send.mutateAsync({ to: tx.to, data: tx.data, chainId: base.id })) as Hex;
      const r = await waitForTransactionReceipt(wagmiConfig, { hash: h, chainId: base.id });
      say(r.status === "success" ? "Allowance reset to 0." : "Revoke reverted.", h, r.status !== "success");
      if (r.status === "success") setLeftover(0n);
    } catch (e) {
      say((e as { shortMessage?: string }).shortMessage ?? (e as Error).message, undefined, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 text-sm">
      <p className="rounded-[var(--radius)] border border-bad bg-bad-soft px-3 py-2 text-bad">
        Experimental, unaudited, use small amounts (max ${MAINNET_MAX_USD}). You sign every transaction in your own wallet; Bellwise never
        holds funds or keys. Real Base mainnet transactions cannot be undone.
      </p>
      {!conn.isConnected ? (
        <ConnectorList chainId={base.id} />
      ) : conn.chainId !== MAINNET_CHAIN_ID ? (
        <button onClick={() => switchChain.mutate({ chainId: base.id })} className="rounded-[var(--radius)] border border-fg px-4 py-2.5 font-medium">
          Switch wallet to Base mainnet
        </button>
      ) : (
        <p className="num text-xs text-muted">
          Connected {conn.address?.slice(0, 6)}…{conn.address?.slice(-4)} on Base mainnet (8453)
        </p>
      )}

      <label className="flex items-center gap-3">
        <span className="w-28 text-muted">Amount (USD)</span>
        <input
          type="number"
          min={1}
          max={MAINNET_MAX_USD}
          step={1}
          value={amount}
          onChange={(e) => setAmount(Number(e.target.value))}
          className="num w-28 rounded-[var(--radius)] border border-line bg-card px-3 py-2"
        />
        <span className="text-xs text-muted">USDC, max ${MAINNET_MAX_USD}; cash buffer stays in your wallet</span>
      </label>

      <label className="flex cursor-pointer items-start gap-2">
        <input type="checkbox" checked={eligible} onChange={(e) => setEligible(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
        <span>I am not a U.S. person and tokenized stocks are available in my jurisdiction. <span className="text-muted">(Not stored. No KYC.)</span></span>
      </label>

      <m.button
        whileTap={{ scale: 0.97 }}
        disabled={!state.enabled || busy}
        onClick={run}
        className="rounded-[var(--radius)] bg-fg px-5 py-3.5 font-medium text-bg disabled:opacity-40"
      >
        {busy ? "Executing… confirm in your wallet" : "Execute on Base mainnet"}
      </m.button>
      {!state.enabled && state.reasons.length > 0 && (
        <ul className="space-y-0.5 text-xs text-muted" aria-label="Why the button is disabled">
          {state.reasons.slice(0, 6).map((r) => (
            <li key={r}>• {r}</li>
          ))}
        </ul>
      )}
      {!busy && leftover > 0n && conn.chainId === MAINNET_CHAIN_ID && (
        <button onClick={revoke} className="rounded-[var(--radius)] border border-line px-4 py-2 text-xs">
          Reset remaining USDC allowance ({formatUsdc(leftover)}) to 0
        </button>
      )}
      {log.length > 0 && (
        <ol className="num space-y-1 text-xs">
          {log.map((l, i) => (
            <li key={i} className={l.bad ? "text-bad" : "text-muted"}>
              {l.t}{" "}
              {l.tx && (
                <a className="underline" href={basescan(`tx/${l.tx}`)} target="_blank" rel="noreferrer">
                  {l.tx.slice(0, 10)}… ↗
                </a>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export default function MainnetExecute(props: Props) {
  return (
    <Web3Provider>
      <Inner {...props} />
    </Web3Provider>
  );
}
