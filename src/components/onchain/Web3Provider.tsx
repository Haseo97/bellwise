"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { WagmiProvider, createConfig, http } from "wagmi";
import { base, baseSepolia } from "wagmi/chains";
import { baseAccount, injected } from "wagmi/connectors";
import { DATA_SUFFIX } from "@/lib/builderCode";

/**
 * Single wagmi config (module singleton) so every lazily-mounted provider shares the same wallet state.
 * Connectors: Base Account (passkey smart wallet, no extension needed), EIP-6963 discovered browser
 * wallets (MetaMask, Rabby, Coinbase Wallet extension, ...) and a generic injected fallback.
 */
export const wagmiConfig = createConfig({
  // Base Sepolia (default: schedules) + Base mainnet (only for the flag-gated, user-signed mainnet path).
  chains: [baseSepolia, base],
  connectors: [
    baseAccount({
      appName: "Bellwise",
      // No SDK telemetry (privacy: no analytics). Builder Code also attached to smart-wallet calldata.
      preference: { telemetry: false, ...(DATA_SUFFIX ? { attribution: { dataSuffix: DATA_SUFFIX } } : {}) },
    }),
    injected(),
  ],
  multiInjectedProviderDiscovery: true,
  transports: {
    [baseSepolia.id]: http(process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org"),
    [base.id]: http(process.env.NEXT_PUBLIC_BASE_RPC_URL || "https://mainnet.base.org"),
  },
  ssr: false,
});

const queryClient = new QueryClient();

export function Web3Provider({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WagmiProvider>
  );
}
