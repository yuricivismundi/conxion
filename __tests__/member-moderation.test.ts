import { describe, expect, it, vi } from "vitest";

const cancelSubscription = vi.fn(async (id: string) => ({ id }));
vi.mock("@/lib/billing/stripe", () => ({
  getStripeClient: () => ({ subscriptions: { cancel: cancelSubscription } }),
}));

import { deleteMemberAccount, suspendMember, unsuspendMember } from "@/lib/moderation/members";
import type { SupabaseServiceClient } from "@/lib/supabase/service-role";

type Call = string;

function fakeService(options: { admins?: string[]; rpcError?: string; metadata?: Record<string, unknown>; bannedUntil?: string } = {}) {
  const calls: Call[] = [];
  const files: Record<string, Record<string, Array<{ name: string; id: string | null }>>> = {
    avatars: { U: [{ name: "a.jpg", id: "1" }, { name: "covers", id: null }], "U/covers": [{ name: "c.jpg", id: "2" }] },
    "profile-media": { "profiles/U": [{ name: "photos", id: null }], "profiles/U/photos": [{ name: "p.jpg", id: "3" }] },
  };

  const from = (table: string) => {
    const state: { op: string; payload?: unknown; filters: Array<[string, unknown]> } = { op: "select", filters: [] };
    const api = {
      select: () => api,
      eq: (column: string, value: unknown) => {
        state.filters.push([column, value]);
        return api;
      },
      update: (payload: unknown) => {
        state.op = "update";
        state.payload = payload;
        return api;
      },
      insert: async (payload: { action?: string }) => {
        calls.push(`insert ${table} ${payload.action}`);
        return { data: null, error: null };
      },
      maybeSingle: async () => {
        const userId = state.filters[0]?.[1] as string;
        return { data: table === "admins" && options.admins?.includes(userId) ? { user_id: userId } : null, error: null };
      },
      then: (resolve: (value: unknown) => void) => {
        calls.push(`${state.op} ${table} ${JSON.stringify(state.filters)}`);
        resolve({ data: table === "events" ? [{ id: "e1" }, { id: "e2" }] : null, error: null });
      },
    };
    return api;
  };

  const service = {
    from,
    rpc: async (fn: string) => {
      calls.push(`rpc ${fn}`);
      return options.rpcError ? { data: null, error: { message: options.rpcError } } : { data: { ok: true }, error: null };
    },
    auth: {
      admin: {
        updateUserById: async (_id: string, attrs: { ban_duration?: string }) => {
          calls.push(`ban ${attrs.ban_duration}`);
          return { error: null };
        },
        getUserById: async (id: string) => ({
          data: { user: { id, user_metadata: options.metadata ?? {}, banned_until: options.bannedUntil } },
          error: null,
        }),
        deleteUser: async () => {
          calls.push("deleteUser");
          return { error: null };
        },
      },
    },
    storage: {
      listBuckets: async () => ({ data: [{ name: "avatars" }, { name: "profile-media" }], error: null }),
      from: (bucket: string) => ({
        list: async (prefix: string) => ({ data: files[bucket]?.[prefix] ?? [], error: null }),
        remove: async (paths: string[]) => {
          calls.push(`remove ${bucket} ${paths.join(",")}`);
          return { error: null };
        },
      }),
    },
  };
  return { service: service as unknown as SupabaseServiceClient, calls };
}

describe("member moderation", () => {
  it("never suspends admins or yourself", async () => {
    const { service } = fakeService({ admins: ["U"] });
    expect(await suspendMember(service, { actorId: "A", targetUserId: "U", reason: "x" })).toMatchObject({ ok: false, status: 400 });
    expect(await suspendMember(service, { actorId: "U", targetUserId: "U", reason: "x" })).toMatchObject({ ok: false, status: 400 });
  });

  it("suspends: bans the login, marks the profile, hides hosted events and logs it", async () => {
    const { service, calls } = fakeService();
    const result = await suspendMember(service, { actorId: "A", targetUserId: "U", reason: "spam" });
    expect(result).toEqual({ ok: true, hiddenEvents: 2 });
    expect(calls).toContain("ban 876000h");
    expect(calls.indexOf("ban 876000h")).toBeLessThan(calls.indexOf('update profiles [["user_id","U"]]'));
    expect(calls).toContain('update events [["host_user_id","U"],["hidden_by_admin",false]]');
    expect(calls.at(-1)).toBe("insert moderation_logs member_suspend");
  });

  it("unsuspends: lifts the ban and brings back only the events the suspension hid", async () => {
    const { service, calls } = fakeService();
    expect(await unsuspendMember(service, { actorId: "A", targetUserId: "U", reason: "" })).toEqual({ ok: true, restoredEvents: 2 });
    expect(calls).toContain("ban none");
    expect(calls).toContain('update events [["host_user_id","U"],["hidden_reason","host_suspended"]]');
  });

  it("deletes: cancels Plus, removes data, files in every bucket and the login", async () => {
    cancelSubscription.mockClear();
    const { service, calls } = fakeService({ metadata: { billing_pro_subscription_id: "sub_1", billing_pro_status: "active" } });
    const result = await deleteMemberAccount(service, { actorId: "U", targetUserId: "U", reason: "", source: "self" });
    expect(result).toEqual({ ok: true, removedFiles: 3 });
    expect(cancelSubscription).toHaveBeenCalledWith("sub_1");
    expect(calls).toContain("rpc admin_delete_member_data");
    expect(calls).toContain("remove avatars U/a.jpg,U/covers/c.jpg");
    expect(calls).toContain("remove profile-media profiles/U/photos/p.jpg");
    expect(calls.indexOf("rpc admin_delete_member_data")).toBeLessThan(calls.indexOf("deleteUser"));
    expect(calls.at(-1)).toBe("insert moderation_logs member_self_delete");
  });

  it("keeps a suspended member banned when deleting fails", async () => {
    const { service, calls } = fakeService({ rpcError: "member_delete_blocked: x.y", bannedUntil: "2999-01-01T00:00:00Z" });
    const result = await deleteMemberAccount(service, { actorId: "A", targetUserId: "U", reason: "", source: "admin" });
    expect(result).toMatchObject({ ok: false, status: 500 });
    expect(calls.some((call) => call.startsWith("ban"))).toBe(false);
    expect(calls).not.toContain("deleteUser");
  });

  it("never deletes admin accounts", async () => {
    const { service, calls } = fakeService({ admins: ["U"] });
    expect(await deleteMemberAccount(service, { actorId: "U", targetUserId: "U", reason: "", source: "self" })).toMatchObject({ ok: false, status: 400 });
    expect(calls).not.toContain("rpc admin_delete_member_data");
  });
});
