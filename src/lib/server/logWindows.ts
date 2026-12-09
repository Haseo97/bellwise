/** [fromBlock, toBlock] ranges of at most `window + 1` blocks, newest first, from `head` down to `floor` (inclusive). */
export function logWindows(head: bigint, floor: bigint, window: bigint, max: number): [bigint, bigint][] {
  const out: [bigint, bigint][] = [];
  for (let w = 0n; out.length < max; w++) {
    const toBlock = head - w * (window + 1n);
    if (toBlock < floor) break;
    out.push([toBlock - window < floor ? floor : toBlock - window, toBlock]);
  }
  return out;
}
