import {
  assert,
  captureElement,
  clickElement,
  decodePng,
  sleep,
  waitFor,
} from "../lib.mjs";
import { peerDiagnostics } from "./pairing.mjs";

/**
 * Turn on a peer's fake-media camera and verify the control flips. Shared by
 * the peer-tiles, single-camera and multi-camera layout scenarios.
 */
export async function enablePeerCamera(ctx, { cdp, app, label }) {
  const devicesReady = await waitFor(
    cdp,
    `(() => {
      try {
        const raw = localStorage.getItem("crew.videoDevices.v1");
        if (!raw) return false;
        const list = JSON.parse(raw);
        return Array.isArray(list) && list.some((d) => d && d.kind === "videoinput");
      } catch { return false; }
    })()`,
    10000,
  );
  const camButton = await cdp.eval(
    `JSON.stringify((() => {
      const btn = document.querySelector('.controls button[aria-label="Camera on"]');
      return {
        found: Boolean(btn),
        disabled: btn ? Boolean(btn.disabled) : null,
        ariaLabel: btn ? btn.getAttribute("aria-label") : null,
        devicesRaw: localStorage.getItem("crew.videoDevices.v1"),
      };
    })())`,
  );
  const camInfo = JSON.parse(camButton);
  if (!devicesReady || !camInfo.found || camInfo.disabled) {
    throw new Error(
      `Peer ${label} camera control/device not ready: ${JSON.stringify({
        devicesReady,
        camInfo,
        peer: await peerDiagnostics(cdp, app, label),
      })}`,
    );
  }

  await clickElement(cdp, '.controls button[aria-label="Camera on"]');
  const camEnabled = await waitFor(
    cdp,
    `Boolean(document.querySelector('.controls button[aria-label="Camera off"]'))`,
    12000,
  );
  const camState = JSON.parse(
    await cdp.eval(
      `JSON.stringify((() => {
        const cam = document.querySelector('.controls button[aria-label="Camera off"]') ||
          document.querySelector('.controls button[aria-label="Camera on"]');
        return {
          camFound: Boolean(cam),
          camAriaLabel: cam ? cam.getAttribute("aria-label") : null,
          pressed: cam ? cam.getAttribute("aria-pressed") : null,
          notice: (document.querySelector(".media-notice")?.textContent || "").trim(),
        };
      })())`,
    ),
  );
  ctx.check(
    assert(camEnabled, `Peer ${label} enabled camera with fake media device`, {
      camEnabled,
      camState,
      devicesReady,
    }),
  );
  if (!camEnabled) {
    throw new Error(
      `Peer ${label} camera did not enable: ${JSON.stringify({
        camState,
        peer: await peerDiagnostics(cdp, app, label),
      })}`,
    );
  }
  return { devicesReady, camState };
}

export async function enablePeerBCamera(ctx) {
  return enablePeerCamera(ctx, {
    cdp: ctx.cdpB,
    app: ctx.appB,
    label: "B",
  });
}

/**
 * Compare two element screenshots and locate changed pixels. Used to prove a
 * cross-origin VDO iframe camera covers the stage (parent JS cannot inspect
 * the iframe internals).
 */
export function diffPixelBounds(aBuf, bBuf, tolerance = 30) {
  const a = decodePng(aBuf);
  const b = decodePng(bBuf);
  if (a.width !== b.width || a.height !== b.height) {
    return {
      sameSize: false,
      detail: `${a.width}x${a.height} vs ${b.width}x${b.height}`,
    };
  }
  const { width, height } = a;
  let changed = 0;
  // Allow a few pixels of scaling and shadow at the edge of each crow row
  // when the artwork moves from the parent overlay into the iframe.
  const rowChanges = [0, 0, 0, 0];
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ia = (y * width + x) * a.channels;
      const ib = (y * width + x) * b.channels;
      const d = Math.max(
        Math.abs(a.data[ia] - b.data[ib]),
        Math.abs(a.data[ia + 1] - b.data[ib + 1]),
        Math.abs(a.data[ia + 2] - b.data[ib + 2]),
      );
      if (d > tolerance) {
        changed++;
        rowChanges[Math.floor((y * 4) / height)]++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const total = width * height;
  const bboxW = maxX >= 0 ? maxX - minX + 1 : 0;
  const bboxH = maxY >= 0 ? maxY - minY + 1 : 0;
  return {
    sameSize: true,
    width,
    height,
    changedPixels: changed,
    changedPct: (changed / total) * 100,
    rowChangePct: rowChanges.map((count) => (count * 400) / total),
    bbox: maxX >= 0 ? { x: minX, y: minY, width: bboxW, height: bboxH } : null,
    bboxWidthPct: (bboxW / width) * 100,
    bboxHeightPct: (bboxH / height) * 100,
  };
}

/**
 * Fake-media camera frames are bright saturated green; locate them in a
 * stage screenshot so the assertion measures the camera itself, not just
 * any pixel change (e.g. a backdrop swap or placeholder tile).
 */
export function cameraGreenCoverage(buf) {
  const img = decodePng(buf);
  const { width, height } = img;
  let count = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * img.channels;
      const r = img.data[i];
      const g = img.data[i + 1];
      const b = img.data[i + 2];
      if (g >= 120 && g >= r * 1.8 && g >= b * 1.8) {
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const bboxW = maxX >= 0 ? maxX - minX + 1 : 0;
  const bboxH = maxY >= 0 ? maxY - minY + 1 : 0;
  return {
    width,
    height,
    greenPixels: count,
    greenPct: (count / (width * height)) * 100,
    bboxWidthPct: (bboxW / width) * 100,
    bboxHeightPct: (bboxH / height) * 100,
  };
}

/**
 * Analyze a stage screenshot for N stacked camera rows: every expected row
 * band must be dominated by fake-camera green, and each internal row boundary
 * must show a low-green gap (the dark grid gap between holders/tiles). This
 * distinguishes real N-row splitting from a single camera stretched full-height.
 */
function cameraGreenRowAnalysis(buf, expectedRows, totalRows = expectedRows) {
  const img = decodePng(buf);
  const { width, height, channels, data } = img;
  const rowFrac = new Float64Array(height);
  let greenCount = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    let rowGreen = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // Fake camera is saturated green across a brightness gradient; the
      // backdrop/crow art and dark gaps are desaturated and fail this.
      if (g >= 45 && g >= r * 2 && g >= b * 2) {
        rowGreen++;
        greenCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    rowFrac[y] = rowGreen / width;
  }
  const bands = [];
  for (let i = 0; i < expectedRows; i++) {
    // Sample the central 60% of each row band so the inter-row gaps do not
    // dilute the coverage measurement.
    const top = Math.max(0, Math.floor(((i + 0.2) * height) / totalRows));
    const bottom = Math.min(
      height,
      Math.floor(((i + 0.8) * height) / totalRows),
    );
    let sum = 0;
    let samples = 0;
    let minRow = 1;
    for (let y = top; y < bottom; y++) {
      sum += rowFrac[y];
      samples++;
      if (rowFrac[y] < minRow) minRow = rowFrac[y];
    }
    bands.push({
      index: i,
      top,
      bottom,
      meanGreenPct: samples > 0 ? (sum / samples) * 100 : 0,
      minRowGreenPct: minRow * 100,
    });
  }
  const boundaries = [];
  for (let k = 1; k < expectedRows; k++) {
    const expectedY = (k / totalRows) * height;
    const radius = Math.max(4, Math.round(height * 0.045));
    const from = Math.max(0, Math.floor(expectedY - radius));
    const to = Math.min(height - 1, Math.ceil(expectedY + radius));
    let minYBoundary = -1;
    let minGreen = 1;
    let lowRows = 0;
    for (let y = from; y <= to; y++) {
      if (rowFrac[y] < minGreen) {
        minGreen = rowFrac[y];
        minYBoundary = y;
      }
      if (rowFrac[y] < 0.25) lowRows++;
    }
    boundaries.push({
      boundary: k,
      expectedY: Math.round(expectedY),
      minGreenRowY: minYBoundary,
      minGreenPct: minGreen * 100,
      lowRows,
    });
  }
  const bboxW = maxX >= 0 ? maxX - minX + 1 : 0;
  const bboxH = maxY >= 0 ? maxY - minY + 1 : 0;
  const greenPct = (greenCount / (width * height)) * 100;
  const bboxWidthPct = (bboxW / width) * 100;
  const bboxHeightPct = (bboxH / height) * 100;
  const cameraFraction = expectedRows / totalRows;
  const ok =
    greenPct >= 45 * cameraFraction &&
    bboxWidthPct >= 80 &&
    bboxHeightPct >= 75 * cameraFraction &&
    bboxHeightPct <= 100 * cameraFraction + 3 &&
    bands.every((b) => b.meanGreenPct >= 50) &&
    boundaries.every((b) => b.minGreenPct <= 15 && b.lowRows >= 3);
  return {
    width,
    height,
    expectedRows,
    ok,
    greenPct,
    bboxWidthPct,
    bboxHeightPct,
    bands,
    boundaries,
  };
}

/**
 * Poll the peer's .stage screenshot until it shows N stable green camera rows.
 * Used for stack layouts where the VDO grid is a cross-origin iframe.
 */
export async function waitForGreenStageRows(cdp, expectedRows, timeoutMs = 30000, totalRows = expectedRows) {
  const started = Date.now();
  let shot = null;
  let analysis = null;
  let okSince = 0;
  while (Date.now() < started + timeoutMs) {
    const next = await captureElement(cdp, ".stage");
    if (next) {
      const nextAnalysis = cameraGreenRowAnalysis(next.buf, expectedRows, totalRows);
      shot = next;
      analysis = nextAnalysis;
      if (nextAnalysis.ok) {
        if (!okSince) okSince = Date.now();
        if (Date.now() - okSince >= 1200) break;
      } else {
        okSince = 0;
      }
    }
    await sleep(450);
  }
  return { shot, analysis, elapsedMs: Date.now() - started };
}
