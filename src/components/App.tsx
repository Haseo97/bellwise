"use client";

import { AnimatePresence, LayoutGroup, m, useReducedMotion } from "motion/react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { THEMES, themeById } from "@/config/themes";
import { DEFAULT_CHECKS, DEFAULT_RULES, type CheckSettings } from "@/config/defaults";
import type { BasketRules } from "@/lib/basket/generate";
import { evaluate } from "@/lib/evaluate";
import type { Snapshot } from "@/lib/types";
import { CADENCE_MS, receiptFrom, store, uid, type Cadence, type LocalSchedule, type Receipt } from "@/lib/client/store";
import { getExecutionWindow } from "@/lib/market/session";
import { themeTokensOf, type ReplayData } from "@/lib/client/replay";
import { mainnetExecutionEnabled } from "@/lib/mainnet/execution";
import { MarketPill } from "./MarketPill";
import { MotionProvider, useSpring } from "./MotionProvider";
import { Footer } from "./Footer";
import { ModeToggle } from "./ModeToggle";
import { useDebounced, useNow } from "./hooks";
import { Landing } from "./steps/Landing";
import { ThemePicker } from "./steps/ThemePicker";
import { ThemeHeader } from "./steps/ThemeHeader";
import { Rules } from "./steps/Rules";
import { Preview } from "./steps/Preview";
import { Schedule } from "./steps/Schedule";
import { Activity } from "./steps/Activity";
import { ExecutionHistory } from "./ExecutionHistory";


// Wallet code (wagmi/viem) is only loaded when the user opens the onchain path.
const OnchainSchedule = dynamic(() => import("./onchain/OnchainSchedule"), {
  ssr: false,
  loading: () => <div className="skeleton h-28 w-full" />,
});
const WalletButton = dynamic(() => import("./onchain/WalletButton"), {
  ssr: false,
  loading: () => <span className="skeleton inline-block h-8 w-32 rounded-full" />,
});
// Experimental mainnet path: only bundled into the page when NEXT_PUBLIC_MAINNET_EXECUTION is on.
const MainnetExecute = dynamic(() => import("./onchain/MainnetExecute"), { ssr: false, loading: () => <div className="skeleton h-28 w-full" /> });
const OnchainLog = dynamic(() => import("./onchain/OnchainLog"), { ssr: false, loading: () => <div className="skeleton h-40 w-full" /> });

type Step = "landing" | "themes" | "rules" | "preview" | "schedule" | "activity";
const FLOW: { id: Step; label: string }[] = [
  { id: "themes", label: "Theme" },
  { id: "rules", label: "Rules" },
  { id: "preview", label: "Preview" },
  { id: "schedule", label: "Schedule" },
  { id: "activity", label: "Activity" },
];

async function fetchSnapshot(themeId: string, notional: number, signal?: AbortSignal): Promise<Snapshot> {
  const res = await fetch(`/api/snapshot?theme=${themeId}&notional=${notional}`, { signal });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as Snapshot;
}

/** Header wallet entry. wagmi is only downloaded on first click (or if a wallet was connected before). */
function HeaderWallet() {
  const [load, setLoad] = useState<"no" | "restore" | "open">("no");
  useEffect(() => {
    try {
      // Only preload wallet code if a connection is still active (wagmi keeps `current` non-null).
      const active = /"current":"/.test(localStorage.getItem("wagmi.store") ?? "");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore a previous wallet session after mount
      if (active) setLoad("restore");
    } catch {}
    const onConnected = () => setLoad((l) => (l === "no" ? "restore" : l));
    window.addEventListener("bw-wallet-connected", onConnected);
    return () => window.removeEventListener("bw-wallet-connected", onConnected);
  }, []);
  if (load !== "no") return <WalletButton startOpen={load === "open"} />;
  return (
    <button onClick={() => setLoad("open")} className="rounded-full bg-fg px-3.5 py-1.5 text-sm text-bg">
      Connect wallet
    </button>
  );
}

/** Step transitions: short exit, and opacity never drops to 0 so there is never an empty frame. */
const STEP_EXIT_SEC = 0.12;
const STEP_MIN_OPACITY = 0.35;

function Flow() {
  const spring = useSpring();
  const reduceMotion = useReducedMotion();
  const [step, setStep] = useState<Step>("landing");
  const [themeId, setThemeId] = useState<string>(THEMES[0].id);
  const [rules, setRules] = useState<BasketRules>({ ...DEFAULT_RULES });
  const [settings, setSettings] = useState<CheckSettings>({ ...DEFAULT_CHECKS });
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [snapError, setSnapError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [schedules, setSchedules] = useState<LocalSchedule[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  // Step whose content is actually mounted (lags `step` while the old step exits), so the landing hero and
  // the header market pill never coexist in the DOM.
  const [mountedStep, setMountedStep] = useState<Step>("landing");
  const navigated = useRef(false);
  const [replay, setReplay] = useState<ReplayData | null>(null);
  // Checkbox reflects the click immediately while the stored snapshot loads.
  const [replayPending, setReplayPending] = useState(false);
  const now = useNow(5000);
  const theme = themeById(themeId)!;

  // localStorage (wrapped in try/catch inside store)
  useEffect(() => {
    // Hydrate from localStorage after mount (not available during SSR).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSchedules(store.schedules());
    setReceipts(store.receipts());
  }, []);
  const saveSchedules = useCallback((s: LocalSchedule[]) => {
    setSchedules(s);
    store.saveSchedules(s);
  }, []);
  const addReceipt = useCallback((r: Receipt) => {
    setReceipts((prev) => {
      const next = [r, ...prev];
      store.saveReceipts(next);
      return next;
    });
  }, []);

  // Quote notional ~ the largest leg (conservative for the impact check); debounced while dragging.
  const notional = useDebounced(Math.max(10, Math.round((rules.amountUsd * Math.min(rules.maxPerStockPct, 100 - rules.cashBufferPct)) / 100 / 10) * 10), 600);

  const load = useCallback(async () => {
    setLoading(true);
    setSnapError(null);
    try {
      setSnapshot(await fetchSnapshot(themeId, notional));
    } catch (e) {
      setSnapError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [themeId, notional]);

  useEffect(() => {
    if (step === "landing" || step === "themes") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on step change
    load();
    if (step !== "preview") return;
    const id = setInterval(load, 30_000);
    return () => clearInterval(id);
  }, [step, load]);

  useEffect(() => {
    if (step !== "preview") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- brief "checking…" state for the chip flip
    setChecking(true);
    const id = setTimeout(() => setChecking(false), 700);
    return () => clearTimeout(id);
  }, [step]);

  const liveEvaluation = useMemo(
    () => (snapshot && now ? evaluate(snapshot.tokens, rules, settings, now) : null),
    [snapshot, rules, settings, now],
  );
  // Replay: the same checks re-run against a stored snapshot from a real session, evaluated at its capture time.
  const replayEvaluation = useMemo(
    () => (replay ? evaluate(themeTokensOf(replay, theme), rules, settings, new Date(replay.capturedAt)) : null),
    [replay, theme, rules, settings],
  );
  const evaluation = replayEvaluation ?? liveEvaluation;
  const toggleReplay = async (on: boolean) => {
    if (!on) {
      setReplayPending(false);
      return setReplay(null);
    }
    setReplayPending(true);
    try {
      const { loadReplay } = await import("@/lib/client/replay");
      setReplay(await loadReplay());
    } finally {
      setReplayPending(false);
    }
  };

  // Simulated scheduler: checks due schedules every 30 s while the page is open.
  const schedulesRef = useRef(schedules);
  useEffect(() => {
    schedulesRef.current = schedules;
  }, [schedules]);
  useEffect(() => {
    const tick = async () => {
      const list = schedulesRef.current;
      const t = Date.now();
      const due = list.filter((s) => s.active && s.mode === "simulate" && s.nextRunAt <= t);
      if (!due.length) return;
      const updated = [...list];
      for (const s of due) {
        const th = themeById(s.themeId);
        if (!th) continue;
        const lastSkip = s.lastSkipAt ?? 0;
        // Cheap pre-check: if the market is closed, log one skip per 15 min without fetching.
        const market = getExecutionWindow(new Date(t), settings.sessionMarginMinutes);
        try {
          if (!market.open && t - lastSkip < 15 * 60_000) continue;
          const snap = await fetchSnapshot(s.themeId, Math.round((s.rules.amountUsd * s.rules.maxPerStockPct) / 100));
          const ev = evaluate(snap.tokens, s.rules, settings, new Date());
          if (!ev.canExecute && t - lastSkip < 15 * 60_000) continue;
          addReceipt(receiptFrom(ev, th.name, s.rules, s.id));
          const idx = updated.findIndex((x) => x.id === s.id);
          updated[idx] = ev.canExecute ? { ...s, nextRunAt: t + CADENCE_MS[s.cadence] } : { ...s, lastSkipAt: t };
        } catch {
          /* network error: retry next tick */
        }
      }
      saveSchedules(updated);
    };
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, [addReceipt, saveSchedules, settings]);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  const go = (s: Step) => {
    navigated.current = true;
    setStep(s);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };

  /** After a step change, move focus to the new step's heading (screen readers announce the new step). */
  const focusHeading = useCallback(() => {
    if (!navigated.current) return;
    const h = document.querySelector<HTMLElement>("main [data-step-heading]");
    h?.focus({ preventScroll: true });
  }, []);

  const onBuy = () => {
    if (!evaluation) return;
    const r = receiptFrom(evaluation, theme.name, rules, undefined, replay?.capturedAt);
    addReceipt(r);
    flash(
      replay
        ? "Replay receipt logged (SIMULATED, stored snapshot — not live)."
        : r.status === "executed"
          ? "Simulated buy executed and logged."
          : "Simulated buy skipped — reasons logged.",
    );
    go("activity");
  };

  const onCreateSimulated = (cadence: Cadence) => {
    const s: LocalSchedule = {
      id: uid(),
      themeId,
      themeName: theme.name,
      rules: { ...rules },
      cadence,
      createdAt: Date.now(),
      nextRunAt: Date.now(),
      active: true,
      mode: "simulate",
    };
    saveSchedules([s, ...schedules]);
    flash("Simulated schedule created. First run is checked right away.");
    go("activity");
  };

  const stepIndex = FLOW.findIndex((f) => f.id === step);

  return (
    <div className="relative z-10 mx-auto w-full max-w-6xl px-5 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3 py-5">
        <button onClick={() => go("landing")} className="display text-2xl" aria-label="Bellwise home">
          Bellwise
        </button>
        {mountedStep !== "landing" && step !== "landing" && (
          // Own row on phones (below the logo + controls), inline from sm up.
          <div className="order-last w-full sm:order-none sm:ml-auto sm:w-auto">
            <MarketPill compact marginMinutes={settings.sessionMarginMinutes} />
          </div>
        )}
        <div className="flex items-center gap-3">
          <button onClick={() => go("activity")} className="text-sm text-muted hover:text-fg">
            Activity{receipts.length ? ` (${receipts.length})` : ""}
          </button>
          <ModeToggle />
          <HeaderWallet />
        </div>
      </header>

      {step !== "landing" && mountedStep !== "landing" && (
        <nav aria-label="Steps" className="mb-8 overflow-x-auto [scrollbar-width:none]">
          <ol className="flex min-w-max gap-1 text-sm">
            {FLOW.map((f, i) => {
              const active = f.id === step;
              const reachable = i <= stepIndex || f.id === "activity" || (f.id !== "schedule" && i <= 2);
              return (
                <li key={f.id} className="relative">
                  <button
                    disabled={!reachable}
                    onClick={() => go(f.id)}
                    className={`relative rounded-full px-3.5 py-1.5 ${active ? "text-accent-fg" : "text-muted"} disabled:opacity-40`}
                    aria-current={active ? "step" : undefined}
                  >
                    {active && <m.span layoutId="step-pill" className="absolute inset-0 -z-10 rounded-full bg-accent" transition={spring} />}
                    <span className="num mr-1.5 text-xs opacity-70">{i + 1}</span>
                    {f.label}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      )}

      <LayoutGroup>
        {/* mode="wait": the old step exits (<= 120 ms) before the new one enters with a spring, so two steps never
            overlap. Opacity never reaches 0 between steps, so no frame is ever empty; reduced motion swaps instantly.
            The theme card/header still morphs via the shared layoutId. */}
        <AnimatePresence mode="wait" initial={false}>
          <m.main
            key={step}
            variants={{
              initial: reduceMotion ? { opacity: 1, y: 0 } : { opacity: STEP_MIN_OPACITY, y: 12 },
              enter: { opacity: 1, y: 0, transition: reduceMotion ? { duration: 0 } : spring },
              exit: reduceMotion
                ? { opacity: 1, transition: { duration: 0 } }
                : { opacity: STEP_MIN_OPACITY, y: -6, transition: { duration: STEP_EXIT_SEC, ease: "easeOut" } },
            }}
            initial="initial"
            animate="enter"
            exit="exit"
            onAnimationStart={(def) => def === "enter" && setMountedStep(step)}
            onAnimationComplete={(def) => def === "enter" && focusHeading()}
            className="space-y-6"
          >
            {step === "landing" && (
              <Landing onStart={() => go("themes")} history={<ExecutionHistory compact mainnet={receipts.filter((r) => r.kind === "MAINNET")} />} />
            )}
            {step === "themes" && (
              <ThemePicker
                onPick={(id) => {
                  if (id !== themeId) setSnapshot(null);
                  setThemeId(id);
                  go("rules");
                }}
              />
            )}
            {(step === "rules" || step === "preview" || step === "schedule") && <ThemeHeader theme={theme} onChange={() => go("themes")} />}
            {step === "rules" && (
              <Rules theme={theme} rules={rules} setRules={setRules} settings={settings} setSettings={setSettings} snapshot={snapshot} onNext={() => go("preview")} />
            )}
            {step === "preview" && (
              <Preview
                evaluation={evaluation}
                loading={replay ? false : loading && !snapshot ? true : checking}
                error={replay ? null : snapError}
                onBuy={onBuy}
                onSchedule={() => go("schedule")}
                onRetry={load}
                replay={replay ? { capturedAt: replay.capturedAt, notionalUsd: replay.notionalUsd } : null}
                onToggleReplay={toggleReplay}
                replayPending={replayPending}
                mainnetSlot={
                  mainnetExecutionEnabled() ? (
                    <MainnetExecute
                      evaluation={liveEvaluation}
                      themeName={theme.name}
                      dataAt={snapshot ? Number(snapshot.at) : null}
                      settings={settings}
                      replay={!!replay}
                      onReceipt={(r) => {
                        addReceipt(r);
                        flash(r.status === "executed" ? "Mainnet execution confirmed and logged (MAINNET)." : "Mainnet execution incomplete — logged with tx links.");
                      }}
                    />
                  ) : null
                }
              />
            )}
            {step === "schedule" && (
              <Schedule
                theme={theme}
                rules={rules}
                marginMinutes={settings.sessionMarginMinutes}
                onCreateSimulated={onCreateSimulated}
                onchainSlot={(cadence) => (
                  <OnchainSchedule
                    theme={theme}
                    rules={rules}
                    settings={settings}
                    cadence={cadence}
                    evaluation={evaluation}
                    onCreated={(s) => {
                      saveSchedules([s, ...schedules]);
                      flash("Onchain schedule created on Base Sepolia.");
                      go("activity");
                    }}
                  />
                )}
              />
            )}
            {step === "activity" && (
              <Activity
                receipts={receipts}
                schedules={schedules}
                onCancel={(id) => saveSchedules(schedules.map((s) => (s.id === id ? { ...s, active: false } : s)))}
                onClear={() => {
                  // Only simulated receipts are cleared; MAINNET receipts (real tx hashes) are kept.
                  const keep = receipts.filter((r) => r.kind === "MAINNET");
                  setReceipts(keep);
                  store.saveReceipts(keep);
                }}
                history={<ExecutionHistory mainnet={receipts.filter((r) => r.kind === "MAINNET")} />}
                onchainLog={<OnchainLog />}
              />
            )}
          </m.main>
        </AnimatePresence>
      </LayoutGroup>

      <AnimatePresence>
        {toast && (
          <m.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="surface-solid fixed bottom-4 left-1/2 z-40 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 px-4 py-3 text-sm"
            role="status"
          >
            {toast}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function App() {
  return (
    <MotionProvider>
      <Flow />
      <Footer />
    </MotionProvider>
  );
}
