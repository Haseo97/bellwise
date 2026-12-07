"use client";

import { m } from "motion/react";
import { useConnect, useConnectors, type Connector } from "wagmi";
import { baseSepolia } from "wagmi/chains";

function label(c: Connector): { title: string; hint: string } {
  if (c.id === "baseAccount") return { title: "Base Account", hint: "Passkey smart wallet · no extension needed" };
  if (c.id === "injected") return { title: "Browser wallet", hint: "Any injected wallet extension" };
  return { title: c.name, hint: "Detected browser wallet" };
}

/** Wallet choices: Base Account + every EIP-6963 wallet found; generic injected only if nothing was detected. */
export function ConnectorList({ onDone, chainId = baseSepolia.id }: { onDone?: () => void; chainId?: number }) {
  const connectors = useConnectors();
  const connect = useConnect();
  const hasWindowEthereum = typeof window !== "undefined" && "ethereum" in window;
  const discovered = connectors.filter((c) => c.id !== "baseAccount" && c.id !== "injected");
  const list = connectors.filter((c) => {
    if (c.id === "injected") return hasWindowEthereum && discovered.length === 0;
    return true;
  });

  return (
    <div className="space-y-2">
      {list.map((c) => {
        const l = label(c);
        const pending = connect.isPending && connect.variables?.connector === c;
        return (
          <m.button
            key={c.uid}
            whileTap={{ scale: 0.98 }}
            disabled={connect.isPending}
            onClick={() =>
              connect.mutate(
                { connector: c, chainId },
                {
                  onSuccess: () => {
                    // Lets the header wallet button pick up a connection made elsewhere on the page.
                    window.dispatchEvent(new Event("bw-wallet-connected"));
                    onDone?.();
                  },
                },
              )
            }
            className="flex w-full items-center gap-3 rounded-[var(--radius)] border border-line bg-card px-4 py-3 text-left disabled:opacity-60"
          >
            {/* Text monogram, never the wallet's logo (no third-party logos in the UI). */}
            <span aria-hidden className="num flex h-6 w-6 items-center justify-center rounded bg-accent-soft text-[10px] text-accent">
              {l.title.slice(0, 2).toUpperCase()}
            </span>
            <span className="min-w-0">
              <span className="block font-medium">{pending ? "Confirm in wallet…" : l.title}</span>
              <span className="block truncate text-xs text-muted">{l.hint}</span>
            </span>
          </m.button>
        );
      })}
      {!hasWindowEthereum && (
        <p className="text-xs text-muted">No browser wallet extension detected. Base Account works in any browser with a passkey.</p>
      )}
      {connect.error && <p className="text-sm text-bad">{connect.error.message.split("\n")[0]}</p>}
    </div>
  );
}
