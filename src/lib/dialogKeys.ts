const FOCUSABLE =
  "a[href]:not([tabindex='-1']), button:not(:disabled):not([tabindex='-1']), input:not(:disabled):not([tabindex='-1']), select:not(:disabled):not([tabindex='-1']), textarea:not(:disabled):not([tabindex='-1']), [tabindex]:not([tabindex='-1'])";

/** Keyboard handling for a modal popup: Escape closes, Tab stays inside. */
export function handleDialogKey(
  e: KeyboardEvent,
  popup: HTMLElement | null,
  onClose: () => void,
): void {
  if (e.key === "Escape") {
    // Holding Escape closes one popup, not also the one behind it.
    if (!e.repeat) onClose();
    return;
  }
  if (e.key !== "Tab" || !popup) return;
  const focusable = Array.from(popup.querySelectorAll<HTMLElement>(FOCUSABLE));
  if (focusable.length === 0) {
    e.preventDefault();
    return;
  }
  const first = focusable[0]!;
  const last = focusable[focusable.length - 1]!;
  const active = document.activeElement;
  if (e.shiftKey) {
    if (active === popup || active === first || !popup.contains(active)) {
      e.preventDefault();
      last.focus();
    }
  } else if (active === last || !popup.contains(active)) {
    e.preventDefault();
    first.focus();
  }
}
