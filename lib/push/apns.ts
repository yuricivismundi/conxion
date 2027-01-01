import { connect, constants, type ClientHttp2Session } from "node:http2";
import { createPrivateKey, sign, type KeyObject } from "node:crypto";

/**
 * Apple Push Notification service (APNs) sender, token-based (.p8 key). Server only.
 *
 * Env (Vercel):
 *   APNS_KEY_ID       10-character Key ID of the .p8 key (Apple Developer → Keys)
 *   APNS_TEAM_ID      10-character Team ID (top right of the developer portal)
 *   APNS_PRIVATE_KEY  contents of the .p8 file (BEGIN/END lines included; "\n" escapes are fine)
 *   APNS_BUNDLE_ID    optional, defaults to social.conxion.app
 *
 * A device token belongs to either the production or the sandbox (development build) service. We try
 * the one remembered for the device, production first, and fall back to the other on BadDeviceToken.
 */

export type ApnsEnvironment = "production" | "sandbox";

export type ApnsAlert = {
  title: string;
  body: string;
  /** Path inside the app to open when the notification is tapped, e.g. /messages?thread=... */
  url?: string | null;
  /** Groups notifications of one chat together on the lock screen. */
  threadId?: string | null;
  /** A newer notification with the same id replaces the older one. */
  collapseId?: string | null;
};

export type ApnsSendResult =
  | { ok: true; environment: ApnsEnvironment }
  | { ok: false; status: number; reason: string; environment: ApnsEnvironment; removeToken: boolean };

const HOSTS: Record<ApnsEnvironment, string> = {
  production: "https://api.push.apple.com",
  sandbox: "https://api.sandbox.push.apple.com",
};

/** Tests only: point the sender at a local HTTP/2 server. */
export function setApnsHostsForTests(hosts: Partial<Record<ApnsEnvironment, string>>) {
  Object.assign(HOSTS, hosts);
}

/** Reasons after which the token will never work again (for this environment). */
const DEAD_TOKEN_REASONS = new Set(["Unregistered", "BadDeviceToken", "DeviceTokenNotForTopic", "ExpiredToken"]);

export function readApnsConfig() {
  const keyId = process.env.APNS_KEY_ID?.trim() ?? "";
  const teamId = process.env.APNS_TEAM_ID?.trim() ?? "";
  const privateKey = (process.env.APNS_PRIVATE_KEY ?? "").replace(/\\n/g, "\n").trim();
  const bundleId = process.env.APNS_BUNDLE_ID?.trim() || "social.conxion.app";
  if (!keyId || !teamId || !privateKey) return null;
  return { keyId, teamId, privateKey, bundleId };
}

export type ApnsConfig = NonNullable<ReturnType<typeof readApnsConfig>>;

function base64Url(input: Buffer | string) {
  return Buffer.from(input).toString("base64").replace(/=+$/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

let cachedKey: { pem: string; key: KeyObject } | null = null;
let cachedJwt: { value: string; issuedAt: number; keyId: string } | null = null;

/** ES256 provider token. Apple wants a new one at most every 60 min and no more than every 20 min. */
export function apnsProviderToken(config: Pick<ApnsConfig, "keyId" | "teamId" | "privateKey">, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (cachedJwt && cachedJwt.keyId === config.keyId && nowSeconds - cachedJwt.issuedAt < 45 * 60) return cachedJwt.value;
  if (!cachedKey || cachedKey.pem !== config.privateKey) {
    cachedKey = { pem: config.privateKey, key: createPrivateKey(config.privateKey) };
  }
  const header = base64Url(JSON.stringify({ alg: "ES256", kid: config.keyId }));
  const claims = base64Url(JSON.stringify({ iss: config.teamId, iat: nowSeconds }));
  const signingInput = `${header}.${claims}`;
  const signature = sign("sha256", Buffer.from(signingInput), { key: cachedKey.key, dsaEncoding: "ieee-p1363" });
  const value = `${signingInput}.${base64Url(signature)}`;
  cachedJwt = { value, issuedAt: nowSeconds, keyId: config.keyId };
  return value;
}

/** Notification body sent to Apple. `url` is read by the app when the notification is tapped. */
export function buildApnsPayload(alert: ApnsAlert) {
  return {
    aps: {
      alert: { title: alert.title, body: alert.body },
      sound: "default",
      ...(alert.threadId ? { "thread-id": alert.threadId } : {}),
    },
    ...(alert.url ? { url: alert.url } : {}),
  };
}

const sessions = new Map<string, ClientHttp2Session>();

function getSession(host: string) {
  const existing = sessions.get(host);
  if (existing && !existing.closed && !existing.destroyed) return existing;
  const session = connect(host);
  session.on("error", () => sessions.delete(host));
  session.on("close", () => sessions.delete(host));
  // Don't keep a serverless function alive just for an idle connection.
  session.unref();
  sessions.set(host, session);
  return session;
}

function postOnce(config: ApnsConfig, environment: ApnsEnvironment, deviceToken: string, alert: ApnsAlert) {
  return new Promise<{ status: number; reason: string }>((resolve) => {
    let settled = false;
    const finish = (status: number, reason: string) => {
      if (settled) return;
      settled = true;
      resolve({ status, reason });
    };
    try {
      const session = getSession(HOSTS[environment]);
      const body = JSON.stringify(buildApnsPayload(alert));
      const req = session.request({
        [constants.HTTP2_HEADER_METHOD]: "POST",
        [constants.HTTP2_HEADER_PATH]: `/3/device/${deviceToken}`,
        authorization: `bearer ${apnsProviderToken(config)}`,
        "apns-topic": config.bundleId,
        "apns-push-type": "alert",
        "apns-priority": "10",
        ...(alert.collapseId ? { "apns-collapse-id": alert.collapseId.slice(0, 64) } : {}),
        "content-type": "application/json",
      });
      let status = 0;
      let data = "";
      req.setEncoding("utf8");
      req.on("response", (headers) => {
        status = Number(headers[constants.HTTP2_HEADER_STATUS] ?? 0);
      });
      req.on("data", (chunk: string) => {
        data += chunk;
      });
      req.on("end", () => {
        let reason = "";
        try {
          reason = data ? String((JSON.parse(data) as { reason?: unknown }).reason ?? "") : "";
        } catch {
          reason = data.slice(0, 80);
        }
        finish(status, reason);
      });
      req.on("error", (err) => finish(0, err instanceof Error ? err.message : "request_error"));
      req.setTimeout(8000, () => {
        req.close();
        finish(0, "timeout");
      });
      req.end(body);
    } catch (err) {
      finish(0, err instanceof Error ? err.message : "send_error");
    }
  });
}

export async function sendApnsAlert(
  config: ApnsConfig,
  deviceToken: string,
  alert: ApnsAlert,
  preferred: ApnsEnvironment = "production"
): Promise<ApnsSendResult> {
  const order: ApnsEnvironment[] = preferred === "sandbox" ? ["sandbox", "production"] : ["production", "sandbox"];
  let last: { status: number; reason: string; environment: ApnsEnvironment } = { status: 0, reason: "", environment: order[0] };
  for (const environment of order) {
    const res = await postOnce(config, environment, deviceToken, alert);
    if (res.status === 200) return { ok: true, environment };
    last = { ...res, environment };
    // Only a wrong-environment token is worth trying on the other service.
    if (res.reason !== "BadDeviceToken") break;
  }
  const removeToken = last.status === 410 || DEAD_TOKEN_REASONS.has(last.reason);
  return { ok: false, status: last.status, reason: last.reason, environment: last.environment, removeToken };
}
