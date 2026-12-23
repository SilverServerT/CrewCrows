import { describe, expect, it } from "vitest";
import { externalRepoLink, repoHostInfo } from "./repoHost";

describe("repoHostInfo", () => {
  it("recognizes GitHub https and scp URLs with GitHub-specific links", () => {
    const https = repoHostInfo("https://github.com/example/team-project.git");
    expect(https).toMatchObject({
      provider: "github",
      providerLabel: "GitHub",
      owner: "example",
      repo: "team-project",
      webUrl: "https://github.com/example/team-project",
      collaboratorUrl: "https://github.com/example/team-project/settings/access",
      newRepoUrl: "https://github.com/new",
    });
    expect(externalRepoLink("https://github.com/example/team-project")).toEqual({
      href: "https://github.com/example/team-project",
      label: "Open on GitHub ↗",
    });
    const scp = repoHostInfo("git@github.com:example/team-project.git");
    expect(scp?.provider).toBe("github");
    expect(scp?.webUrl).toBe("https://github.com/example/team-project");
  });

  it("recognizes self-hosted Gitea and builds generic/Gitea links", () => {
    const info = repoHostInfo("http://gitea.local:3000/team/app.git");
    expect(info).toMatchObject({
      provider: "gitea",
      providerLabel: "Gitea",
      owner: "team",
      repo: "app",
      webUrl: "http://gitea.local:3000/team/app",
      collaboratorUrl: "http://gitea.local:3000/team/app/settings/collaboration",
      newRepoUrl: "http://gitea.local:3000/repo/create",
    });
    expect(externalRepoLink("http://gitea.local:3000/team/app.git")).toEqual({
      href: "http://gitea.local:3000/team/app",
      label: "Open repo ↗",
    });
    expect(repoHostInfo("git@gitea.local:team/app.git")?.provider).toBe("gitea");
    expect(repoHostInfo("http://192.168.178.50:3000/team/app")?.provider).toBe("gitea");
  });

  it("keeps unknown Git hosts generic and rejects invalid URLs", () => {
    const generic = repoHostInfo("https://git.example.org/team/app");
    expect(generic).toMatchObject({
      provider: "generic",
      providerLabel: "Git host",
      webUrl: "https://git.example.org/team/app",
    });
    expect(generic?.collaboratorUrl).toBeUndefined();
    expect(generic?.newRepoUrl).toBeUndefined();
    expect(externalRepoLink("https://git.example.org/team/app")).toEqual({
      href: "https://git.example.org/team/app",
      label: "Open repo ↗",
    });
    expect(repoHostInfo("ftp://example.com/a/b")).toBeNull();
    expect(repoHostInfo("https://user:pass@example.com/a/b")).toBeNull();
    expect(repoHostInfo("")).toBeNull();
  });
});
