/** The sidebar keeps its pictures, room names and boxes on shared lines. */
import { assert, seedState } from "../lib.mjs";

export default [
  {
    id: "sidebar-lines",
    title: "Room names, rows, boxes and pictures in the sidebar line up",
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), {
        width: 1440,
        height: 900,
      });
      await ctx.waitForSelector(".sidebar .channel", 3000);
      const m = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const box = (el) => el.getBoundingClientRect();
          const all = (sel) => [...document.querySelectorAll(".sidebar " + sel)].map(box);
          const textLeft = (el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getBoundingClientRect().x;
          };
          const names = [...document.querySelectorAll(".sidebar .channel__name")];
          const rows = all(".channel");
          const agents = all(".sidebar__agents-room")[0];
          return {
            names: names.map(textLeft),
            glyphsFit: [...document.querySelectorAll(".sidebar .channel__glyph")].every((g) => g.scrollWidth <= g.clientWidth + 2),
            pitch: rows.slice(1).map((r, i) => r.y - rows[i].y),
            boxes: [rows[0], agents].map((r) => [r.x, r.right]),
            agentsText: textLeft(document.querySelector(".sidebar__agents-room span:last-child")),
            pictures: [".sidebar__you .crow-avatar", ".crew-tile", ".channel__glyph", ".member--self .crow-avatar", ".controls-card__head .crow-avatar"].map((s) => all(s)[0]?.x ?? null),
          };
        })())`),
      );
      const same = (list, slack) =>
        list.every((v) => v !== null) && Math.max(...list) - Math.min(...list) <= slack;
      return {
        checks: [
          assert(same([...m.names, m.agentsText], 0.6), "all names start on one line", m),
          assert(m.glyphsFit, "every room icon fits its column", m),
          assert(same(m.pitch, 0.6), "room rows are evenly spaced", m),
          assert(
            same(m.boxes.map((b) => b[0]), 0.6) && same(m.boxes.map((b) => b[1]), 0.6),
            "Agents & models is as wide as the room rows",
            m,
          ),
          assert(same(m.pictures, 1.1), "pictures and icons start on one line", m),
        ],
      };
    },
  },
];
