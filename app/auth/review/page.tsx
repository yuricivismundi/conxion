"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { supabase } from "@/lib/supabase/client";

/**
 * Password sign-in for accounts that have a password, i.e. the App Review demo account.
 * Members sign in with an email code; Apple's reviewers can't receive one, so App Store Connect
 * gets this account's email and password in the review notes. Linked only from the iPhone app's
 * Log in screen. Accounts without a password simply get "Invalid login credentials".
 */
export default function PasswordSignInPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (signInError) {
      setError(signInError.message.toLowerCase().includes("banned") ? "This account is suspended." : signInError.message);
      setBusy(false);
      return;
    }
    router.replace("/events");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#0A0A0A] px-4 py-10 text-white">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <div>
          <h1 className="text-xl font-bold">Sign in with password</h1>
          <p className="mt-1 text-sm text-white/55">For demo and review accounts. Members sign in with an email code.</p>
        </div>
        <label className="block text-xs font-semibold uppercase tracking-wider text-white/50">
          Email
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-3 text-base font-normal normal-case tracking-normal text-white focus:border-cyan-300/40 focus:outline-none"
          />
        </label>
        <label className="block text-xs font-semibold uppercase tracking-wider text-white/50">
          Password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-3 text-base font-normal normal-case tracking-normal text-white focus:border-cyan-300/40 focus:outline-none"
          />
        </label>
        {error ? <p className="text-sm text-rose-300">{error}</p> : null}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-xl bg-gradient-to-r from-[#38e5d7] to-[#ff2bd6] px-4 py-3 text-sm font-bold text-[#0A0A0A] disabled:opacity-60"
        >
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <Link href="/auth?mode=login" className="block text-center text-sm text-cyan-300 hover:text-cyan-100">
          Use an email code instead
        </Link>
      </form>
    </main>
  );
}
