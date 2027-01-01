import type { Metadata } from "next";
import { createClient } from "@supabase/supabase-js";

type Props = { params: Promise<{ token: string }>; children: React.ReactNode };

// Link previews for group invites (WhatsApp, Telegram, iMessage): the group's name instead of the generic ConXion card.
async function fetchInviteGroup(token: string) {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    // Groups are private, so only the server can look one up by its invite token.
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key || !/^[0-9a-z]{16,64}$/i.test(token)) return null;
    const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data } = await client
      .from("groups")
      .select("title, description, cover_url")
      .eq("invite_token", token)
      .maybeSingle();
    return data as { title?: string | null; description?: string | null; cover_url?: string | null } | null;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const group = await fetchInviteGroup(token);
  const title = group?.title ? `Join “${group.title}” on ConXion` : "You're invited to a group on ConXion";
  const description = group?.description?.trim()
    ? group.description.trim().slice(0, 160)
    : "A private dance group on ConXion. Tap to join the group chat.";
  const image = group?.cover_url || "/branding/conxion-share.png";
  const images = [{ url: image, width: 1200, height: 630, alt: title }];
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title, description, images, type: "website", siteName: "ConXion" },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default function GroupInviteLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
