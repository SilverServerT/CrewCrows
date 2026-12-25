import fs from "node:fs";
import path from "node:path";
import {
  assert,
  captureElement,
  sleep,
  waitFor,
  waitForSelector,
} from "../lib.mjs";
import { pairFresh } from "./pairing.mjs";
import { enablePeerBCamera } from "./camera.mjs";

/** Freeze or wake a whole app, like a phone that loses signal. */
export function signalApp(app, signal) {
  const parents = fs
    .readdirSync("/proc")
    .filter((d) => /^\d+$/.test(d))
    .flatMap((d) => {
      try {
        const stat = fs.readFileSync(`/proc/${d}/stat`, "utf8");
        return [[Number(d), Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1])]];
      } catch {
        return []; // Ended meanwhile.
      }
    });
  const tree = [app.child.pid];
  for (const pid of tree) {
    for (const [child, parent] of parents) if (parent === pid) tree.push(child);
  }
  for (const pid of tree) {
    try {
      process.kill(pid, signal);
    } catch {
      // Ended meanwhile.
    }
  }
}

export const CROW = `Boolean(document.querySelector(".stage .lost-connection"))`;

export const BELLA_ROWS = `[...document.querySelectorAll(".sidebar .member")].filter((m) => m.querySelector(".member__name")?.textContent === "Bella")`;

export const BELLA_RECONNECTING = `${BELLA_ROWS}.length === 1 && ${BELLA_ROWS}[0].textContent.includes("reconnecting")`;

/** Pair up with B's camera on, and prove a healthy call shows no crow. */
export async function healthyCamera(ctx, layoutA) {
  await pairFresh(ctx, { layoutA });
  await enablePeerBCamera(ctx);
  const picture = layoutA === "tiles" ? '.stage__tile[data-tile-video="on"]' : ".stage__stack-slot";
  ctx.check(assert(await waitForSelector(ctx.cdpA, picture, 30000), "Peer A shows Bella's camera"));
  ctx.check(assert(!(await waitFor(ctx.cdpA, CROW, 10000)), "no crow during a healthy call"));
}

export async function dropBella(ctx, name) {
  signalApp(ctx.appB, "SIGSTOP");
  const at = Date.now();
  const shown = await waitFor(ctx.cdpA, CROW, 11000);
  ctx.check(assert(shown, "the crow covers Bella's picture after she drops", { afterMs: Date.now() - at }));
  ctx.check(assert(await waitFor(ctx.cdpA, BELLA_RECONNECTING, 2000), "the member list says reconnecting"));
  await sleep(600);
  const shot = await captureElement(ctx.cdpA, ".stage");
  if (shot) fs.writeFileSync(path.join(ctx.outDir, `${name}.png`), shot.buf);
  return at;
}
