import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CrewUpdateInfo } from "../lib/desktop";
import { UpdateBannerView } from "./UpdateBanner";

const none = () => {};
const text = (info: CrewUpdateInfo, busy = false) =>
  renderToStaticMarkup(
    <UpdateBannerView
      info={info}
      busy={busy}
      onRestart={none}
      onDownload={none}
      onReleases={none}
      onDismiss={none}
    />,
  );
const info = (type: "available" | "downloaded", major = false) =>
  ({ type, version: "9.9.9", major }) as CrewUpdateInfo;

describe("update banner", () => {
  it("offers a download, and shows it while busy", () => {
    expect(text(info("available"))).toContain(">Download<");
    expect(text(info("available"), true)).toContain("is downloading…");
  });
  it("sends a major version to the releases page only", () => {
    const html = text(info("available", true));
    expect(html).toContain("Release page");
    expect(html).not.toContain("Download");
  });
  it("offers a restart once downloaded", () => {
    expect(text(info("downloaded"))).toContain("Restart to update");
  });
});
