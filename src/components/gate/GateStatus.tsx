"use client";

import { useEffect, useState } from "react";
import { DateTime } from "luxon";
import { gateReasonLabel } from "@/lib/market/gateLabel";

interface Row {
  ticker: string;
  symbol: string;
  token: string;
  live: boolean;
  reason: string;
  feed: string | null;
  heartbeat: number | null;
  answer: number | null;
  updatedAt: number | null;
  corporateActionUntil: number | null;
}
interface Data {
  configured: boolean;
  gate?: string;
  chainTime?: number;
  session?: { date: number; openTs: number; closeTs: number } | null;
  params?: { openMargin: number | null; closeMargin: number | null; grace: number | null };
  tokens?: Row[];
  error?: string;
}

const et = (ms: number, fmt = "HH:mm") => DateTime.fromMillis(ms, { zone: "America/New_York" }).toFormat(fmt);
const ago = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.floor(m / 60)} h ${m % 60} min ago` : `${Math.floor(m / 1440)} days ago`;
};


/** Live isSessionLive() per registered token, read from the Base Sepolia gate every 30 s. */
export function GateStatus() {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/gate")
        .then((r) => r.json())
        .then((x) => alive && setD(x))
        .catch(() => {});
    load();
    const id = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  return (
    <section className="card min-w-0 p-5 sm:p-6" aria-labelledby="status-h">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="status-h" className="display text-2xl">
          Live status
        </h2>
        <span className="text-xs text-muted">
          read from the contract{d?.chainTime ? ` at ${et(d.chainTime, "HH:mm:ss 'ET'")}` : ""} · refreshes every 30 s
        </span>
      </div>
      {!d && <div className="skeleton mt-4 h-48 w-full" />}
      {d?.error && <p className="mt-3 text-sm text-bad">Status unavailable: {d.error}</p>}
      {d?.configured === false && <p className="mt-3 text-sm text-muted">Gate not configured in this build.</p>}
      {d?.tokens && (
        <>
          <p className="mt-3 text-sm">
            {d.session ? (
              <>
                Attested session <span className="num">{String(d.session.date).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3")}</span>:{" "}
                <span className="num">
                  {et(d.session.openTs)}–{et(d.session.closeTs)} ET
                </span>
                {d.params?.openMargin != null && (
                  <span className="text-muted">
                    {" "}
                    · margins {d.params.openMargin / 60}/{(d.params.closeMargin ?? 0) / 60} min · grace {(d.params.grace ?? 0) / 60} min
                  </span>
                )}
              </>
            ) : (
              <span className="text-muted">No session attested for the current UTC day (weekend, holiday or outside hours).</span>
            )}
          </p>
          <div className="scroll-x-fade mt-4">
            <div className="scroll-x">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-normal">Token</th>
                  <th className="py-2 pr-3 font-normal">isSessionLive</th>
                  <th className="py-2 pr-3 text-right font-normal">Oracle (mirror)</th>
                  <th className="py-2 pr-3 text-right font-normal">Last round</th>
                  <th className="py-2 text-right font-normal">Heartbeat</th>
                </tr>
              </thead>
              <tbody>
                {d.tokens.map((r) => (
                  <tr key={r.token} className="border-b border-line last:border-0">
                    <td className="py-2 pr-3">
                      <span className="font-medium">{r.symbol}</span>{" "}
                      <span className="num text-xs text-muted" title={r.token}>
                        {r.token.slice(0, 6)}…{r.token.slice(-4)}
                      </span>
                    </td>
                    <td className="py-2 pr-3">
                      <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${r.live ? "bg-good-soft text-good" : "bg-bad-soft text-bad"}`}>
                        {r.live ? "true" : "false"}
                      </span>{" "}
                      <span className="text-xs text-muted">
                        {gateReasonLabel({
                          reason: r.reason,
                          now: d.chainTime ?? 0,
                          session: d.session ? { openTs: d.session.openTs, closeTs: d.session.closeTs } : null,
                          openMarginSec: d.params?.openMargin ?? 300,
                          closeMarginSec: d.params?.closeMargin ?? 300,
                        })}
                      </span>
                    </td>
                    <td className="num py-2 pr-3 text-right">{r.answer != null ? `$${r.answer.toFixed(2)}` : "—"}</td>
                    <td className="num py-2 pr-3 text-right text-xs text-muted">
                      {r.updatedAt && d.chainTime ? ago(d.chainTime - r.updatedAt) : "—"}
                    </td>
                    <td className="num py-2 text-right text-xs text-muted">{r.heartbeat ? `${r.heartbeat / 3600} h` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
