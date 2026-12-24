/**
 * One connection, two bots: a Gemini or Cloudflare text connection with a
 * picture model also has an owner-only picture bot on the same key. That bot
 * is derived here and never stored, shared or announced.
 */

import { createJobQueue } from "./agentJobLimits";
import {
  updateConnection,
  type ConnectionEntry,
} from "./connections";
import { templateById } from "./connectionTemplates";

export type PictureConnection = ConnectionEntry & { twin?: true };

const CLOUDFLARE_ACCOUNT =
  /^(https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[A-Za-z0-9]+)(?:\/ai\/v1)?\/?$/;

type Source = {
  url?: string;
  templateId?: string;
};

/**
 * Where the picture bot sends the key: fixed template values for a provider's
 * own address, null for a custom or changed one.
 */
function pictureEndpoint(
  conn: Source,
): { templateId: "gemini-image" | "cloudflare-image"; url: string } | null {
  const url = (conn.url ?? "").replace(/\/+$/, "");
  if (conn.templateId === "gemini") {
    const image = templateById("gemini-image");
    return url === templateById("gemini")?.defaultUrl && image?.defaultUrl
      ? { templateId: "gemini-image", url: image.defaultUrl }
      : null;
  }
  if (conn.templateId === "cloudflare-ai") {
    const account = CLOUDFLARE_ACCOUNT.exec(url)?.[1];
    return account
      ? { templateId: "cloudflare-image", url: account }
      : null;
  }
  return null;
}

/** Providers whose text connection can also make pictures. */
export function offersPictureModel(templateId: string | undefined): boolean {
  return templateId === "gemini" || templateId === "cloudflare-ai";
}

export function hasPictureTwin(
  conn: Source & { imageModel?: string },
): boolean {
  return Boolean(conn.imageModel) && pictureEndpoint(conn) !== null;
}

/** The picture bot of a text connection, if it has one. */
export function pictureTwin(conn: ConnectionEntry): PictureConnection | null {
  const endpoint = conn.imageModel ? pictureEndpoint(conn) : null;
  if (!endpoint) return null;
  const { imageModel, shared: _shared, ...rest } = conn;
  return {
    ...rest,
    kind: "image",
    templateId: endpoint.templateId,
    url: endpoint.url,
    model: imageModel,
    twin: true,
  };
}

/** Every picture bot: image connections, then those on text connections. */
export function pictureConnections(
  connections: ConnectionEntry[],
): PictureConnection[] {
  return [
    ...connections.filter((c) => c.kind === "image"),
    ...connections.flatMap((c) => pictureTwin(c) ?? []),
  ];
}

/** The model a picture request would really use ("" for ComfyUI's own). */
export function effectivePictureModel(conn: ConnectionEntry): string {
  const model = conn.model?.trim();
  if (model || conn.templateId === "comfyui-image") return model ?? "";
  return templateById(conn.templateId ?? "")?.defaultModel ?? "";
}

/** The list with one picture bot's model changed; null when refused. */
export function setPictureModel(
  connections: ConnectionEntry[],
  id: string,
  model: string,
): ConnectionEntry[] | null {
  const conn = connections.find((c) => c.id === id);
  if (!conn) return null;
  const { id: _id, ...input } = conn;
  const updated = updateConnection(connections, id, {
    ...input,
    ...(conn.kind === "image" ? { model } : { imageModel: model }),
  });
  return updated.ok ? updated.connections : null;
}

const queues = new Map<string, ReturnType<typeof createJobQueue>>();

/** One picture at a time per connection, beside the agents' own queue. */
export function pictureQueue(connectionId: string) {
  const queue = queues.get(connectionId) ?? createJobQueue();
  queues.set(connectionId, queue);
  return queue;
}
