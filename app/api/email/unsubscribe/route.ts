import { NextResponse } from "next/server";
import { EMAIL_OPT_OUT_KEY, verifyUnsubscribeToken } from "@/lib/email/unsubscribe";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";

export const runtime = "nodejs";

function page(title: string, body: string, status = 200) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="margin:0;background:#0A0A0A;color:#E0E0E0;font-family:Inter,Arial,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px">
<div style="max-width:440px;text-align:center"><h1 style="color:#fff;font-size:24px">${title}</h1><p style="color:#9aa3b2;line-height:1.5">${body}</p>
<p><a href="/" style="color:#00F5FF">Back to ConXion</a></p></div></body></html>`;
  return new NextResponse(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const userId = url.searchParams.get("u") ?? "";
  const token = url.searchParams.get("t") ?? "";
  if (!verifyUnsubscribeToken(userId, token)) {
    return page("Link not valid", "This unsubscribe link is invalid or incomplete. Reply to any ConXion email and we'll remove you by hand.", 400);
  }
  const service = getSupabaseServiceClient();
  const { data } = await service.auth.admin.getUserById(userId);
  if (!data?.user) return page("Link not valid", "We couldn't find this account.", 404);
  await service.auth.admin.updateUserById(userId, {
    user_metadata: { ...(data.user.user_metadata ?? {}), [EMAIL_OPT_OUT_KEY]: true },
  });
  return page(
    "You're unsubscribed",
    "You won't get weekly event emails or reminders anymore. Important account emails (like sign-in links) will still arrive."
  );
}
