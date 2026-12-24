/**
 * Build Room chat image push-to-git: one-click icon publishes the image as a
 * single commit on the shared crew-images branch, leaves the owner's checkout
 * and unpushed commits alone, and persists path/branch for agent context.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { assert, seedState } from "../lib.mjs";

const IMAGE_DATA_URL =
  "data:image/webp;base64,UklGRq4BAABXRUJQVlA4IKIBAADwCwCdASpgADQAPtVmplEoJSMjprM7WQAaiWcAzYgMIgLb5GWG7Yd3kNwZ/2lhH8kyiofU/Z8iFAnTbZQ4F/4Oc0PISvHQWT+ZC+QZqW1jADDBsHQNU4uwnBNkHrYVpYkwnMaIT8A14AD++frOrQAFMQQnQZDU5+ASw7vQPSoPnvqOBKC/60cZKsxEJeA7mkC09BwWsukHHeJ/IHzczcG192Z2Xhx/InSu0fWB0tfkdyMS8+VJgplh5jOihB89DbqKsNbFha/sXjc8V1NoMjChw/UstgEKNBFITbxrdhWizrJTrGPUc5eoGUhetfRWxFDMvi0n5P7hR3mNrpcnQkvUVmX7IGm3havSzeNpZGQPnd3oiu0cpCEEXpFmPnpcuQckxmZMHmhDg6jbKFFahkvzgMwObBAfsP8ulGip/YL4m+HIg7a3bPOw/4yd98JTrrN68886iNVhQMTsmglQYj0cURsLSk0HvhTsaKMSfDxRpTU7v1jlCHeQg4JMvhN8kdYnpTUK6BeZgY1IZ+PS6NdyCJHFB9G8fDWGb+oTFQSlXkAA";

const FIXED_TIME = Date.UTC(2026, 0, 15, 18, 30);
const CHANNELS = [
  { id: "general", name: "General", mode: "video" },
  { id: "dev", name: "Build Room", mode: "code" },
];
const PROJECT = {
  repoUrl: "https://github.com/example/qa-image-push",
  defaultBranch: "main",
  buildCommand: "node build.mjs",
  outputDir: "dist",
  verifyCommand: "npm test",
  updatedAt: 1760000000000,
};

export default [
  {
    id: "build-room-image-push-1440x900",
    title:
      "Build Room image push icon commits image to auto branch, pushes to remote, and stores git metadata",
    async run(ctx) {
      const base = fs.existsSync("/tmp/opencode") ? "/tmp/opencode" : os.tmpdir();
      const root = fs.mkdtempSync(path.join(base, "crew-qa-imgpush-"));
      const remote = path.join(root, "remote.git");
      const repo = path.join(root, "repo");
      const checks = [];
      try {
        const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
        const git = (args, cwd) =>
          execFileSync("git", args, {
            cwd,
            stdio: "pipe",
            encoding: "utf8",
            env: gitEnv,
          }).trim();
        git(["init", "--bare", remote], root);
        git(["init", "-b", "main", repo], root);
        git(["config", "user.email", "qa@example.com"], repo);
        git(["config", "user.name", "QA Bot"], repo);
        fs.writeFileSync(path.join(repo, "README.md"), "# Image push fixture\n");
        git(["add", "README.md"], repo);
        git(["commit", "-m", "fixture"], repo);
        git(["remote", "add", "origin", remote], repo);
        git(["push", "-u", "origin", "main"], repo);
        // Work the owner has not pushed; an image push must not publish it.
        fs.writeFileSync(path.join(repo, "private.txt"), "not pushed\n");
        git(["add", "private.txt"], repo);
        git(["commit", "-m", "unpushed work"], repo);
        const ownHead = git(["rev-parse", "HEAD"], repo);

        const userData = path.join(ctx.home, ".config", "crewcrows");
        fs.mkdirSync(userData, { recursive: true });
        const bindsPath = path.join(userData, "projectbinds.json");
        fs.writeFileSync(
          bindsPath,
          JSON.stringify({ "qa-crew:dev": repo }),
          { mode: 0o600 },
        );

        const seed = seedState({
          channels: CHANNELS,
          lastChannel: "dev",
          layout: "stack",
          chatHistory: {
            "qa-crew:dev": [
              {
                id: 1,
                text: "",
                from: "Alex",
                self: true,
                time: FIXED_TIME,
                image: IMAGE_DATA_URL,
                imageName: "crew-logo.webp",
              },
              {
                id: 2,
                text: "hey @opencrow use the pushed image as the logo",
                from: "Alex",
                self: true,
                time: FIXED_TIME + 15000,
              },
            ],
          },
        });
        const crews = JSON.parse(seed["crew.crews.v1"]);
        crews[0].channels.find((c) => c.id === "dev").project = { ...PROJECT };
        seed["crew.crews.v1"] = JSON.stringify(crews);

        await ctx.seed(seed, { width: 1440, height: 900 });
        const buttonReady = await ctx.waitForSelector(
          'button[aria-label="Push image to git repo"]',
          4000,
        );
        checks.push(
          assert(buttonReady, "Build Room image card shows push-to-git icon"),
        );

        await ctx.click('button[aria-label="Push image to git repo"]');
        const pushedUi = await ctx.waitFor(
          `Boolean(document.querySelector(".chat__repo-pushed"))`,
          15000,
        );
        const history = await ctx.readStorage("crew.chatHistory.v1");
        const entries = history?.["qa-crew:dev"] ?? [];
        const pushedEntry = entries.find((e) => e && e.imageRepo);
        const meta = pushedEntry?.imageRepo ?? null;

        checks.push(
          assert(
            pushedUi && meta,
            "image push updates chat card status and persists imageRepo metadata",
            { pushedUi, meta },
          ),
        );
        checks.push(
          assert(
            meta &&
              /^\.crewcrows\/images\/crew-logo-[a-f0-9]{8}\.webp$/.test(meta.path) &&
              meta.branch === "crew-images" &&
              /^[a-f0-9]{4,64}$/i.test(meta.commit || "") &&
              meta.remote === "origin" &&
              typeof meta.pushedAt === "number",
            "imageRepo stores safe path, auto branch, commit, remote and time",
            meta,
          ),
        );

        if (meta) {
          const onRemote = (args) => git(["--git-dir", remote, ...args], root);
          const own = {
            branch: git(["symbolic-ref", "--short", "HEAD"], repo),
            head: git(["rev-parse", "HEAD"], repo),
            status: git(["status", "--porcelain"], repo),
          };
          checks.push(
            assert(
              own.branch === "main" && own.head === ownHead && own.status === "",
              "the owner's branch, commit and files are left alone",
              own,
            ),
          );
          const remoteFiles = onRemote([
            "ls-tree", "-r", "--name-only", "refs/heads/crew-images",
          ]).split("\n");
          checks.push(
            assert(
              remoteFiles.includes(meta.path) &&
                !remoteFiles.includes("private.txt"),
              "the remote gets the image but no unpushed work",
              { remoteFiles },
            ),
          );
          const committedWelcome = onRemote(
            ["show", "--pretty=format:", "--name-only", "refs/heads/crew-images"],
          );
          checks.push(
            assert(
              committedWelcome === meta.path,
              "image commit contains only the pushed image path",
              { committedWelcome, path: meta.path },
            ),
          );
          const remoteHead = onRemote(["rev-parse", "refs/heads/crew-images"]);
          checks.push(
            assert(
              remoteHead.startsWith(meta.commit),
              "the stored commit is the one on the remote crew-images branch",
              { commit: meta.commit, remoteHead },
            ),
          );
          const uiText = await ctx.evaluate(
            `(document.querySelector(".chat__repo-pushed")?.textContent || "").replace(/\\s+/g, " ").trim()`,
          );
          checks.push(
            assert(
              uiText.includes(meta.path) && uiText.includes("crew-images"),
              "chat card shows the pushed repo path and branch",
              { uiText },
            ),
          );
        }

        const m = await ctx.stageMetrics();
        checks.push(
          assert(
            m.doc.scrollWidth <= m.viewport.width + 1,
            "no horizontal overflow after image push",
            { doc: m.doc, viewport: m.viewport },
          ),
        );
      } finally {
        try {
          fs.rmSync(root, { recursive: true, force: true });
        } catch {}
      }
      return { checks };
    },
  },
];
