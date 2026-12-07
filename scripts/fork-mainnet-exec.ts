/**
 * Dev-only audit: replays the exact mainnet execution flow (same helpers and calldata as the app) on a LOCAL
 * anvil fork of Base mainnet with an impersonated test account. Never touches the real chain.
 *   anvil --fork-url <base rpc> --port 8549 --chain-id 8453
 *   curl "https://bellwise.vercel.app/api/snapshot?theme=ai-compute&notional=10" -o snap.json
 *   npx tsx scripts/fork-mainnet-exec.ts snap.json 25
 */
import { readFileSync } from "node:fs";
import { createTestClient, createPublicClient, encodeFunctionData, http, type Address, parseAbi } from "viem";
import { base } from "viem/chains";
import { USDC_BASE } from "@/config/tokens";
import { AERO_METADEX_FACTORY, AERO_METAQUOTER, metaquoterAbi } from "@/lib/abis";
import {
  AERO_SWAP_ROUTER,
  buildApprove,
  buildRevoke,
  buildSwap,
  clPoolAbi,
  erc20Abi,
  minOut,
  planExecution,
  quoteWithinGap,
  swapRouterAbi,
} from "@/lib/mainnet/execution";
import { DATA_SUFFIX } from "@/lib/builderCode";

const RPC = "http://127.0.0.1:8549";
const user = "0x00000000000000000000000000000000000B0b5E" as Address;
const pc = createPublicClient({ chain: base, transport: http(RPC) });
const tc = createTestClient({ chain: base, mode: "anvil", transport: http(RPC) });

const snap = JSON.parse(readFileSync(process.argv[2], "utf8"));
// Equal weights over 90% (10% cash buffer), like the default rules.
const weights = snap.tokens.map(() => Math.floor(9000 / snap.tokens.length));
const AMOUNT = Number(process.argv[3] ?? 10);

async function send(to: Address, data: `0x${string}`) {
  const hash = await tc.request({ method: "eth_sendTransaction", params: [{ from: user, to, data, gas: "0x1e8480" }] } as never);
  await tc.mine({ blocks: 1 });
  return pc.getTransactionReceipt({ hash: hash as `0x${string}` });
}

async function main() {
  console.log("router.factory() =", await pc.readContract({ address: AERO_SWAP_ROUTER, abi: swapRouterAbi, functionName: "factory" }), "expected", AERO_METADEX_FACTORY);
  await tc.impersonateAccount({ address: user });
  await tc.setBalance({ address: user, value: 10n ** 18n });
  // Fund the test account with 100 USDC from a USDC holder (impersonated on the fork only).
  const whale = "0x3304E22DDaa22bCdC5fCa2269b418046aE7b566A" as Address; // Base USDC holder
  await tc.impersonateAccount({ address: whale });
  await tc.setBalance({ address: whale, value: 10n ** 18n });
  const fund = await tc.request({ method: "eth_sendTransaction", params: [{ from: whale, to: USDC_BASE, data: encodeFunctionData({ abi: parseAbi(["function transfer(address,uint256)"]), functionName: "transfer", args: [user, 100n * 10n ** 6n] }) }] } as never);
  await tc.mine({ blocks: 1 });
  void fund;
  const usdc0 = await pc.readContract({ address: USDC_BASE, abi: erc20Abi, functionName: "balanceOf", args: [user] });
  console.log("USDC balance", Number(usdc0) / 1e6);

  const legsIn = snap.tokens.map((t: { ticker: string; address: Address; decimals: number; multiplier: number; oracle: { answer: number } }, i: number) => ({
    ticker: t.ticker, token: t.address, weightBps: weights[i], decimals: t.decimals, multiplier: t.multiplier, referencePrice: t.oracle.answer,
  }));
  const plan = planExecution(legsIn, AMOUNT);
  console.log("approve", Number(plan.approveAmount) / 1e6, "cash", Number(plan.cashUsdc) / 1e6);

  const prepared = [];
  for (const leg of plan.legs) {
    const pool = snap.tokens.find((t: { address: string }) => t.address === leg.token).quote.pool as Address;
    const [factory, ts, t0, t1] = await Promise.all(
      (["factory", "tickSpacing", "token0", "token1"] as const).map((fn) => pc.readContract({ address: pool, abi: clPoolAbi, functionName: fn })),
    );
    const { result } = await pc.simulateContract({ address: AERO_METAQUOTER, abi: metaquoterAbi, functionName: "quoteExactInput", args: [[pool], USDC_BASE, leg.amountIn] });
    const q = result[0];
    console.log(leg.ticker, { pool, factoryOk: String(factory).toLowerCase() === AERO_METADEX_FACTORY.toLowerCase(), ts, pair: [t0, t1].map((x) => String(x).slice(0, 8)), amountIn: Number(leg.amountIn) / 1e6, quoted: Number(q) / 1e8, ref: Number(leg.referenceOut) / 1e8, gapOk: quoteWithinGap(q, leg.referenceOut, 1) });
    prepared.push({ leg, ts: Number(ts), q });
  }

  const ar = await send(USDC_BASE, buildApprove(plan.approveAmount, DATA_SUFFIX).data);
  console.log("approve status", ar.status, "allowance", Number(await pc.readContract({ address: USDC_BASE, abi: erc20Abi, functionName: "allowance", args: [user, AERO_SWAP_ROUTER] })) / 1e6);

  // Negative test first: amountOutMin above the quote must revert (and not consume allowance).
  {
    const p = prepared[0];
    const tx = buildSwap({ token: p.leg.token, tickSpacing: p.ts, amountIn: p.leg.amountIn, amountOutMin: (p.q * 105n) / 100n, recipient: user, deadline: BigInt(Math.floor(Date.now() / 1000) + 3600) }, DATA_SUFFIX);
    try {
      await pc.call({ account: user, to: tx.to, data: tx.data });
      console.log("NEGATIVE TEST FAILED: swap with minOut > quote did not revert");
    } catch (e) {
      console.log("minOut > quote reverts:", (e as Error).message.split("\n").find((l) => /revert|reason|Error/i.test(l))?.slice(0, 120));
    }
  }

  const block = await pc.getBlock();
  for (const p of prepared) {
    const min = minOut(p.q, 0.5);
    const before = await pc.readContract({ address: p.leg.token, abi: erc20Abi, functionName: "balanceOf", args: [user] });
    const tx = buildSwap({ token: p.leg.token, tickSpacing: p.ts, amountIn: p.leg.amountIn, amountOutMin: min, recipient: user, deadline: block.timestamp + 600n }, DATA_SUFFIX);
    const r = await send(tx.to, tx.data);
    const after = await pc.readContract({ address: p.leg.token, abi: erc20Abi, functionName: "balanceOf", args: [user] });
    console.log(p.leg.ticker, "swap", r.status, "got", Number(after - before) / 1e8, "min", Number(min) / 1e8, "quote", Number(p.q) / 1e8, "gas", r.gasUsed, "ok", after - before >= min);
  }
  const usdc1 = await pc.readContract({ address: USDC_BASE, abi: erc20Abi, functionName: "balanceOf", args: [user] });
  const left = await pc.readContract({ address: USDC_BASE, abi: erc20Abi, functionName: "allowance", args: [user, AERO_SWAP_ROUTER] });
  console.log("USDC spent", Number(usdc0 - usdc1) / 1e6, "remaining allowance", Number(left) / 1e6);

  // Interrupted run: approve, one swap, then reset the leftover allowance with buildRevoke.
  await send(USDC_BASE, buildApprove(plan.approveAmount, DATA_SUFFIX).data);
  const p0 = prepared[0];
  const q0 = (await pc.simulateContract({ address: AERO_METAQUOTER, abi: metaquoterAbi, functionName: "quoteExactInput", args: [[snap.tokens[0].quote.pool], USDC_BASE, p0.leg.amountIn] })).result[0];
  await send(AERO_SWAP_ROUTER, buildSwap({ token: p0.leg.token, tickSpacing: p0.ts, amountIn: p0.leg.amountIn, amountOutMin: minOut(q0, 0.5), recipient: user, deadline: (await pc.getBlock()).timestamp + 600n }, DATA_SUFFIX).data);
  const mid = await pc.readContract({ address: USDC_BASE, abi: erc20Abi, functionName: "allowance", args: [user, AERO_SWAP_ROUTER] });
  const rr = await send(USDC_BASE, buildRevoke(DATA_SUFFIX).data);
  const end = await pc.readContract({ address: USDC_BASE, abi: erc20Abi, functionName: "allowance", args: [user, AERO_SWAP_ROUTER] });
  console.log("interrupted run: allowance after 1 swap", Number(mid) / 1e6, "-> revoke", rr.status, "->", Number(end) / 1e6);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
