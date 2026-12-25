/** Trial: the phone button shows a QR code to join from a phone (see `src/lib/phoneLink.ts`). */
import { assert, seedState } from "../lib.mjs";

const BUTTON = '.controls-card__btn[aria-label="Join from phone"]';
const DIALOG = '.phone-join[role="dialog"]';

async function state(ctx) {
  return JSON.parse(
    await ctx.evaluate(`JSON.stringify((() => {
      const d = document.querySelector('${DIALOG}');
      const r = d?.getBoundingClientRect();
      const inside = (el) => {
        const b = el?.getBoundingClientRect();
        return Boolean(b && b.width > 0 && b.x >= r.x && b.y >= r.y && b.right <= r.right && b.bottom <= r.bottom);
      };
      const svg = d?.querySelector(".phone-join__qr");
      const q = svg?.getBoundingClientRect();
      const body = d?.querySelector(".confirm-body");
      return {
        open: Boolean(d),
        modal: d?.getAttribute("aria-modal") || "",
        title: d?.querySelector("h2")?.textContent || "",
        text: d?.querySelector("p")?.textContent || "",
        fits: Boolean(r) && r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        allInside: Boolean(d) && [svg, d.querySelector("p"), d.querySelector("button")].every((el) => inside(el)),
        scrolls: body ? body.scrollHeight - body.clientHeight : null,
        qr: q ? [Math.round(q.width), Math.round(q.height)] : null,
        dotPx: q ? q.width / svg.viewBox.baseVal.width : 0,
        colors: svg ? [getComputedStyle(svg.querySelector("rect")).fill, getComputedStyle(svg.querySelector("path")).fill] : null,
        focusInside: Boolean(d && d.contains(document.activeElement)),
        focus: document.activeElement?.getAttribute("aria-label") || (document.activeElement?.innerText || "").trim(),
      };
    })())`),
  );
}

const gone = (ctx) => ctx.waitFor(`!document.querySelector('${DIALOG}')`, 2000);

function phoneJoin(width, height, themeMode) {
  return {
    id: `phone-join-${width}x${height}-${themeMode}`,
    title: `Join from phone shows a QR code at ${width}x${height} (${themeMode})`,
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general", themeMode }), { width, height });
      await ctx.waitForSelector(BUTTON, 3000);
      const readRow = () => ctx.evaluate(`(() => {
        const card = document.querySelector(".controls-card__actions");
        return { over: card.scrollWidth - card.clientWidth, buttons: [...card.children].map((b) => [b.innerText.trim(), b.scrollWidth - b.clientWidth]) };
      })()`);
      const rowFits = (row) => row.over <= 0 && row.buttons.every(([, over]) => over <= 0);
      const row = await readRow();
      await ctx.clickByText(".controls-card__btn", "Invite", { exact: true });
      const copied = (await ctx.waitFor(`document.querySelector(".controls-card__btn").innerText.trim() === "Copied!"`, 2000)) && (await readRow());
      await ctx.click(BUTTON);
      await ctx.waitForSelector(DIALOG, 2000);
      const open = await state(ctx);
      await ctx.artifact(`phone-join-dialog-${width}x${height}-${themeMode}`);
      const checks = [
        assert(rowFits(row), "the four buttons fit their row", row),
        assert(copied && rowFits(copied), "they still fit while Invite says Copied!", copied),
        assert(open.modal === "true" && open.title === "Join General from your phone", "the dialog names the channel", open),
        assert(open.text.includes("password") && open.text.includes("(phone)") && open.text.includes("mic, camera and sound off"), "it warns about the password and says who joins, with everything off", open),
        assert(open.fits && open.allInside && open.scrolls <= 0, "everything fits without scrolling", open),
        assert(open.qr && open.qr[0] === open.qr[1] && open.dotPx >= 2.5, "the code is square and large enough to scan", open),
        assert(open.colors?.join() === "rgb(255, 255, 255),rgb(0, 0, 0)", "the code is black on white in every theme", open),
        assert(open.focusInside && open.focus === "Done", "focus starts on Done", open),
      ];

      await ctx.press("Tab");
      const tabbed = await state(ctx);
      checks.push(assert(tabbed.focusInside, "Tab stays inside", tabbed));

      await ctx.press("Escape");
      const escaped = (await gone(ctx)) && (await state(ctx));
      checks.push(assert(escaped && escaped.focus === "Join from phone", "Escape closes it and returns focus", escaped));

      await ctx.click(BUTTON);
      await ctx.waitForSelector(DIALOG, 2000);
      await ctx.evaluate(`document.elementFromPoint(4, 4).click()`);
      checks.push(assert(await gone(ctx), "a click beside it closes it"));

      await ctx.click(BUTTON);
      await ctx.waitForSelector(DIALOG, 2000);
      await ctx.clickByText(`${DIALOG} button`, "Done", { exact: true });
      checks.push(assert(await gone(ctx), "Done closes it"));
      return { checks };
    },
  };
}

export default [
  phoneJoin(1440, 900, "dark"),
  phoneJoin(1440, 900, "light"),
  phoneJoin(1020, 520, "dark"),
  {
    id: "phone-join-too-long",
    title: "Join from phone explains a link that no QR code can hold",
    async run(ctx) {
      const base = seedState({ layout: "stack", lastChannel: "general" });
      const crews = JSON.parse(base["crew.crews.v1"]).map((c) => ({ ...c, password: "p".repeat(2500) }));
      await ctx.seed({ ...base, "crew.crews.v1": JSON.stringify(crews) }, { width: 1440, height: 900 });
      await ctx.click(BUTTON);
      await ctx.waitForSelector(DIALOG, 2000);
      const open = await state(ctx);
      await ctx.press("Escape");
      return {
        checks: [
          assert(!open.qr && open.text.includes("too long") && open.fits, "a plain message replaces the code", open),
          assert(await gone(ctx), "Escape closes it"),
        ],
      };
    },
  },
];
