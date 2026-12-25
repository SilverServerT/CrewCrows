"use strict";
/**
 * Trial. Asks the owner BEFORE the capture permission is given, and notices
 * when the page then records without the display media request that belongs
 * to it. `pick` shows the chooser and gives the source or null.
 */
function createCaptureGate({ pick, onMisuse, followMs = 3000 }) {
  let armed = null;
  let granted = null;

  const arm = (purpose) => {
    armed = purpose;
  };

  /** For setPermissionRequestHandler, which may answer later. */
  async function mayCapture(purpose) {
    if (armed !== purpose || granted) return false;
    armed = null;
    const source = await pick();
    if (!source) return false;
    const timer = setTimeout(() => {
      granted = null;
      onMisuse(purpose);
    }, followMs);
    granted = { purpose, source, timer };
    return true;
  }

  /** For setDisplayMediaRequestHandler: only the source already chosen. */
  function takeSource(purpose) {
    if (!granted || granted.purpose !== purpose) return null;
    const { source, timer } = granted;
    clearTimeout(timer);
    granted = null;
    return source;
  }

  return { arm, mayCapture, takeSource };
}

module.exports = { createCaptureGate };
