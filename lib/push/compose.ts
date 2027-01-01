/**
 * What a push notification says. Pure functions, shared by the dispatcher and the tests.
 */

/** Chats that send a push: one-to-one only (event and group chats can be busy). */
export const PUSH_THREAD_TYPES = new Set(["connection", "direct", "trip"]);

const REPLY_MARKER_REGEX = /^\[\[reply:([a-zA-Z0-9_-]+)\]\]\n?/;
const POST_TAG_REGEX = /\[\[post_tag:(update|announcement|ticket|reminder)\]\]\n?/;

/** The text people see in the chat: without reply and post-tag markers, on one line, cut to `max`. */
export function messagePreview(body: string | null | undefined, max = 140) {
  const text = (body ?? "").replace(REPLY_MARKER_REGEX, "").replace(POST_TAG_REGEX, "");
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, max - 1).trimEnd()}…`;
}

export type PushThreadRow = {
  id: string;
  thread_type: string | null;
  connection_id?: string | null;
  trip_id?: string | null;
};

/** The Messages link that opens this chat (same tokens as the inbox uses). */
export function threadToken(thread: PushThreadRow): string | null {
  if (thread.thread_type === "connection" && thread.connection_id) return `conn:${thread.connection_id}`;
  if (thread.thread_type === "trip" && thread.trip_id) return `trip:${thread.trip_id}`;
  if (thread.thread_type === "direct") return `direct:${thread.id}`;
  return null;
}

export function threadPath(thread: PushThreadRow) {
  const token = threadToken(thread);
  return token ? `/messages?thread=${encodeURIComponent(token)}` : "/messages";
}

/** Only paths inside the app; anything else opens the notifications page. */
export function safeAppPath(link: string | null | undefined, fallback = "/notifications") {
  const value = (link ?? "").trim();
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  return value;
}

export function messageAlert(params: { senderName: string | null | undefined; body: string; thread: PushThreadRow }) {
  const name = (params.senderName ?? "").trim() || "New message";
  const preview = messagePreview(params.body) || "Sent you a message";
  return {
    title: name,
    body: preview,
    url: threadPath(params.thread),
    threadId: params.thread.id,
    collapseId: `t:${params.thread.id}`,
  };
}

export function notificationAlert(params: { title: string | null | undefined; body: string | null | undefined; linkUrl: string | null | undefined; id: string }) {
  const title = (params.title ?? "").trim() || "ConXion";
  const body = messagePreview(params.body, 180) || "Open ConXion to see what's new.";
  const url = safeAppPath(params.linkUrl);
  const threadMatch = url.match(/[?&]thread=([^&#]+)/);
  return {
    title,
    body,
    url,
    threadId: threadMatch ? decodeURIComponent(threadMatch[1]) : null,
    collapseId: `n:${params.id}`,
  };
}
