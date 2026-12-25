import fs from "node:fs";
import path from "node:path";
import {
  ROOT,
  assert,
  captureElement,
  clickByText,
  clickElement,
  near,
  parseGridRows,
  readStageMetrics,
  sleep,
  waitFor,
  waitForSelector,
} from "../../lib.mjs";
import { peerDiagnostics, pairFresh } from "../pairing.mjs";
import { enablePeerCamera, enablePeerBCamera, diffPixelBounds, cameraGreenCoverage, waitForGreenStageRows } from "../camera.mjs";

export default [
  {
    id: "sync-two-camera-layout",
    title:
      "Stack shows two camera rows over two crows and Tiles shows two half-height tiles",
    async run(ctx) {
      await pairFresh(ctx, { layoutA: "stack" });
      const empty = await captureElement(ctx.cdpA, ".stage");
      if (!empty) throw new Error("Missing empty camera stage");

      // Enable both cameras (A self + B remote). A enabling its camera
      // reloads A's guest iframe to publish, so wait until the stage settles.
      await enablePeerBCamera(ctx);
      await enablePeerCamera(ctx, {
        cdp: ctx.cdpA,
        app: ctx.appA,
        label: "A",
      });

      const stack = await waitForGreenStageRows(ctx.cdpA, 2, 35000, 4);
      if (!stack.shot) {
        throw new Error("Peer A .stage not found for two-camera stack layout");
      }
      const stackPath = path.join(
        ctx.outDir,
        "sync-two-camera-layout-stack-stage.png",
      );
      fs.writeFileSync(stackPath, stack.shot.buf);
      ctx.check(
        assert(
          Boolean(stack.analysis?.ok),
          "Peer A stack shows two quarter-height cameras with a gap between them",
          {
            elapsedMs: stack.elapsedMs,
            analysis: stack.analysis,
            clip: stack.shot.clip,
            peerAState: await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
            peerBState: await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );

      const lowerRows = diffPixelBounds(empty.buf, stack.shot.buf);
      ctx.check(
        assert(
          lowerRows.sameSize && lowerRows.rowChangePct.slice(2).every((pct) => pct < 8),
          "Rows 3 and 4 still match the empty crow backdrop",
          lowerRows,
        ),
      );

      // Switch Peer A to the Tiles layout via the real Settings radio group.
      await clickByText(ctx.cdpA, "button", "Settings");
      const settingsOpen = await waitForSelector(
        ctx.cdpA,
        '.settings-popup[role="dialog"][aria-label="Settings"]',
        3000,
      );
      if (!settingsOpen) {
        throw new Error("Peer A Settings dialog did not open");
      }
      await clickByText(
        ctx.cdpA,
        '[role="radiogroup"][aria-label="Mixer layout"] button',
        "Tiles",
        { exact: true },
      );
      const tilesActive = await waitFor(
        ctx.cdpA,
        `localStorage.getItem("crew.layoutPreset.v1") === "tiles" && Boolean(document.querySelector(".stage--tiles"))`,
        5000,
      );
      await clickElement(ctx.cdpA, ".settings-close");
      await waitFor(ctx.cdpA, `!document.querySelector(".settings-popup")`, 2000);
      if (!tilesActive) {
        throw new Error("Peer A did not switch to Tiles layout");
      }

      const twoTilesExpr = `(() => {
        const grid = document.querySelector(".stage__tiles");
        if (!grid || grid.getAttribute("data-tile-count") !== "2") return false;
        const tiles = [...grid.querySelectorAll(".stage__tile")];
        if (tiles.length !== 2) return false;
        return (
          tiles.every(
            (t) =>
              t.getAttribute("data-tile-video") === "on" &&
              t.getAttribute("data-tile-present") === "yes",
          ) &&
          tiles.some((t) => t.getAttribute("data-tile-self") === "yes") &&
          tiles.some((t) => t.getAttribute("data-tile-self") !== "yes")
        );
      })()`;
      const twoTilesSeen = await waitFor(ctx.cdpA, twoTilesExpr, 35000);
      if (twoTilesSeen) {
        await waitFor(
          ctx.cdpA,
          `(() => {
            const frames = [...document.querySelectorAll(".stage__tiles .stage__tile-frame")];
            return (
              frames.length === 2 &&
              frames.every((f) => f.classList.contains("stage__tile-frame--ready"))
            );
          })()`,
          10000,
        );
      }

      // Tile pages connect as nameless viewers, and turning a camera on reloads
      // the guest: neither may add a line to the member list.
      const memberNames = JSON.parse(
        await ctx.cdpA.eval(
          `JSON.stringify([...document.querySelectorAll(".sidebar .member-list .member__name")].map((el) => el.textContent.trim()))`,
        ),
      );
      if (memberNames.length !== 2 || new Set(memberNames).size !== 2) {
        throw new Error(
          `Member list should show 2 people once each, got ${JSON.stringify(memberNames)}`,
        );
      }

      const tilesGreen = await waitForGreenStageRows(ctx.cdpA, 2, 20000);
      if (!tilesGreen.shot) {
        throw new Error("Peer A .stage not found for two-camera tiles layout");
      }
      const tilesPath = path.join(
        ctx.outDir,
        "sync-two-camera-layout-tiles-stage.png",
      );
      fs.writeFileSync(tilesPath, tilesGreen.shot.buf);

      const tilesDom = JSON.parse(
        await ctx.cdpA.eval(
          `JSON.stringify((() => {
            const grid = document.querySelector(".stage__tiles");
            const stage = document.querySelector(".stage");
            if (!grid) return null;
            const cs = getComputedStyle(grid);
            const gr = grid.getBoundingClientRect();
            const tiles = [...grid.querySelectorAll(".stage__tile")].map((el) => {
              const r = el.getBoundingClientRect();
              const frame = el.querySelector(".stage__tile-frame");
              const fr = frame ? frame.getBoundingClientRect() : null;
              return {
                self: el.getAttribute("data-tile-self"),
                present: el.getAttribute("data-tile-present"),
                video: el.getAttribute("data-tile-video"),
                frameReady: Boolean(
                  frame && frame.classList.contains("stage__tile-frame--ready"),
                ),
                rect: { x: r.x, y: r.y, width: r.width, height: r.height },
                frameRect: fr
                  ? { x: fr.x, y: fr.y, width: fr.width, height: fr.height }
                  : null,
              };
            });
            return {
              stageClass: stage ? stage.className : null,
              dataTileCount: grid.getAttribute("data-tile-count"),
              gridRows: cs.gridTemplateRows,
              gridCols: cs.gridTemplateColumns,
              rowGap: parseFloat(cs.rowGap) || 0,
              paddingTop: parseFloat(cs.paddingTop) || 0,
              paddingBottom: parseFloat(cs.paddingBottom) || 0,
              grid: { x: gr.x, y: gr.y, width: gr.width, height: gr.height },
              tiles,
            };
          })())`,
        ),
      );
      const rows = parseGridRows(tilesDom?.gridRows);
      const [tileTop, tileBottom] = tilesDom?.tiles || [];
      const expectedTileHeight =
        tilesDom &&
        (tilesDom.grid.height -
          2 * tilesDom.paddingTop -
          tilesDom.rowGap) /
          2;
      ctx.check(
        assert(
          twoTilesSeen &&
            tilesDom &&
            tilesDom.dataTileCount === "2" &&
            tilesDom.tiles.length === 2 &&
            tilesDom.tiles.every(
              (t) =>
                t.present === "yes" &&
                t.video === "on" &&
                t.frameReady &&
                t.frameRect &&
                near(t.frameRect.height, t.rect.height, 2) &&
                near(t.frameRect.width, t.rect.width, 2),
            ) &&
            tilesDom.tiles.filter((t) => t.self === "yes").length === 1 &&
            rows.length === 2 &&
            near(rows[0], rows[1], 2) &&
            near(rows[0], expectedTileHeight, 3) &&
            tileTop &&
            tileBottom &&
            near(tileTop.rect.height, rows[0], 3) &&
            near(tileBottom.rect.height, rows[1], 3) &&
            near(tileTop.rect.x, tileBottom.rect.x, 2) &&
            near(tileTop.rect.width, tileBottom.rect.width, 2) &&
            tileBottom.rect.y > tileTop.rect.y + tileTop.rect.height - 2 &&
            near(
              tileTop.rect.height +
                tileBottom.rect.height +
                tilesDom.rowGap +
                tilesDom.paddingTop +
                tilesDom.paddingBottom,
              tilesDom.grid.height,
              4,
            ),
          "Peer A Tiles layout with 2 live cameras: data-tile-count=2, two equal half-height rows (self + remote)",
          {
            twoTilesSeen,
            elapsedMs: tilesGreen.elapsedMs,
            tilesDom,
            parsedRows: rows,
            expectedTileHeight,
          },
        ),
      );
      // Narrow locked stage (380px) makes 2-row tiles roughly square; the
      // 16:9 view-only video is letterboxed vertically inside each tile, so
      // require a strong green camera band in BOTH row halves rather than
      // full tile-height coverage.
      const tilesBands = tilesGreen.analysis?.bands ?? [];
      const tilesVideoOk =
        Boolean(tilesGreen.analysis) &&
        tilesBands.length === 2 &&
        tilesBands.every((band) => band.meanGreenPct >= 45) &&
        (tilesGreen.analysis.greenPct ?? 0) >= 25 &&
        (tilesGreen.analysis.bboxWidthPct ?? 0) >= 60 &&
        Array.isArray(tilesGreen.analysis.boundaries) &&
        tilesGreen.analysis.boundaries.some((b) => b.minGreenPct <= 20);
      ctx.check(
        assert(
          tilesVideoOk,
          "Peer A two-camera Tiles stage shows green camera video in both equal row halves (letterboxed in locked 380px stage)",
          {
            analysis: tilesGreen.analysis,
            clip: tilesGreen.shot.clip,
          },
        ),
      );

      // CSS fixture for 0/1/2/3/4 tile counts (3/4 are covered without the
      // cost/flake of four concurrent Electron peers): append a temporary
      // .stage__tiles grid to the live stage, read computed row tracks, and
      // remove it synchronously before paint.
      const tileFixture = JSON.parse(
        await ctx.cdpA.eval(
          `JSON.stringify((() => {
            const stage = document.querySelector(".stage");
            const specs = [
              { key: "none", count: null, expect: 4, children: 0 },
              { key: "1", count: "1", expect: 4, children: 1 },
              { key: "2", count: "2", expect: 2, children: 2 },
              { key: "3", count: "3", expect: 3, children: 3 },
              { key: "4", count: "4", expect: 4, children: 4 },
            ];
            const out = {};
            for (const spec of specs) {
              const grid = document.createElement("div");
              grid.className = "stage__tiles";
              if (spec.count) grid.setAttribute("data-tile-count", spec.count);
              for (let i = 0; i < spec.children; i++) {
                const tile = document.createElement("div");
                tile.className = "stage__tile";
                grid.appendChild(tile);
              }
              stage.appendChild(grid);
              const cs = getComputedStyle(grid);
              const rows = cs.gridTemplateRows
                .trim()
                .split(/\\s+/)
                .map(parseFloat)
                .filter(Number.isFinite);
              const children = [...grid.children].map((el) => {
                const r = el.getBoundingClientRect();
                return { height: r.height, width: r.width, top: r.top };
              });
              grid.remove();
              out[spec.key] = {
                expectedRows: spec.expect,
                rows,
                rowCount: rows.length,
                maxRowDiff:
                  rows.length > 0 ? Math.max(...rows) - Math.min(...rows) : null,
                children,
              };
            }
            return out;
          })())`,
        ),
      );
      const fixtureOk = ["none", "1", "2", "3", "4"].every((key) => {
        const entry = tileFixture[key];
        if (!entry) return false;
        if (entry.rowCount !== entry.expectedRows) return false;
        if (!(entry.maxRowDiff <= 1.5)) return false;
        if (key !== "none" && entry.children.length > 0) {
          return entry.children.every(
            (c) => Math.abs(c.height - entry.rows[0]) <= 2,
          );
        }
        return true;
      });
      ctx.check(
        assert(
          fixtureOk,
          "Tile grid CSS resolves 4 fixed rows for 0-1 live tiles (single tile in row 1) and equal 2/3/4 rows (live stage fixture)",
          tileFixture,
        ),
      );

      return {
        artifacts: [
          path.relative(ROOT, stackPath),
          path.relative(ROOT, tilesPath),
        ],
      };
    },
  },
  {
    id: "sync-peer-tiles",
    title:
      "Optional/experimental: Peer B enables camera and Peer A's Tiles layout shows a remote peer tile",
    requiresPeerTiles: true,
    async run(ctx) {
      // Fresh pair with A in Tiles layout so both peers start clean in General.
      await pairFresh(ctx, { layoutA: "tiles" });

      await enablePeerBCamera(ctx);

      const peerTileExpr = `(() => {
        const stage = document.querySelector(".stage");
        if (!stage || !stage.classList.contains("stage--tiles")) return false;
        const tiles = [...document.querySelectorAll(".stage__tiles .stage__tile")];
        return tiles.some(
          (el) =>
            el.getAttribute("data-tile-self") !== "yes" &&
            el.getAttribute("data-tile-present") === "yes" &&
            el.getAttribute("data-tile-video") === "on"
        );
      })()`;
      const tileStarted = Date.now();
      const peerTileSeen = await waitFor(ctx.cdpA, peerTileExpr, 25000);
      const tileElapsedMs = Date.now() - tileStarted;
      const tileInfo = JSON.parse(
        await ctx.cdpA.eval(
          `JSON.stringify((() => {
            const stage = document.querySelector(".stage");
            const tiles = [...document.querySelectorAll(".stage__tiles .stage__tile")].map((el) => ({
              streamID: el.getAttribute("data-stream-id"),
              self: el.getAttribute("data-tile-self"),
              present: el.getAttribute("data-tile-present"),
              video: el.getAttribute("data-tile-video"),
              hasFrame: Boolean(el.querySelector(".stage__tile-frame")),
            }));
            return {
              stageClass: stage ? stage.className : null,
              tileCount: tiles.length,
              tiles,
              mediaNotice: (document.querySelector(".media-notice")?.textContent || "").trim(),
            };
          })())`,
        ),
      );
      ctx.check(
        assert(
          peerTileSeen,
          "Peer A Tiles stage renders remote peer tile with present+video on",
          {
            peerTileSeen,
            elapsedMs: tileElapsedMs,
            ...tileInfo,
            peerAState: peerTileSeen
              ? undefined
              : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
            peerBState: peerTileSeen
              ? undefined
              : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );

      // Let the view iframe finish loading before the final screenshot and
      // geometry snapshot (the frame fades in once ready).
      const frameReady = await waitFor(
        ctx.cdpA,
        `Boolean(document.querySelector(".stage__tiles .stage__tile-frame.stage__tile-frame--ready"))`,
        6000,
      );
      await sleep(450);
      const aMetrics = await readStageMetrics(ctx.cdpA);
      const rows = parseGridRows(aMetrics.gridRows);
      const tileRectsInfo = JSON.parse(
        await ctx.cdpA.eval(
          `JSON.stringify((() => {
            const grid = document.querySelector(".stage__tiles");
            const tile = document.querySelector(".stage__tiles .stage__tile");
            const frame = document.querySelector(".stage__tiles .stage__tile-frame");
            const gr = grid ? grid.getBoundingClientRect() : null;
            const tr = tile ? tile.getBoundingClientRect() : null;
            const fr = frame ? frame.getBoundingClientRect() : null;
            return {
              dataTileCount: grid ? grid.getAttribute("data-tile-count") : null,
              tileChildren: grid ? grid.children.length : 0,
              frameReady: Boolean(frame && frame.classList.contains("stage__tile-frame--ready")),
              grid: gr ? { x: gr.x, y: gr.y, width: gr.width, height: gr.height } : null,
              firstTile: tr ? { x: tr.x, y: tr.y, width: tr.width, height: tr.height } : null,
              frame: fr ? { x: fr.x, y: fr.y, width: fr.width, height: fr.height } : null,
            };
          })())`,
        ),
      );
      const expectedRows = 4;
      const tileRowHeight = rows.length > 0 ? rows[0] : 0;
      const rowsEqual =
        rows.length === 4 &&
        Math.max(...rows) - Math.min(...rows) <= 1.5;
      ctx.check(
        assert(
          tileInfo.tileCount === 1 &&
            rowsEqual &&
            tileRectsInfo.grid &&
            tileRectsInfo.firstTile &&
            near(tileRowHeight, tileRectsInfo.firstTile.height, 2) &&
            tileRectsInfo.firstTile.height <
              tileRectsInfo.grid.height * 0.35 &&
            tileRectsInfo.firstTile.height >
              tileRectsInfo.grid.height * 0.2 &&
            frameReady &&
            tileRectsInfo.frameReady &&
            tileRectsInfo.frame &&
            near(tileRectsInfo.frame.height, tileRectsInfo.firstTile.height, 2),
          "Peer A Tiles grid keeps a single live tile in row 1 over the crow backdrop",
          {
            gridRows: aMetrics.gridRows,
            parsed: rows,
            tiles: aMetrics.tiles,
            tileInfo,
            tileRectsInfo,
            expectedRows,
            frameReady,
          },
        ),
      );
    },
  },
  {
    id: "sync-single-camera-layout",
    title:
      "Optional/experimental: a single remote camera stays in row 1 over Peer A's 3-row crow backdrop",
    requiresPeerTiles: true,
    async run(ctx) {
      await pairFresh(ctx, { layoutA: "stack" });

      // Let the empty 4-crow backdrop settle before the baseline stage shot.
      await sleep(1500);
      const beforeShot = await captureElement(ctx.cdpA, ".stage");
      if (!beforeShot) {
        throw new Error("Peer A .stage not found before camera enable");
      }
      const beforePath = path.join(
        ctx.outDir,
        "sync-single-camera-layout-before-stage.png",
      );
      fs.writeFileSync(beforePath, beforeShot.buf);

      await enablePeerBCamera(ctx);

      // Presence video updates arrive asynchronously; poll A's stage until the
      // remote camera visibly changes it (or time out for diagnostics).
      const started = Date.now();
      let afterShot = null;
      let diff = null;
      while (Date.now() < started + 25000) {
        await sleep(700);
        const shot = await captureElement(ctx.cdpA, ".stage");
        if (!shot) continue;
        const d = diffPixelBounds(beforeShot.buf, shot.buf);
        if (d.sameSize && d.changedPct > 5) {
          // Let the VDO resize/video settle, then take the final shot.
          await sleep(1500);
          const settled = await captureElement(ctx.cdpA, ".stage");
          if (settled) {
            afterShot = settled;
            diff = diffPixelBounds(beforeShot.buf, settled.buf);
          } else {
            afterShot = shot;
            diff = d;
          }
          break;
        }
        afterShot = shot;
        diff = d;
      }
      const elapsedMs = Date.now() - started;
      if (!afterShot) {
        throw new Error("Peer A .stage not found after camera enable");
      }
      const afterPath = path.join(
        ctx.outDir,
        "sync-single-camera-layout-after-stage.png",
      );
      fs.writeFileSync(afterPath, afterShot.buf);

      const green = cameraGreenCoverage(afterShot.buf);
      ctx.check(
        assert(
          Boolean(diff) &&
            diff.sameSize &&
            diff.changedPct >= 5 &&
            green.greenPct >= 6 &&
            green.bboxHeightPct >= 10 &&
            green.bboxHeightPct <= 35 &&
            green.bboxWidthPct >= 65 &&
            diff.rowChangePct.slice(1).every((pct) => pct < 8),
          "Single remote camera stays in row 1 over 3 crow backdrop rows",
          {
            elapsedMs,
            diff,
            green,
            beforeClip: beforeShot.clip,
            afterClip: afterShot.clip,
            peerAState: await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
          },
        ),
      );

      return {
        artifacts: [
          path.relative(ROOT, beforePath),
          path.relative(ROOT, afterPath),
        ],
      };
    },
  },
];
