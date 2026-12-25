/** Whether chat can still be written to this computer, for the notice. */
function createSaveStatus() {
  let failing = false;
  let dismissed = false;
  const listeners = new Set<() => void>();
  // Chat is saved inside React state updates, so tell listeners afterwards.
  const changed = () =>
    queueMicrotask(() => listeners.forEach((listener) => listener()));
  return {
    report: (saved: boolean) => {
      if (failing === !saved) return;
      failing = !saved;
      dismissed = false;
      changed();
    },
    dismiss: () => {
      dismissed = true;
      changed();
    },
    showsTrouble: () => failing && !dismissed,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export const chatSaveStatus = createSaveStatus();
