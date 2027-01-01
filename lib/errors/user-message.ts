// Database and network errors in plain words. Screens showed texts like
// 'duplicate key value violates unique constraint "trips_no_duplicate_per_user"'. Our own messages
// (from the app's routes and database checks) are already written for people and pass through unchanged.

const RULES: Array<[RegExp, string]> = [
  [/duplicate key value violates unique constraint/i, "That already exists."],
  [/violates foreign key constraint/i, "Something this depends on was removed. Refresh the page and try again."],
  [/violates (check|not-null) constraint|null value in column|invalid input (syntax|value)|value too long for type/i, "Some details aren't valid. Check them and try again."],
  [/row-level security|^permission denied for /i, "You can't do that here. Refresh the page, or sign in again."],
  [/JWT expired|invalid JWT|jwt malformed|refresh token/i, "You were signed out. Sign in again to continue."],
  [/statement timeout|canceling statement/i, "That took too long. Try again in a moment."],
  [
    /could not find the function|schema cache|column .* does not exist|relation .* does not exist|Could not find a relationship/i,
    "This part of ConXion is being updated. Try again in a few minutes.",
  ],
  [
    /^(TypeError: )?(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|The network connection was lost\.?|The Internet connection appears to be offline\.?)$/i,
    "No connection. Check your internet and try again.",
  ],
];

/** Shows an error as something a person can act on; app-written messages are returned as they are. */
export function toUserMessage(message: string | null | undefined, fallback = "Something went wrong. Try again."): string {
  const text = (message ?? "").trim();
  if (!text) return fallback;
  for (const [pattern, friendly] of RULES) {
    if (pattern.test(text)) return friendly;
  }
  return text;
}
