import { describe, expect, it } from "vitest";
import { getT, isSupportedLocale, resolveLocale, SUPPORTED_LOCALES } from "@/lib/i18n/landing";

describe("landing page languages", () => {
  // Portuguese was accepted but had no dictionary attached, so the page crashed for those visitors.
  it("has every text in every language it accepts", () => {
    const keys = Object.keys(getT("en")).sort();
    for (const locale of SUPPORTED_LOCALES) {
      expect(isSupportedLocale(locale)).toBe(true);
      expect(Object.keys(getT(locale)).sort(), locale).toEqual(keys);
    }
  });

  it("follows the browser language, and falls back to English", () => {
    expect(resolveLocale(undefined, "pt-BR,pt;q=0.9,en;q=0.8")).toBe("pt");
    expect(resolveLocale(undefined, "de-AT,de;q=0.9")).toBe("de");
    expect(resolveLocale(undefined, "et-EE,et;q=0.9")).toBe("en");
    expect(resolveLocale(undefined, null)).toBe("en");
    expect(isSupportedLocale("toString")).toBe(false);
  });
});
