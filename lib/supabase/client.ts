import { createClient, type UserResponse } from "@supabase/supabase-js";

export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const serverGetUser = supabase.auth.getUser.bind(supabase.auth);

/**
 * Asks the auth server for the user (fresh user_metadata, e.g. right after a payment was confirmed
 * by a webhook). Slower: one extra round trip. Most screens only need who is signed in.
 */
export function getFreshUser(): Promise<UserResponse> {
  return serverGetUser();
}

// Speed: about 70 places call supabase.auth.getUser(), which asks the auth server every time, so each
// page waited one extra round trip before it could load its data. In the browser the signed-in user is
// already in the session on the device (getSession() refreshes it when it has expired), and the
// database checks every request with its own rules anyway. With a token argument, or without a
// session, it still asks the server.
if (typeof window !== "undefined") {
  supabase.auth.getUser = (async (jwt?: string): Promise<UserResponse> => {
    if (jwt) return serverGetUser(jwt);
    const { data, error } = await supabase.auth.getSession();
    const user = data.session?.user;
    if (!error && user) return { data: { user }, error: null } as UserResponse;
    return serverGetUser();
  }) as typeof supabase.auth.getUser;
}
