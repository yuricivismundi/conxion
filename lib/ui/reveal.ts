/**
 * Scrolls a message into view when it appears: `<div ref={revealOnMount} key={error}>`. Long forms show
 * their error at the top, so on a phone, after tapping the button at the bottom, nothing seemed to happen.
 * Module-level (stable) on purpose: React calls it only when the element mounts, not on every render;
 * `key` remounts it when the message changes.
 */
export function revealOnMount(node: HTMLElement | null) {
  node?.scrollIntoView({ block: "center", behavior: "smooth" });
}
