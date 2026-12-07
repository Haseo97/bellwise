// Reads the Foundry broadcast of script/Deploy.s.sol and writes src/config/deployment.base-sepolia.json.
// Usage: node scripts/write-deployment.mjs [chainId=84532]
import { readFileSync, writeFileSync } from "node:fs";

const chainId = process.argv[2] ?? "84532";
const run = JSON.parse(readFileSync(`contracts/broadcast/Deploy.s.sol/${chainId}/run-latest.json`, "utf8"));
const creates = run.transactions.filter((t) => t.transactionType === "CREATE");
const scheduler = creates.find((t) => t.contractName === "BasketScheduler");
const gate = creates.find((t) => t.contractName === "MarketSessionGate");
const feeds = {};
for (const t of creates.filter((t) => t.contractName === "MockNavFeed")) {
  const desc = t.arguments?.[0] ?? "";
  const m = desc.match(/Coinbase ([A-Z.]+)c NAV feed/);
  if (!m) throw new Error(`cannot parse feed description: ${desc}`);
  feeds[m[1]] = t.contractAddress;
}
const blocks = run.receipts.map((r) => Number(BigInt(r.blockNumber)));
const out = {
  chainId: Number(chainId),
  marketSessionGate: gate.contractAddress,
  basketScheduler: scheduler.contractAddress,
  deployBlock: Math.min(...blocks),
  deployTx: scheduler.hash,
  feeds,
};
writeFileSync("src/config/deployment.base-sepolia.json", JSON.stringify(out, null, 2) + "\n");
console.log(out);
