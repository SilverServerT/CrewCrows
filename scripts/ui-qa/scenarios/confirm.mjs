/**
 * The questions before deleting a room and leaving a server use the app's own
 * popup, not a system one.
 */
import { assert, seedState } from "../lib.mjs";

const DELETE = '.sidebar button[aria-label="Delete room Old Room"]';

async function state(ctx) {
  return JSON.parse(
    await ctx.evaluate(`JSON.stringify((() => {
      const d = document.querySelector('.confirm-popup[role="alertdialog"]');
      const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
      const r = d?.getBoundingClientRect();
      const focus = document.activeElement;
      const at = r && document.elementFromPoint(r.x + r.width / 2, r.y + 12);
      return {
        open: Boolean(d),
        modal: d?.getAttribute("aria-modal") || "",
        text: (d?.innerText || "").trim(),
        fits: Boolean(r) && r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        onTop: Boolean(d && at && d.contains(at)),
        oneRow: new Set([...(d?.querySelectorAll("button") || [])].map((b) => Math.round(b.getBoundingClientRect().y))).size === 1,
        focusInside: Boolean(d && d.contains(focus)),
        focus: focus?.getAttribute("aria-label") || (focus?.innerText || "").trim(),
        settingsOpen: Boolean(document.querySelector(".server-settings-popup")),
        crews: crews.length,
        rooms: (crews.find((c) => c.id === "qa-crew")?.customChannels || []).map((c) => c.name),
      };
    })())`),
  );
}

async function gone(ctx) {
  return ctx.waitFor(`!document.querySelector(".confirm-popup")`, 2000);
}

/** A system popup would block the page, so record and refuse it. */
async function watchSystemPopups(ctx) {
  await ctx.evaluate(
    `(() => { window.__qaConfirms = 0; window.confirm = () => { window.__qaConfirms += 1; return false; }; })()`,
  );
}

function confirmScenario(width, height) {
  return {
    id: `confirm-popup-${width}x${height}`,
    title: `Delete room and Leave server ask in a matching popup at ${width}x${height}`,
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), { width, height });
      const checks = [];
      await watchSystemPopups(ctx);
      await ctx.clickByText(".section-add-btn", "+ Room");
      await ctx.waitForSelector('input[aria-label="Room name"]', 3000);
      await ctx.fill('input[aria-label="Room name"]', "Old Room");
      await ctx.click('form.room-create button[type="submit"]');
      await ctx.waitForSelector(DELETE, 3000);

      await ctx.click(DELETE);
      await ctx.waitForSelector(".confirm-popup", 2000);
      const asked = await state(ctx);
      const system = await ctx.evaluate("window.__qaConfirms");
      checks.push(
        assert(asked.open && asked.modal === "true" && system === 0, "Delete room asks in the app's own popup", { asked, system }),
        assert(asked.text.includes("Old Room") && asked.text.includes("chat history"), "it names the room and what is lost", asked),
        assert(asked.fits && asked.onTop, "it fits the window and lies on top", asked),
        assert(asked.oneRow, "both buttons sit next to each other", asked),
        assert(asked.focusInside && asked.focus === "Cancel", "focus starts on Cancel", asked),
      );
      if (!asked.open) return { checks };
      await ctx.artifact(`confirm-delete-room-${width}x${height}`);

      const trail = [];
      for (let i = 0; i < 5; i++) {
        await ctx.press("Tab");
        trail.push(await state(ctx));
      }
      checks.push(
        assert(trail.every((s) => s.focusInside), "Tab stays inside", trail.map((s) => s.focus)),
      );

      await ctx.press("Escape");
      const escaped = (await gone(ctx)) && (await state(ctx));
      checks.push(
        assert(escaped && escaped.rooms.includes("Old Room") && escaped.focus === "Delete room Old Room", "Escape keeps the room and returns focus", escaped),
      );
      await ctx.click(DELETE);
      await ctx.clickByText(".confirm-popup button", "Cancel", { exact: true });
      const cancelled = (await gone(ctx)) && (await state(ctx));
      checks.push(assert(cancelled && cancelled.rooms.includes("Old Room"), "Cancel keeps the room", cancelled));

      await ctx.click(DELETE);
      await ctx.clickByText(".confirm-popup button", "Delete room", { exact: true });
      const deleted = (await gone(ctx)) && (await state(ctx));
      checks.push(
        assert(deleted && !deleted.rooms.includes("Old Room") && deleted.focus === "+ Room", "Delete room removes it and moves focus to + Room", deleted),
      );

      // Asked from inside another popup: only the question closes.
      await ctx.clickByText(".sidebar button", "Server settings", { exact: true });
      await ctx.waitForSelector(".server-settings-popup", 2500);
      await ctx.clickByText(".server-settings-popup button", "Leave server", { exact: true });
      await ctx.waitForSelector(".confirm-popup", 2000);
      const leaving = await state(ctx);
      await ctx.artifact(`confirm-leave-server-${width}x${height}`);
      await ctx.press("Tab");
      const tabbed = await state(ctx);
      checks.push(
        assert(leaving.open && leaving.onTop && leaving.fits && leaving.text.includes("invite"), "Leave server asks in the same popup, on top", leaving),
        assert(tabbed.focusInside, "Tab stays in the question, not in the window behind it", tabbed),
      );
      await ctx.press("Escape");
      const stayed = (await gone(ctx)) && (await state(ctx));
      checks.push(
        assert(stayed && stayed.settingsOpen && stayed.crews === leaving.crews && stayed.focus === "Leave server", "Escape closes only the question and leaves nothing", stayed),
      );
      await ctx.clickByText(".server-settings-popup button", "Leave server", { exact: true });
      await ctx.clickByText(".confirm-popup button", "Leave server", { exact: true });
      const left = await ctx.waitFor(
        `JSON.parse(localStorage.getItem("crew.crews.v1") || "[]").length === ${leaving.crews - 1}`,
        3000,
      );
      const systemAfter = await ctx.evaluate("window.__qaConfirms || 0");
      checks.push(assert(left && systemAfter === 0, "Leave server forgets the server", { left, systemAfter }));
      return { checks };
    },
  };
}

export default [confirmScenario(1440, 900), confirmScenario(900, 600)];
