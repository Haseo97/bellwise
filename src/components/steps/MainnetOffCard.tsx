import { DateTime } from "luxon";
import { REPO_URL } from "@/config/source";
import VERIFIED_RUNS from "@/data/mainnet-runs.json";

interface VerifiedRun {
  approve: { tx: string; at: number };
  legs: { ticker?: string; tx: string }[];
  usdcInTotal: string;
}

/**
 * Read-only notice shown when the mainnet execution flag is off (public deployment): the path exists, is
 * deliberately disabled here, and has a verified user-signed run. No wallet connection, no buttons.
 */
export function MainnetOffCard() {
  const runs = VERIFIED_RUNS as VerifiedRun[];
  const last = runs[runs.length - 1];
  return (
    <div className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="display text-2xl">Base mainnet execution</h3>
        <span className="num rounded bg-bg-2 px-1.5 py-0.5 text-[10px] tracking-widest text-muted">OFF ON THIS DEPLOYMENT</span>
      </div>
      <p className="mt-2 text-sm text-muted">
        Experimental, user-signed, max $25 per execution, unaudited. Exact USDC approval, then one Aerodrome swap per basket leg with
        amountOutMin from a fresh quote. Turned off on the public site; enabled only on a preview build with a feature flag.
      </p>
      {last && (
        <div className="mt-3 text-sm">
          Verified run on {DateTime.fromMillis(last.approve.at, { zone: "America/New_York" }).toFormat("d LLL yyyy, HH:mm 'ET'")}: $
          {(Number(last.usdcInTotal) / 1e6).toFixed(2)} USDC across {last.legs.length} legs.{" "}
          <span className="num mt-1 flex flex-wrap gap-x-4 text-xs [&_a]:inline-block [&_a]:py-1">
            <a className="underline" href={`https://basescan.org/tx/${last.approve.tx}`} target="_blank" rel="noreferrer">
              approve ↗
            </a>
            {last.legs.map((l) => (
              <a key={l.tx} className="underline" href={`https://basescan.org/tx/${l.tx}`} target="_blank" rel="noreferrer">
                {l.ticker} swap ↗
              </a>
            ))}
          </span>
        </div>
      )}
      <p className="mt-3 text-sm">
        <a className="inline-block py-1 underline underline-offset-4" href={`${REPO_URL}#mainnet-execution-experimental`} target="_blank" rel="noreferrer">
          How it works ↗
        </a>
      </p>
    </div>
  );
}
