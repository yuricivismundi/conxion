"use client";

import { useEffect, type RefObject } from "react";

// Phones: the on-screen keyboard shrinks the *visual* viewport, not the page. iPhone Safari then scrolls the
// whole page to show the focused field, which pushed chat headers off the screen and left the bottom nav
// floating above the keyboard. These helpers follow the visual viewport instead.

const NON_TEXT_INPUTS = new Set([
  "button",
  "checkbox",
  "color",
  "date",
  "datetime-local",
  "file",
  "hidden",
  "image",
  "month",
  "radio",
  "range",
  "reset",
  "submit",
  "time",
  "week",
]);

function isTextField(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(el.type) && !el.readOnly && !el.disabled;
  return el instanceof HTMLElement && el.isContentEditable;
}

/**
 * Sets `data-keyboard-open` on <html> while an on-screen keyboard is up (text field focused + visible area at
 * least 100px shorter than the page). CSS in globals.css hides the bottom nav and floating buttons then.
 * No touch-screen check: the iPhone simulator reports a fine pointer, and desktops never shrink the visible
 * area when a field is focused.
 * Mount once (KeyboardViewportWatcher in the root layout).
 */
export function useKeyboardOpenAttribute() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;
    const root = document.documentElement;
    let raf = 0;

    const apply = () => {
      raf = 0;
      const shrunk = vv ? root.clientHeight - vv.height > 100 : false;
      const open = isTextField(document.activeElement) && shrunk;
      if (open !== root.hasAttribute("data-keyboard-open")) root.toggleAttribute("data-keyboard-open", open);
    };
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(apply);
    };
    // focusout fires before the next field gets focus: check on the next frame.
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    vv?.addEventListener("resize", schedule);
    apply();
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
      vv?.removeEventListener("resize", schedule);
      root.removeAttribute("data-keyboard-open");
    };
  }, []);
}

/**
 * Phones only (< 768px): keeps a full-screen element exactly on the visible area, so a chat keeps its header at
 * the top and its message box right above the keyboard. Writes styles straight to the element (no re-renders).
 */
export function usePinToVisualViewport(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!el || !vv) return;
    const phone = window.matchMedia("(max-width: 767px)");
    let raf = 0;
    const keys = ["position", "top", "left", "right", "height", "min-height", "max-height"] as const;

    const clear = () => keys.forEach((key) => el.style.removeProperty(key));
    const apply = () => {
      raf = 0;
      if (!phone.matches) {
        clear();
        return;
      }
      el.style.position = "fixed";
      el.style.left = "0";
      el.style.right = "0";
      el.style.top = `${Math.max(0, vv.offsetTop)}px`;
      el.style.height = `${vv.height}px`;
      el.style.minHeight = "0";
      el.style.maxHeight = "none";
    };
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(apply);
    };
    apply();
    vv.addEventListener("resize", schedule);
    vv.addEventListener("scroll", schedule);
    phone.addEventListener("change", schedule);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      vv.removeEventListener("resize", schedule);
      vv.removeEventListener("scroll", schedule);
      phone.removeEventListener("change", schedule);
      clear();
    };
  }, [ref]);
}
