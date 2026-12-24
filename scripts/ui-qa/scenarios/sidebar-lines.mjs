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
  {
    id: "sidebar-header-scenes",
    title: "The picture behind the crew name follows the clock",
    async run(ctx) {
      const checks = [];
      const times = [
        ["dawn", "2026-12-07T06:00:00", "dark"],
        ["sunrise", "2026-12-07T08:00:00", "dark"],
        ["day", "2026-12-07T12:00:00", "light"],
        ["evening", "2026-12-07T19:00:00", "dark"],
        ["night", "2026-12-07T23:30:00", "light"],
        ["christmas", "2026-12-25T20:00:00", "dark"],
      ];
      for (const [scene, time, theme] of times) {
        const { identifier } = await ctx.cdp.send("Page.addScriptToEvaluateOnNewDocument", {
          source: `(() => {
            const Real = Date;
            const shift = new Real(${JSON.stringify(time)}).getTime() - Real.now();
            window.Date = class extends Real {
              constructor(...args) { super(...(args.length ? args : [Real.now() + shift])); }
              static now() { return Real.now() + shift; }
            };
          })()`,
        });
        try {
          await ctx.seed(
            { ...seedState({ layout: "stack", lastChannel: "general" }), "crew.themeMode.v1": theme },
            { width: 1440, height: 900 },
          );
          await ctx.waitFor(`document.querySelector(".sidebar__scene")?.naturalWidth > 0`, 4000);
          const m = await ctx.evaluate(`(() => {
            const header = document.querySelector(".sidebar__header");
            const box = header.getBoundingClientRect();
            const side = document.querySelector(".sidebar").getBoundingClientRect();
            const image = header.querySelector(".sidebar__scene");
            return {
              scene: header.dataset.scene,
              src: image.src.split("/").pop(),
              loaded: image.naturalWidth,
              fills: Math.abs(box.left - side.left) <= 1 && box.top === side.top && side.right - box.right <= 2,
              overflow: header.scrollWidth - header.clientWidth,
              height: Math.round(box.height),
            };
          })()`);
          checks.push(
            assert(
              m.scene === scene && m.src.startsWith(scene) && m.loaded === 840 && m.fills && m.overflow <= 0 && m.height <= 133,
              `${time.slice(11, 16)} shows ${scene} across the top of the sidebar`,
              m,
            ),
          );
          await ctx.artifact(`sidebar-header-${scene}`, ".sidebar");
        } finally {
          await ctx.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
        }
      }
      for (const height of [520, 720, 721]) {
        await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), { width: 1020, height });
        await ctx.waitForSelector(".sidebar__scene", 3000);
        const low = await ctx.evaluate(`(() => {
          const side = document.querySelector(".sidebar");
          const box = document.querySelector(".sidebar__header").getBoundingClientRect();
          return { x: box.x, y: box.y, over: side.scrollWidth - side.clientWidth };
        })()`);
        checks.push(
          assert(low.x === 0 && low.y === 0 && low.over <= 0, `the header fits a window ${height} high`, low),
        );
      }

      for (const crewName of ["Crew Crows", "Crew Hangout", "Midnight Game Crows", "Extraordinary Crows"]) {
        const base = seedState({ layout: "stack", lastChannel: "general" });
        const list = JSON.parse(base["crew.crews.v1"]).map((c, i) => (i ? c : { ...c, name: crewName }));
        await ctx.seed({ ...base, "crew.crews.v1": JSON.stringify(list) }, { width: 1440, height: 900 });
        await ctx.waitForSelector(".sidebar__brand-first", 3000);
        const place = await ctx.evaluate(`(() => {
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          const first = box(".sidebar__brand-first");
          const version = box(".sidebar__header .sidebar__version");
          const button = box('[aria-label="Collapse sidebar"]');
          const rest = document.querySelector(".sidebar__brand-rest")?.getBoundingClientRect();
          return {
            name: document.querySelector(".sidebar__brand").textContent,
            gap: Math.round(version.left - first.right),
            sameLine: Math.abs(version.top + version.bottom - first.top - first.bottom) <= 6,
            free: version.right <= button.left && (!rest || version.bottom <= rest.top + 4),
            height: Math.round(box(".sidebar__header").height),
            boxes: [first.width, version.top, version.bottom, first.top, first.bottom, version.right, button.left],
          };
        })()`);
        checks.push(
          assert(
            place.name === crewName && place.gap >= 4 && place.gap <= 10 && place.sameLine && place.free && place.height <= 133,
            `the version follows the first line of "${crewName}"`,
            place,
          ),
        );
        await ctx.artifact(`sidebar-name-${crewName.replaceAll(" ", "-")}`, ".sidebar");
      }

      for (const accent of ["amber", "violet-deep"]) {
        await ctx.seed(
          { ...seedState({ layout: "stack", lastChannel: "general" }), "crew.accent.v1": accent },
          { width: 1440, height: 900 },
        );
        await ctx.waitForSelector(".sidebar__scene", 3000);
        const look = await ctx.evaluate(`(() => {
          const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
          const rgb = (color) => {
            probe.fillStyle = color;
            probe.fillRect(0, 0, 1, 1);
            return [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3);
          };
          const accent = rgb(getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
          const buttons = [...document.querySelectorAll(".sidebar__header button")].map((el) => ({
            size: el.getBoundingClientRect().width,
            color: rgb(getComputedStyle(el).color),
          }));
          return { accent, buttons };
        })()`);
        const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 3);
        const bright = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 110;
        checks.push(
          assert(
            look.buttons.length === 3 &&
              look.buttons.every(
                (b) => b.size >= 32 && bright(b.color) && (accent !== "amber" || near(b.color, look.accent)),
              ),
            `the header buttons are large and readable in the ${accent} accent`,
            look,
          ),
        );
        await ctx.artifact(`sidebar-header-${accent}`, ".sidebar");
      }

      const seed = seedState({ layout: "stack", lastChannel: "general" });
      const crews = JSON.parse(seed["crew.crews.v1"]);
      const name = "The Extraordinary Midnight Crows";
      await ctx.seed(
        { ...seed, "crew.crews.v1": JSON.stringify(crews.map((c, i) => (i ? c : { ...c, name }))) },
        { width: 1440, height: 900 },
      );
      await ctx.click('[aria-label="Change display name"]');
      await ctx.waitForSelector(".sidebar .name-edit input", 2000);
      const long = await ctx.evaluate(`(() => {
        const header = document.querySelector(".sidebar__header");
        const box = header.getBoundingClientRect();
        const button = header.querySelector('[aria-label="Collapse sidebar"]').getBoundingClientRect();
        const brand = header.querySelector(".sidebar__brand");
        return {
          name: brand.textContent,
          overflow: header.scrollWidth - header.clientWidth,
          nameFits: brand.scrollWidth <= brand.clientWidth,
          buttonInside: button.right <= box.right && button.top >= box.top,
          scrolled: header.scrollLeft,
        };
      })()`);
      checks.push(
        assert(
          long.name === name && long.overflow <= 0 && long.nameFits && long.buttonInside && long.scrolled === 0,
          "a long crew name keeps the header and its button in place while editing your name",
          long,
        ),
      );
      await ctx.artifact("sidebar-header-long-name", ".sidebar");
      return { checks };
    },
  },
];
