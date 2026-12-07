"use client";

import { m } from "motion/react";
import { useState } from "react";
import { decodeEventLog, parseUnits, stringToHex, type Address, type Hex } from "viem";
import { baseSepolia } from "wagmi/chains";
import { useConnection, useDisconnect, useSwitchChain, useWriteContract } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import type { BasketTheme } from "@/config/themes";
import type { CheckSettings } from "@/config/defaults";
import type { BasketRules } from "@/lib/basket/generate";
import type { Evaluation } from "@/lib/evaluate";
import { uid, type Cadence, type LocalSchedule } from "@/lib/client/store";
import { basketSchedulerAbi } from "@/lib/contracts/abi";
import { SEPOLIA_DEPLOYMENT, basescanSepolia, feedForTicker } from "@/config/deployment";
import { DATA_SUFFIX } from "@/lib/builderCode";
import { Web3Provider, wagmiConfig } from "./Web3Provider";
import { ConnectorList } from "./ConnectorList";

function sepoliaSchedule(theme: BasketTheme, rules: BasketRules, cadence: Cadence, onchainId: string | undefined, tx: Hex): LocalSchedule {
  const t = new Date().getTime();
  return { id: uid(), themeId: theme.id, themeName: theme.name, rules: { ...rules }, cadence, createdAt: t, nextRunAt: t, active: true, mode: "sepolia", onchainId, txHash: tx };
}

const CADENCE_ENUM: Record<Cadence, number> = { daily: 0, weekly: 1, monthly: 2 };

function Inner({
  theme,
  rules,
  settings,
  cadence,
  evaluation,
  onCreated,
}: {
  theme: BasketTheme;
  rules: BasketRules;
  settings: CheckSettings;
  cadence: Cadence;
  evaluation: Evaluation | null;
  onCreated: (s: LocalSchedule) => void;
}) {
  const conn = useConnection();
  const disconnect = useDisconnect();
  const switchChain = useSwitchChain();
  const write = useWriteContract();
  const [err, setErr] = useState<string | null>(null);
  const [hash, setHash] = useState<Hex | null>(null);
  const scheduler = SEPOLIA_DEPLOYMENT.basketScheduler;

  if (!scheduler) {
    return <p className="text-sm text-muted">The Base Sepolia contract address is not configured in this build yet.</p>;
  }

  const legs =
    evaluation?.basket.legs.map((l) => ({ token: l.address as Address, mirrored: !!feedForTicker(l.ticker), weightBps: l.weightBps, ticker: l.ticker })) ?? [];
  // Legs are keyed by the Base MAINNET token address; MarketSessionGate maps it to the Sepolia feed mirror.
  const missing = legs.filter((l) => !l.mirrored).map((l) => l.ticker);

  const create = async () => {
    setErr(null);
    try {
      if (!evaluation || legs.length === 0) throw new Error("Open the preview first so the basket can be computed.");
      if (missing.length) throw new Error(`No Sepolia mirror feed for ${missing.join(", ")}.`);
      if (conn.chainId !== baseSepolia.id) await switchChain.mutateAsync({ chainId: baseSepolia.id });
      const tx = await write.mutateAsync({
        address: scheduler,
        abi: basketSchedulerAbi,
        functionName: "createSchedule",
        args: [
          stringToHex(theme.id, { size: 32 }),
          legs.map((l) => ({ token: l.token, weightBps: l.weightBps })),
          parseUnits(String(rules.amountUsd), 6),
          CADENCE_ENUM[cadence],
          0n,
          Math.round(settings.maxGapPct * 100),
          evaluation.basket.cashBps,
          Math.round(rules.maxPerStockPct * 100),
        ],
        chainId: baseSepolia.id,
        dataSuffix: DATA_SUFFIX,
      });
      setHash(tx);
      const receipt = await waitForTransactionReceipt(wagmiConfig, { hash: tx, chainId: baseSepolia.id });
      let onchainId: string | undefined;
      for (const log of receipt.logs) {
        try {
          const ev = decodeEventLog({ abi: basketSchedulerAbi, data: log.data, topics: log.topics });
          if (ev.eventName === "ScheduleCreated") onchainId = (ev.args as { id: bigint }).id.toString();
        } catch {
          /* other events */
        }
      }
      onCreated(sepoliaSchedule(theme, rules, cadence, onchainId, tx));
    } catch (e) {
      setErr((e as { shortMessage?: string }).shortMessage ?? (e as Error).message);
    }
  };

  if (!conn.isConnected) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted">Connect a wallet on Base Sepolia (testnet). No real funds are used; the contract is a paper ledger.</p>
        <ConnectorList />
      </div>
    );
  }

  return (
    <div className="space-y-3 text-sm">
      <p className="num text-muted">
        {conn.address?.slice(0, 6)}…{conn.address?.slice(-4)} ·{" "}
        <button onClick={() => disconnect.mutate()} className="underline">
          disconnect
        </button>
      </p>
      <p className="text-muted">
        Legs: {legs.map((l) => `${l.ticker} ${(l.weightBps / 100).toFixed(2)}%`).join(", ") || "—"} · cash {(evaluation?.basket.cashBps ?? 0) / 100}%
      </p>
      <m.button
        whileTap={{ scale: 0.97 }}
        disabled={write.isPending || !evaluation}
        onClick={create}
        className="rounded-[var(--radius)] bg-fg px-5 py-3.5 font-medium text-bg disabled:opacity-50"
      >
        {write.isPending ? "Confirm in wallet…" : "Create schedule on Base Sepolia"}
      </m.button>
      {hash && (
        <p>
          Tx:{" "}
          <a className="num underline" href={basescanSepolia(`tx/${hash}`)} target="_blank" rel="noreferrer">
            {hash.slice(0, 10)}…
          </a>
        </p>
      )}
      {err && <p className="text-bad">{err}</p>}
    </div>
  );
}

export default function OnchainSchedule(props: Parameters<typeof Inner>[0]) {
  return (
    <Web3Provider>
      <Inner {...props} />
    </Web3Provider>
  );
}
