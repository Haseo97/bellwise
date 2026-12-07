import { tokenByTicker } from "../src/config/tokens";
import { aggregatorAbi } from "../src/lib/abis";
import { baseClient } from "../src/lib/server/clients";
import { previousRoundId } from "../src/lib/checks/rounds";
async function main() {
  const c = baseClient();
  for (const tk of process.argv.slice(2)) {
    const t = tokenByTicker(tk);
    const l = await c.readContract({ address: t.navFeed, abi: aggregatorAbi, functionName: "latestRoundData" });
    let rid: bigint | null = l[0]; const ts: number[] = [];
    while (rid && ts.length < 200) {
      const ids: bigint[] = []; let x: bigint | null = rid;
      for (let i = 0; i < 25 && x; i++) { ids.push(x); x = previousRoundId(x); }
      const res = await c.multicall({ contracts: ids.map((id) => ({ address: t.navFeed, abi: aggregatorAbi, functionName: "getRoundData", args: [id] }) as const) });
      for (const r of res) if (r.status === "success") ts.push(Number((r.result as readonly bigint[])[3]));
      rid = x;
      if (ts[ts.length - 1] < Date.parse("2026-12-03T00:00:00Z") / 1000) break;
    }
    const fri = ts.filter((s) => s >= Date.parse("2026-12-04T14:30:00Z") / 1000 && s <= Date.parse("2026-12-04T21:00:00Z") / 1000).sort();
    const gaps = fri.slice(1).map((s, i) => (s - fri[i]) / 60);
    console.log(tk, "rounds in Fri session:", fri.length, "max gap min:", Math.max(...gaps).toFixed(1), "median gap:", gaps.sort((a,b)=>a-b)[Math.floor(gaps.length/2)]?.toFixed(1));
  }
}
main();
