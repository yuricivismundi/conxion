"use client";

import { useKeyboardOpenAttribute } from "@/hooks/useVisualViewport";

/** Marks <html data-keyboard-open> while typing on a phone; see hooks/useVisualViewport.ts. */
export default function KeyboardViewportWatcher() {
  useKeyboardOpenAttribute();
  return null;
}
