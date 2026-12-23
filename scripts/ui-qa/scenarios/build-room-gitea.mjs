/**
 * Build Room provider-aware repo UI: a self-hosted Gitea URL gets generic
 * "Open repo" + Gitea collaborator/new-repo links, never GitHub-only copy.
 */
import fs from "node:fs";
import path from "node:path";
import { assert, seedState } from "../lib.mjs";

const PROJECT = {
  repoUrl: "http://gitea.local:3000/team/app.git",
  defaultBranch: "main",
  buildCommand: "npm run build",
  outputDir: "dist",
  verifyCommand: "npm test",
  updatedAt: 1760000000000,
};

export default [
  {
    id: "build-room-gitea-join-1440x900",
    title:
      "Unbound Gitea project shows generic repo link, Gitea collaborator/new links, and no GitHub-only copy",
    async run(ctx) {
      const userData = path.join(ctx.home, ".config", "crewcrows");
      try {
        fs.rmSync(path.join(userData, "projectbinds.json"), { force: true });
      } catch {}
      const seed = seedState({
        layout: "stack",
        lastChannel: "dev",
        channels: [
          { id: "general", name: "General", mode: "video" },
          { id: "dev", name: "Build Room", mode: "code", project: { ...PROJECT } },
        ],
      });
      await ctx.seed(seed, { width: 1440, height: 900 });
      const panelReady = await ctx.waitForSelector(".codepanel", 4000);
      await ctx.click('.codepanel__main-tab[data-tab="project"]');
      const joinReady = await ctx.waitForSelector(".codepanel__join", 4000);
      // The saved project summary may be collapsed; open Edit project so the
      // form label/placeholder/new-repo link are present.
      const formOpen = await ctx.waitForSelector(".codepanel__project form", 800);
      if (!formOpen) {
        const edit = await ctx.waitForSelector(".codepanel__project-edit", 2000);
        if (edit) await ctx.click(".codepanel__project-edit");
        await ctx.waitForSelector(".codepanel__project form", 3000);
      }
      await ctx.sleep(150);

      const info = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const card = document.querySelector(".codepanel__join");
          const form = document.querySelector(".codepanel__project form");
          const links = [...(card?.querySelectorAll("a") || [])].map((a) => ({
            text: (a.textContent || "").replace(/\\s+/g, " ").trim(),
            href: a.getAttribute("href"),
            target: a.getAttribute("target"),
            rel: a.getAttribute("rel") || "",
          }));
          const formLinks = [...(form?.querySelectorAll("a") || [])].map((a) => ({
            text: (a.textContent || "").replace(/\\s+/g, " ").trim(),
            href: a.getAttribute("href"),
          }));
          const labels = [...(form?.querySelectorAll("label.field > span") || [])].map((s) =>
            (s.textContent || "").replace(/\\s+/g, " ").trim()
          );
          return {
            cardText: (card?.textContent || "").replace(/\\s+/g, " ").trim(),
            links,
            formLinks,
            labels,
            placeholder: form?.querySelector("input")?.getAttribute("placeholder") || "",
            cardRect: card ? card.getBoundingClientRect().toJSON() : null,
            panelRect: document.querySelector(".codepanel")?.getBoundingClientRect().toJSON() || null,
          };
        })())`),
      );
      const open = info.links.find((l) => /Open repo/.test(l.text));
      const collab = info.links.find((l) => /Manage collaborators on Gitea/.test(l.text));
      const newGitea = info.formLinks.find((l) => /New on Gitea/.test(l.text));
      return {
        checks: [
          assert(
            panelReady && joinReady && info.cardText.includes("Join this project"),
            "Gitea project shows the Join this project card",
            { panelReady, joinReady },
          ),
          assert(
            open &&
              open.text === "Open repo ↗" &&
              open.href === "http://gitea.local:3000/team/app" &&
              open.target === "_blank" &&
              /noopener/.test(open.rel) &&
              /noreferrer/.test(open.rel),
            "Gitea repo link is generic Open repo, safe external href without .git",
            open,
          ),
          assert(
            collab &&
              collab.text === "Manage collaborators on Gitea ↗" &&
              collab.href ===
                "http://gitea.local:3000/team/app/settings/collaboration" &&
              collab.target === "_blank" &&
              /noopener/.test(collab.rel) &&
              /noreferrer/.test(collab.rel),
            "Gitea collaborator settings link replaces GitHub access link",
            collab,
          ),
          assert(
            info.cardText.includes("Gitea access") &&
              info.cardText.includes("Gitea collaborator access if private") &&
              info.cardText.includes("CrewCrows never stores git credentials") &&
              !/GitHub/.test(info.cardText),
            "Join card uses Gitea wording and contains no GitHub-only copy",
            { cardText: info.cardText },
          ),
          assert(
            info.labels.some((l) => /GitHub, Gitea or any Git host/.test(l)) &&
              !/github\.com\/owner/.test(info.placeholder) &&
              newGitea &&
              newGitea.href === "http://gitea.local:3000/repo/create",
            "project form mentions Gitea/Git hosts and links New on Gitea",
            { labels: info.labels, placeholder: info.placeholder, newGitea },
          ),
        ],
      };
    },
  },
];
