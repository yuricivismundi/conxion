import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { apnsProviderToken, buildApnsPayload } from "@/lib/push/apns";
import { messageAlert, messagePreview, notificationAlert, safeAppPath, threadPath, threadToken } from "@/lib/push/compose";

describe("push: what the notification says", () => {
  it("cleans chat markers and cuts long messages", () => {
    expect(messagePreview("[[reply:abc_123]]\nSee you at 8!")).toBe("See you at 8!");
    expect(messagePreview("[[post_tag:update]]\nDoors   open\n at 21:00")).toBe("Doors open at 21:00");
    const long = messagePreview("a".repeat(300));
    expect(long.length).toBe(140);
    expect(long.endsWith("…")).toBe(true);
  });

  it("links to the same chat the inbox opens", () => {
    expect(threadToken({ id: "t1", thread_type: "connection", connection_id: "c1" })).toBe("conn:c1");
    expect(threadToken({ id: "t2", thread_type: "trip", trip_id: "p1" })).toBe("trip:p1");
    expect(threadToken({ id: "t3", thread_type: "direct" })).toBe("direct:t3");
    expect(threadToken({ id: "t4", thread_type: "event" })).toBeNull();
    expect(threadPath({ id: "t3", thread_type: "direct" })).toBe("/messages?thread=direct%3At3");
  });

  it("message push: sender name + text, grouped by chat", () => {
    const alert = messageAlert({ senderName: "Test Joshi1", body: "Hi!", thread: { id: "t3", thread_type: "direct" } });
    expect(alert).toMatchObject({ title: "Test Joshi1", body: "Hi!", url: "/messages?thread=direct%3At3", threadId: "t3" });
    expect(messageAlert({ senderName: "", body: "", thread: { id: "t3", thread_type: "direct" } }).title).toBe("New message");
  });

  it("notification push: only paths inside the app", () => {
    expect(safeAppPath("https://evil.example/x")).toBe("/notifications");
    expect(safeAppPath("//evil.example")).toBe("/notifications");
    expect(safeAppPath("/events/1/inbox")).toBe("/events/1/inbox");
    const alert = notificationAlert({ id: "n1", title: "New class request", body: "Test Joshi1 asked for a class", linkUrl: "/messages?thread=direct%3At9" });
    expect(alert.threadId).toBe("direct:t9");
    expect(alert.collapseId).toBe("n:n1");
  });
});

describe("push: APNs request", () => {
  it("signs an ES256 provider token Apple can verify", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const token = apnsProviderToken({ keyId: "ABC123DEFG", teamId: "TEAM123456", privateKey: pem }, 1_800_000_000);
    const [h, c, s] = token.split(".");
    const header = JSON.parse(Buffer.from(h, "base64url").toString());
    const claims = JSON.parse(Buffer.from(c, "base64url").toString());
    expect(header).toEqual({ alg: "ES256", kid: "ABC123DEFG" });
    expect(claims).toEqual({ iss: "TEAM123456", iat: 1_800_000_000 });
    const ok = verify("sha256", Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
    expect(ok).toBe(true);
    // Reused within 45 minutes
    expect(apnsProviderToken({ keyId: "ABC123DEFG", teamId: "TEAM123456", privateKey: pem }, 1_800_000_000 + 60)).toBe(token);
  });

  it("payload carries the alert and the path to open", () => {
    expect(buildApnsPayload({ title: "A", body: "B", url: "/messages", threadId: "t1" })).toEqual({
      aps: { alert: { title: "A", body: "B" }, sound: "default", "thread-id": "t1" },
      url: "/messages",
    });
  });
});
