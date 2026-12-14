import { createPublicClient, fallback, http, type PublicClient } from "viem";
import { base, baseSepolia } from "viem/chains";

/** Base mainnet reads (tokens, feeds, quotes). */
export function baseClient(): PublicClient {
  const urls = [process.env.BASE_RPC_URL, "https://mainnet.base.org", "https://base-rpc.publicnode.com"].filter(Boolean) as string[];
  return createPublicClient({
    chain: base,
    transport: fallback(urls.map((u) => http(u, { timeout: 12_000, retryCount: 1 }))),
    batch: { multicall: { wait: 16, batchSize: 2048 } },
  }) as PublicClient;
}

/** Log scans need an RPC with a wide eth_getLogs range (mainnet.base.org allows 200 blocks). */
export function baseLogsClient(): PublicClient {
  const url = process.env.BASE_LOGS_RPC_URL || "https://base-rpc.publicnode.com";
  return createPublicClient({ chain: base, transport: http(url, { timeout: 15_000, retryCount: 1 }) }) as PublicClient;
}

export function sepoliaClient(): PublicClient {
  const url = process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org";
  return createPublicClient({ chain: baseSepolia, transport: http(url, { timeout: 15_000, retryCount: 2 }) }) as PublicClient;
}

/** Sepolia log scans (sepolia.base.org limits eth_getLogs to 200 blocks). */
export function sepoliaLogsClient(opts: { batch?: boolean } = {}): PublicClient {
  const url = process.env.BASE_SEPOLIA_LOGS_RPC_URL || "https://base-sepolia-rpc.publicnode.com";
  const batch = opts.batch ? { batchSize: 50 } : undefined;
  return createPublicClient({ chain: baseSepolia, transport: http(url, { timeout: 15_000, retryCount: 2, batch }) }) as PublicClient;
}
