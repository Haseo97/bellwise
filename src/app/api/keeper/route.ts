import { NextResponse, type NextRequest } from "next/server";
import { runKeeper } from "@/lib/server/keeper";

export const maxDuration = 60;

/**
 * Keeper endpoint. Triggered every 5 minutes by .github/workflows/keeper.yml (or Vercel Cron).
 * Requires `Authorization: Bearer $CRON_SECRET`.
 */
async function handle(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const actions = await runKeeper(new Date());
    console.log("[keeper]", JSON.stringify(actions));
    return NextResponse.json({ at: new Date().toISOString(), actions });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message.slice(0, 200) }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
