import type { ProjectStatus } from "../../lib/desktop";
import type { RoomProject } from "../../config";
import { repoHostInfo } from "../../lib/repoHost";

type Props = {
  projectStatus?: ProjectStatus | null;
  roomProject?: RoomProject;
  lastBuild: string;
};

function repoLabel(
  projectStatus: ProjectStatus | null | undefined,
  roomProject: RoomProject | undefined,
): string {
  if (projectStatus?.name) return projectStatus.name;
  if (roomProject?.repoUrl) {
    const info = repoHostInfo(roomProject.repoUrl);
    if (info?.webUrl) return info.webUrl.replace(/^https?:\/\//, "");
    return roomProject.repoUrl;
  }
  return "No repo yet";
}

export function CodePanelStatus({
  projectStatus,
  roomProject,
  lastBuild,
}: Props) {
  const branch =
    projectStatus?.branch || roomProject?.defaultBranch || "No branch";
  return (
    <div
      className="codepanel__status"
      role="status"
      aria-label="Build room status"
    >
      <span className="codepanel__status-item">
        <strong>Repo</strong> {repoLabel(projectStatus, roomProject)}
      </span>
      <span className="codepanel__status-item">
        <strong>Branch</strong> {branch}
      </span>
      <span className="codepanel__status-item">
        <strong>Last build</strong> {lastBuild}
      </span>
    </div>
  );
}
