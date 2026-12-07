/**
 * Run the keeper once from the CLI (same code as GET /api/keeper).
 * Usage: npx tsx --env-file=.env.local scripts/keeper.ts [--now 2026-12-07T14:40:00Z]
 * --now is for local fork testing only (anvil with a warped clock).
 */
import { runKeeper } from "../src/lib/server/keeper";

const i = process.argv.indexOf("--now");
const now = i > -1 ? new Date(process.argv[i + 1]) : new Date();

runKeeper(now)
  .then((actions) => {
    for (const a of actions) console.log(`[${a.kind}] ${a.detail}${a.tx ? ` tx=${a.tx}` : ""}`);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
