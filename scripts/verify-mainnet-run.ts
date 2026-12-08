/**
 * Verifies a user-signed Bellwise mainnet run straight from Base mainnet (no hand-typed numbers):
 * status, sender, `to` (USDC / documented Aerodrome router), decoded calldata, token out vs the verified
 * B20 list, recipient, amounts actually transferred, ERC-8021 Builder Code. Prints JSON for the app's
 * verified-run record.
 *   npx tsx scripts/verify-mainnet-run.ts [--write] <approveTx> <swapTx...>
 * With --write (and no problems) the record is appended to src/data/mainnet-runs.json, shown in Execution history.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, decodeFunctionData, http, type Hex } from "viem";
import { base } from "viem/chains";
import { Attribution } from "ox/erc8021";
import { STOCK_TOKENS, USDC_BASE } from "@/config/tokens";
import { AERO_SWAP_ROUTER, erc20Abi, swapRouterAbi } from "@/lib/mainnet/execution";

const client = createPublicClient({ chain: base, transport: http(process.env.BASE_RPC_URL || "https://base-rpc.publicnode.com") });
const eq = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

function builderCode(input: Hex): string | null {
  try {
    const s = Attribution.fromData(input);
    return s?.codes?.join(",") ?? null;
  } catch {
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const write = args.includes("--write");
  const [approveHash, ...swapHashes] = args.filter((a) => a !== "--write") as Hex[];
  const problems: string[] = [];
  const legs = [];

  const atx = await client.getTransaction({ hash: approveHash });
  const ar = await client.getTransactionReceipt({ hash: approveHash });
  const account = atx.from;
  const ad = decodeFunctionData({ abi: erc20Abi, data: atx.input });
  if (ar.status !== "success") problems.push("approve: status not success");
  if (!eq(atx.to, USDC_BASE)) problems.push(`approve: to ${atx.to} != USDC`);
  if (ad.functionName !== "approve" || !eq(ad.args[0] as string, AERO_SWAP_ROUTER)) problems.push("approve: not approve(router, …)");
  const approved = ad.args[1] as bigint;
  const ablock = await client.getBlock({ blockNumber: ar.blockNumber });
  const approvalLogs = ar.logs.filter((l) => eq(l.address, USDC_BASE) && l.topics[0] === "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925");

  let usdcIn = 0n;
  for (const h of swapHashes) {
    const tx = await client.getTransaction({ hash: h });
    const r = await client.getTransactionReceipt({ hash: h });
    const d = decodeFunctionData({ abi: swapRouterAbi, data: tx.input });
    const p = (d.args as unknown as [{ tokenIn: string; tokenOut: string; recipient: string; amountIn: bigint; amountOutMinimum: bigint; tickSpacing: number }])[0];
    const token = STOCK_TOKENS.find((t) => eq(t.address, p.tokenOut));
    const received = r.logs
      .filter((l) => eq(l.address, p.tokenOut) && l.topics[0] === "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" && l.topics[2] && BigInt(l.topics[2]) === BigInt(account))
      .reduce((a, l) => a + BigInt(l.data), 0n);
    const paid = r.logs
      .filter((l) => eq(l.address, USDC_BASE) && l.topics[0] === "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" && l.topics[1] && BigInt(l.topics[1]) === BigInt(account))
      .reduce((a, l) => a + BigInt(l.data), 0n);
    const blk = await client.getBlock({ blockNumber: r.blockNumber });
    const tag = token?.ticker ?? p.tokenOut;
    if (r.status !== "success") problems.push(`${tag}: status not success`);
    if (!eq(tx.from, account)) problems.push(`${tag}: sender differs`);
    if (!eq(tx.to, AERO_SWAP_ROUTER)) problems.push(`${tag}: to ${tx.to} != router`);
    if (d.functionName !== "exactInputSingle") problems.push(`${tag}: not exactInputSingle`);
    if (!eq(p.tokenIn, USDC_BASE)) problems.push(`${tag}: tokenIn not USDC`);
    if (!token) problems.push(`${p.tokenOut}: token out is not a verified Bellwise B20 address`);
    if (!eq(p.recipient, account)) problems.push(`${tag}: recipient ${p.recipient} != wallet`);
    if (received < p.amountOutMinimum) problems.push(`${tag}: received < amountOutMinimum`);
    usdcIn += p.amountIn;
    legs.push({
      ticker: token?.ticker,
      token: p.tokenOut,
      tx: h,
      block: Number(r.blockNumber),
      at: Number(blk.timestamp) * 1000,
      usdcIn: p.amountIn.toString(),
      usdcPaid: paid.toString(),
      minOut: p.amountOutMinimum.toString(),
      received: received.toString(),
      gasUsed: r.gasUsed.toString(),
      builderCode: builderCode(tx.input),
    });
  }
  if (usdcIn !== approved) problems.push(`approve ${approved} != sum of swap amountIn ${usdcIn}`);
  const allowanceNow = await client.readContract({ address: USDC_BASE, abi: erc20Abi, functionName: "allowance", args: [account, AERO_SWAP_ROUTER] });

  const out = {
    chainId: 8453,
    account,
    approve: {
      tx: approveHash,
      block: Number(ar.blockNumber),
      at: Number(ablock.timestamp) * 1000,
      amount: approved.toString(),
      spender: ad.args[0],
      builderCode: builderCode(atx.input),
      approvalEvents: approvalLogs.length,
    },
    legs,
    usdcInTotal: usdcIn.toString(),
    allowanceNow: allowanceNow.toString(),
    problems,
  };
  console.log(JSON.stringify(out, null, 2));
  if (write) {
    if (problems.length) throw new Error("Not written: verification problems.");
    const file = "src/data/mainnet-runs.json";
    const runs = JSON.parse(readFileSync(file, "utf8")) as { approve: { tx: string } }[];
    if (runs.some((r) => r.approve.tx.toLowerCase() === approveHash.toLowerCase())) throw new Error("Run already recorded.");
    const { problems: _p, ...record } = out;
    void _p;
    writeFileSync(file, JSON.stringify([...runs, { ...record, verifiedWith: "scripts/verify-mainnet-run.ts" }], null, 2) + "\n");
    console.error(`Recorded in ${file}`);
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
