import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText, shareOrCopyLink } from "@/lib/share/copy-link";

afterEach(() => {
  vi.unstubAllGlobals();
});

function abortError() {
  const err = new Error("cancelled");
  err.name = "AbortError";
  return err;
}

describe("copyText", () => {
  it("uses the clipboard when it works", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await expect(copyText("https://x.test/a")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("https://x.test/a");
  });

  it("returns false when the clipboard is blocked and there is no page to fall back on", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("NotAllowed")) } });
    await expect(copyText("https://x.test/a")).resolves.toBe(false);
  });
});

describe("shareOrCopyLink", () => {
  it("opens the share sheet when there is one", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share });
    await expect(shareOrCopyLink("https://x.test/e", "Event")).resolves.toBe("shared");
    expect(share).toHaveBeenCalledWith({ title: "Event", url: "https://x.test/e" });
  });

  it("treats closing the share sheet as cancelled, not as an error", async () => {
    vi.stubGlobal("navigator", { share: vi.fn().mockRejectedValue(abortError()) });
    await expect(shareOrCopyLink("https://x.test/e")).resolves.toBe("cancelled");
  });

  it("copies when the share sheet is refused", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share: vi.fn().mockRejectedValue(new Error("NotAllowedError")), clipboard: { writeText } });
    await expect(shareOrCopyLink("https://x.test/e")).resolves.toBe("copied");
  });

  it("asks for a manual copy when nothing works", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("blocked")) } });
    await expect(shareOrCopyLink("https://x.test/e")).resolves.toBe("manual");
  });
});
