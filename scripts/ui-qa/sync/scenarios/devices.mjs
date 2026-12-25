import { assert, clickElement, sleep, waitFor } from "../../lib.mjs";
import { enablePeerCamera } from "../camera.mjs";
import { pairFresh } from "../pairing.mjs";

/** Let the call page itself ask for a device, as if someone took it over. */
const askFromCallPage = (want) => `new Promise((done) => {
  const frame = document.querySelector("iframe.stage__frame");
  const timer = setTimeout(() => done("no answer"), 8000);
  const onMessage = (event) => {
    if (event.source !== frame.contentWindow || !event.data?.qaDevice) return;
    window.removeEventListener("message", onMessage);
    clearTimeout(timer);
    done(event.data.qaDevice);
  };
  window.addEventListener("message", onMessage);
  frame.contentWindow.postMessage({ function: "eval", value: ${JSON.stringify(
    `navigator.mediaDevices.getUserMedia(${JSON.stringify(want)}).then(
      (s) => { s.getTracks().forEach((t) => t.stop()); return "opened"; },
      (e) => e.name,
    ).then((qaDevice) => parent.postMessage({ qaDevice }, "*"))`,
  )} }, "https://vdo.ninja");
})`;

export default [
  {
    id: "sync-devices-off",
    title: "The call page can't open a camera or mic that is off in Crew",
    async run(ctx) {
      await pairFresh(ctx, { layoutA: "stack" });
      const ask = (want) => ctx.cdpA.eval(askFromCallPage(want));
      const expectAnswer = async (want, answer, name) => {
        const got = await ask(want);
        ctx.check(assert(got === answer, name, got));
      };
      await sleep(1500);
      await expectAnswer({ video: true }, "NotAllowedError", "Camera off: the call page can't open it");
      await expectAnswer({ audio: true }, "NotAllowedError", "Mic off: the call page can't open it");
      // The mic test in Settings runs in Crew's own page.
      const own = (want) => ctx.cdpA.eval(`navigator.mediaDevices.getUserMedia(${JSON.stringify(want)}).then(
        (s) => { s.getTracks().forEach((t) => t.stop()); return "opened"; }, (e) => e.name)`);
      const mic = await own({ audio: true });
      ctx.check(assert(mic === "opened", "Crew's own page can open the mic for its test", mic));
      const camera = await own({ video: true });
      ctx.check(assert(camera === "NotAllowedError", "Crew's own page can't open the camera", camera));

      await enablePeerCamera(ctx, { cdp: ctx.cdpA, app: ctx.appA, label: "A" });
      await sleep(6000);
      await expectAnswer({ video: true }, "opened", "Camera on: the call page can open it");
      await expectAnswer({ audio: true }, "NotAllowedError", "Mic still off: only the camera opens");

      await clickElement(ctx.cdpA, '.controls button[aria-label="Camera off"]');
      await waitFor(ctx.cdpA, `Boolean(document.querySelector('.controls button[aria-label="Camera on"]'))`, 5000);
      await sleep(6000);
      await expectAnswer({ video: true }, "NotAllowedError", "Camera off again: it is closed again");
    },
  },
];
