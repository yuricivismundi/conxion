"use client";

import { useEffect } from "react";
import { supabase } from "@/lib/supabase/client";

/**
 * Signs out a member whose account an admin suspended while they were signed in.
 * Suspension also bans the login, so once the current session expires they can't get back in;
 * this makes it take effect on their next page load instead of up to an hour later.
 */
export default function SuspensionGuard() {
  useEffect(() => {
    let cancelled = false;

    async function check(userId: string | null | undefined) {
      if (!userId || cancelled) return;
      const res = await supabase.from("profiles").select("suspended_at").eq("user_id", userId).maybeSingle();
      // Before the suspension SQL runs the column doesn't exist: the query errors and nothing happens.
      const suspendedAt = (res.data as { suspended_at?: string | null } | null)?.suspended_at;
      if (cancelled || res.error || !suspendedAt) return;
      await supabase.auth.signOut({ scope: "local" }).catch(() => null);
      window.location.replace("/auth?mode=login&suspended=1");
    }

    void supabase.auth.getSession().then(({ data }) => check(data.session?.user?.id));
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      // Deferred: calling Supabase inside this callback can deadlock the auth client.
      if (event === "SIGNED_IN") window.setTimeout(() => void check(session?.user?.id), 0);
    });

    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, []);

  return null;
}
