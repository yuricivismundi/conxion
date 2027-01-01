import { afterEach, describe, expect, it, vi } from "vitest";
import { signInHref } from "@/lib/auth/return-path";

afterEach(() => {
  vi.unstubAllGlobals();
});

function at(pathname: string, search = "") {
  vi.stubGlobal("window", { location: { pathname, search } });
}

describe("signInHref", () => {
  it("comes back to the page the visitor opened", () => {
    at("/u/yuri.bucio1");
    expect(signInHref()).toBe("/auth?next=%2Fu%2Fyuri.bucio1");
  });

  it("keeps the query (e.g. a chat link from an email)", () => {
    at("/messages", "?thread=abc");
    expect(signInHref()).toBe("/auth?next=%2Fmessages%3Fthread%3Dabc");
  });

  it("never loops back to sign-in or onboarding", () => {
    at("/auth/code");
    expect(signInHref()).toBe("/auth");
    at("/onboarding/profile");
    expect(signInHref()).toBe("/auth");
  });

  it("is plain /auth on the server", () => {
    expect(signInHref()).toBe("/auth");
  });
});
