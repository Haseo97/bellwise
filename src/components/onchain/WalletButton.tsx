"use client";

import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { formatEther } from "viem";
import { useBalance, useConnection, useDisconnect } from "wagmi";
import { base, baseSepolia } from "wagmi/chains";
import { ConnectorList } from "./ConnectorList";
import { Web3Provider } from "./Web3Provider";

function Inner({ startOpen }: { startOpen: boolean }) {
  const conn = useConnection();
  const disconnect = useDisconnect();
  const onMainnet = conn.chainId === base.id;
  const balance = useBalance({
    address: conn.address,
    chainId: onMainnet ? base.id : baseSepolia.id,
    query: { enabled: Boolean(conn.address) },
  });
  const [open, setOpen] = useState(startOpen);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const short = conn.address ? `${conn.address.slice(0, 6)}…${conn.address.slice(-4)}` : null;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`rounded-full border px-3.5 py-1.5 text-sm ${conn.isConnected ? "num border-line bg-card" : "border-transparent bg-fg text-bg"}`}
      >
        {short ?? "Connect wallet"}
      </button>
      <AnimatePresence>
        {open && (
          <m.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            className="surface-solid absolute right-0 z-50 mt-2 w-[min(20rem,calc(100vw-16px))] max-w-[calc(100vw-16px)] p-4 text-sm max-[479px]:fixed max-[479px]:inset-x-2 max-[479px]:top-auto max-[479px]:bottom-2 max-[479px]:mt-0 max-[479px]:max-h-[85vh] max-[479px]:w-auto max-[479px]:overflow-y-auto"
          >
            {conn.isConnected ? (
              <div className="space-y-3">
                <div>
                  <div className="text-xs text-muted">
                    Connected · {onMainnet ? "Base mainnet (real funds)" : conn.chainId === baseSepolia.id ? "Base Sepolia (testnet)" : `chain ${conn.chainId}`}
                  </div>
                  <div className="num mt-1 break-all">{conn.address}</div>
                  <div className="num mt-1 text-xs text-muted">
                    {balance.data ? `${Number(formatEther(balance.data.value)).toFixed(5)} ETH${onMainnet ? "" : " (testnet)"}` : "…"}
                  </div>
                </div>
                {!onMainnet && balance.data && balance.data.value === 0n && (
                  <p className="text-xs text-muted">You need a little Base Sepolia test ETH for gas (free from a testnet faucet).</p>
                )}
                <button onClick={() => disconnect.mutate()} className="w-full rounded-[var(--radius)] border border-line px-3 py-2">
                  Disconnect
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <div className="font-medium">Connect a wallet</div>
                  <p className="mt-1 text-xs text-muted">
                    Only needed for onchain schedules on Base Sepolia (testnet). Simulation works without a wallet. Your address stays in
                    your browser.
                  </p>
                </div>
                <ConnectorList onDone={() => setOpen(false)} />
              </div>
            )}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function WalletButton({ startOpen = false }: { startOpen?: boolean }) {
  return (
    <Web3Provider>
      <Inner startOpen={startOpen} />
    </Web3Provider>
  );
}
