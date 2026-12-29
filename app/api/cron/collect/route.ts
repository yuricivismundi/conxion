// Weekly event collector (Vercel cron, a few times a day — see vercel.json).
// Each run reads ONE city whose listings weren't read in the last week, and saves new events to the
// review list (public.event_collector_queue). Nothing is published until an admin imports it on
// /admin/events/import. Admins can also run it by hand: GET with their bearer token (?city=madrid).

import { NextResponse } from "next/server";
import { runScheduledCollect } from "@/lib/events/collector/scheduled";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Fluid compute (Vercel default): Hobby allows up to 300 s.
export const maxDuration = 120;

async function isAdminRequest(req: Request, service: ReturnType<typeof getSupabaseServiceClient>) {
  const token = getBearerToken(req);
  if (!token) return false;
  const { data } = await getSupabaseUserClient(token).auth.getUser(token);
  if (!data.user) return false;
  const { data: adminRow } = await service.from("admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
  return Boolean(adminRow);
}

export async function GET(req: Request) {
  const started = Date.now();
  const service = getSupabaseServiceClient();
  const secret = process.env.CRON_SECRET;
  const fromCron = Boolean(secret) && req.headers.get("authorization") === `Bearer ${secret}`;
  if (!fromCron && !(await isAdminRequest(req, service))) {
    return NextResponse.json({ ok: false, error: "Not authorized." }, { status: 401 });
  }
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return NextResponse.json({ ok: false, error: "ANTHROPIC_API_KEY is not set." }, { status: 503 });

  const cityKey = new URL(req.url).searchParams.get("city");
  // Leave room to save the results before the time limit.
  const result = await runScheduledCollect(service, apiKey, { cityKey, deadline: started + 100_000 });
  return NextResponse.json({ ...result, ms: Date.now() - started }, { status: result.ok ? 200 : 500 });
}
