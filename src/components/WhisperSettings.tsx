import { useEffect, useState, type FormEvent } from "react";
import {
  getDesktop,
  type CloudWhisperConfigStatus,
  type WhisperIntakeStatus,
} from "../lib/desktop";
import { buildCloudWhisperHttpBase } from "../lib/cloudWhisper";
import { getCloudWhisperStatus } from "../hooks/useCloudWhisper";
import { copyText } from "./connections/connectionUtils";

type Props = {
  /** Shared crew room key; scopes the Cloudflare Worker connection/group. */
  crewRoom: string;
  /** Local display name; used as the ownerName key in Worker setup. */
  ownerName?: string;
};

/**
 * Whisper settings: Cloudflare Worker WebSocket connection (per-user token,
 * crew/group scoped, no LAN binding) plus the optional local LAN HTTP intake.
 * External agents send text only; Crew synthesizes/plays it with the owner's
 * voice connection (or publishes to the VDO room when public).
 */
export function WhisperSettings({ crewRoom, ownerName }: Props) {
  const desktop = getDesktop();
  const [status, setStatus] = useState<WhisperIntakeStatus | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [port, setPort] = useState("8900");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [copied, setCopied] = useState(false);

  const [cloudStatus, setCloudStatus] =
    useState<CloudWhisperConfigStatus | null>(null);
  const [cloudEnabled, setCloudEnabled] = useState(false);
  const [cloudUrl, setCloudUrl] = useState("");
  const [cloudToken, setCloudToken] = useState("");
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudSaved, setCloudSaved] = useState(false);
  const [cloudShowToken, setCloudShowToken] = useState(false);
  const [cloudCopied, setCloudCopied] = useState<
    | "token"
    | "endpoint"
    | "mcp"
    | "mcpsetup"
    | "prompt"
    | "keys"
    | "keyname"
    | "keyalt"
    | "bearer"
    | "contenttype"
    | null
  >(null);
  const [cloudLink, setCloudLink] = useState<{
    room: string;
    status: string;
    error?: string;
    ownerName?: string;
  } | null>(() => {
    const current = getCloudWhisperStatus(crewRoom);
    return current
      ? {
          room: crewRoom,
          status: current.status,
          ...(current.error ? { error: current.error } : {}),
          ...(current.ownerName ? { ownerName: current.ownerName } : {}),
        }
      : null;
  });

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void desktop
      .getWhisperIntake()
      .then((res) => {
        if (!alive) return;
        setStatus(res);
        if (res.ok) {
          setEnabled(res.enabled);
          setPort(String(res.port));
        } else {
          setError(res.error);
        }
      })
      .catch(() => {
        if (alive) setError("Couldn't load whisper intake settings.");
      });
    return () => {
      alive = false;
    };
  }, [desktop]);

  useEffect(() => {
    if (!desktop || !crewRoom) return;
    let alive = true;
    void desktop
      .getCloudWhisper(crewRoom)
      .then((res) => {
        if (!alive) return;
        setCloudStatus(res);
        if (res.ok) {
          setCloudEnabled(res.enabled);
          setCloudUrl(buildCloudWhisperHttpBase(res.url) || res.url);
          setCloudToken(res.token);
        } else {
          setCloudError(res.error);
        }
      })
      .catch(() => {
        if (alive) setCloudError("Couldn't load cloud whisper settings.");
      });
    const onStatus = (event: Event) => {
      const detail = (event as CustomEvent).detail as
        | { room?: string; status?: string; error?: string; ownerName?: string }
        | undefined;
      if (!alive || !detail || detail.room !== crewRoom) return;
      setCloudLink({
        room: crewRoom,
        status: detail.status ?? "off",
        ...(detail.error ? { error: detail.error } : {}),
        ...(detail.ownerName ? { ownerName: detail.ownerName } : {}),
      });
    };
    window.addEventListener("crew-cloud-whisper-status", onStatus);
    return () => {
      alive = false;
      window.removeEventListener("crew-cloud-whisper-status", onStatus);
    };
  }, [desktop, crewRoom]);

  if (!desktop) {
    return (
      <p className="connections__hint">
        Whisper intake and Cloudflare whisper are desktop-only.
      </p>
    );
  }

  async function writeClipboard(text: string): Promise<boolean> {
    const bridge = getDesktop();
    if (bridge && typeof bridge.copyText === "function") {
      try {
        if (await bridge.copyText(text)) return true;
      } catch {
        // Fall through to browser clipboard helpers.
      }
    }
    return copyText(text);
  }

  async function copyCloud(
    text: string,
    key:
      | "token"
      | "endpoint"
      | "mcp"
      | "mcpsetup"
      | "prompt"
      | "keys"
      | "keyname"
      | "keyalt"
      | "bearer"
      | "contenttype",
  ) {
    if (!text.trim()) return;
    const ok = await writeClipboard(text);
    if (!ok) {
      setCloudError("Copy failed — select the value and copy it manually.");
      return;
    }
    setCloudCopied(key);
    window.setTimeout(() => setCloudCopied(null), 1600);
  }

  async function saveCloud(e: FormEvent) {
    e.preventDefault();
    if (!crewRoom) {
      setCloudError("Join a crew first.");
      return;
    }
    setCloudBusy(true);
    setCloudError(null);
    setCloudSaved(false);
    const res = await desktop!.setCloudWhisper(crewRoom, {
      enabled: cloudEnabled,
      url: cloudUrl,
      token: cloudToken,
    });
    setCloudBusy(false);
    setCloudStatus(res);
    if (res.ok) {
      setCloudUrl(buildCloudWhisperHttpBase(res.url) || res.url);
      setCloudToken(res.token);
      window.dispatchEvent(new Event("crew-cloud-whisper-changed"));
      setCloudSaved(true);
      window.setTimeout(() => setCloudSaved(false), 1600);
    } else {
      setCloudError(res.error);
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    const res = await desktop!.setWhisperIntake({
      enabled,
      port: Number(port),
    });
    setBusy(false);
    setStatus(res);
    if (res.ok) {
      setPort(String(res.port));
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1600);
    } else {
      setError(res.error);
    }
  }

  async function regenerate() {
    setBusy(true);
    setError(null);
    const res = await desktop!.regenerateWhisperToken();
    setBusy(false);
    setStatus(res);
    if (res.ok) setCopied(false);
    else setError(res.error);
  }

  async function copyToken() {
    if (!status?.ok) return;
    const ok = await writeClipboard(status.token);
    if (!ok) {
      setError("Copy failed — select the token and copy it manually.");
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  const endpoint =
    status?.ok && status.lanUrls.length > 0
      ? status.lanUrls[0]
      : `http://<this-PC>:${status?.ok ? status.port : port}/whisper`;
  const cloudBase = buildCloudWhisperHttpBase(cloudUrl);
  const cloudEndpoint = cloudBase ? `${cloudBase}/whisper` : "https://<worker>/whisper";
  const cloudMcpEndpoint = cloudBase ? `${cloudBase}/mcp` : "https://<worker>/mcp";
  const cloudTokenValue = cloudToken.trim();
  const cloudAgentSetup = [
    `Crew whisper endpoint: ${cloudEndpoint}`,
    `MCP endpoint: ${cloudMcpEndpoint}`,
    `Auth header: Authorization: Bearer ${cloudTokenValue || "<token>"}`,
    'POST JSON: {"text":"<message>","sender":"home-assistant"}',
    'Agent image: add "image":"data:image/png;base64,..." (+ optional "prompt", "model", "imageName", "text" caption)',
    'Public voice room: add "public":true',
  ].join("\n");
  const cloudMcpSetup = [
    "Crew Whisper MCP server",
    "Name: crew-whisper",
    `URL: ${cloudMcpEndpoint}`,
    `Header: Authorization: Bearer ${cloudTokenValue || "<token>"}`,
    "Tools: whisper (spoken) and send_image (posts an image to Crew chat)",
  ].join("\n");
  const storedLink = getCloudWhisperStatus(crewRoom);
  const shownCloudLink =
    cloudLink && cloudLink.room === crewRoom
      ? cloudLink
      : storedLink
        ? {
            status: storedLink.status,
            ...(storedLink.error ? { error: storedLink.error } : {}),
            ...(storedLink.ownerName ? { ownerName: storedLink.ownerName } : {}),
          }
        : null;
  const cloudOwnerName =
    shownCloudLink?.ownerName || ownerName || "<display name>";
  // New senders must be registered under the same room as the saved key.
  const keyRoom = (cloudStatus?.ok && cloudStatus.keyRoom) || crewRoom;
  const cloudKeyNames = [
    `crewId=${keyRoom || "<room>"}`,
    `ownerName=${cloudOwnerName}`,
    `targetOwner=${cloudOwnerName}`,
    "permissions=receive,send,public",
    "headers=Authorization: Bearer | X-Whisper-Token | X-Admin-Token",
    "bodyKeys=text,image,imageName,prompt,model,sender,public,channelId,to",
    `mcpUrl=${cloudMcpEndpoint}`,
  ].join("\n");
  const cloudLinkLabel = shownCloudLink
    ? shownCloudLink.status === "connected"
      ? `connected${shownCloudLink.ownerName ? ` as ${shownCloudLink.ownerName}` : ""}`
      : shownCloudLink.status === "connecting"
        ? "connecting…"
        : shownCloudLink.status === "error"
          ? `error${shownCloudLink.error ? ` — ${shownCloudLink.error}` : ""}`
          : "off"
    : cloudStatus?.ok && cloudStatus.enabled
      ? "saved — starts when Crew connects"
      : "off";

  return (
    <>
      <form className="connections__form" onSubmit={saveCloud}>
        <p className="connections__hint">
          <strong>Cloudflare Worker (recommended):</strong> connect this crew
          to your whisper Worker over outbound WSS. Each member uses their own
          per-user token, scoped to this crew; private whispers are routed to
          the owner only, public ones are spoken into the VDO room. No LAN
          port or agent-side software needed — external agents just POST to
          the Worker.
        </p>
        {!crewRoom ? (
          <p className="connections__hint">
            Join or select a crew to configure cloud whisper for it.
          </p>
        ) : null}
        <label className="audio-filter">
          <input
            type="checkbox"
            checked={cloudEnabled}
            onChange={(e) => setCloudEnabled(e.target.checked)}
          />
          <span>Enable Cloudflare whisper for this crew</span>
        </label>
        <label className="field">
          <span>Worker URL</span>
          <input
            value={cloudUrl}
            onChange={(e) => setCloudUrl(e.target.value)}
            placeholder="https://crew-whisper.your-subdomain.workers.dev"
            aria-label="Cloudflare Worker URL"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <div className="field">
          <label htmlFor="cloud-whisper-token">Per-user token</label>
          <div className="connections__secret">
            <input
              id="cloud-whisper-token"
              type={cloudShowToken ? "text" : "password"}
              value={cloudToken}
              onChange={(e) => setCloudToken(e.target.value)}
              placeholder="Issued by the Worker admin (one per member)"
              aria-label="Cloud whisper user token"
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="connections__secret-toggle"
              aria-label={cloudShowToken ? "Hide token" : "Show token"}
              aria-pressed={cloudShowToken}
              onClick={() => setCloudShowToken((v) => !v)}
            >
              {cloudShowToken ? "Hide" : "Show"}
            </button>
            <button
              type="button"
              className="btn btn--ghost connections__btn"
              onClick={() => void copyCloud(cloudTokenValue, "token")}
              disabled={!cloudTokenValue}
            >
              {cloudCopied === "token" ? "Copied!" : "Copy token"}
            </button>
          </div>
        </div>
        <div className="field">
          <label htmlFor="cloud-whisper-endpoint">Agent endpoint</label>
          <div className="connections__secret">
            <input
              id="cloud-whisper-endpoint"
              value={cloudEndpoint}
              readOnly
              aria-label="Cloud whisper endpoint URL"
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="btn btn--ghost connections__btn"
              onClick={() => void copyCloud(cloudEndpoint, "endpoint")}
            >
              {cloudCopied === "endpoint" ? "Copied!" : "Copy endpoint"}
            </button>
          </div>
        </div>
        <div className="field">
          <label htmlFor="cloud-whisper-mcp">
            MCP endpoint (OpenCode / Claude)
          </label>
          <div className="connections__secret">
            <input
              id="cloud-whisper-mcp"
              value={cloudMcpEndpoint}
              readOnly
              aria-label="Cloud whisper MCP endpoint URL"
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="btn btn--ghost connections__btn"
              onClick={() => void copyCloud(cloudMcpEndpoint, "mcp")}
            >
              {cloudCopied === "mcp" ? "Copied!" : "Copy MCP endpoint"}
            </button>
          </div>
        </div>
        <div className="field">
          <label htmlFor="cloud-whisper-keyname">Key name</label>
          <div className="connections__secret">
            <input
              id="cloud-whisper-keyname"
              value="Authorization"
              readOnly
              aria-label="Cloud whisper key name"
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="btn btn--ghost connections__btn"
              onClick={() => void copyCloud("Authorization", "keyname")}
            >
              {cloudCopied === "keyname" ? "Copied!" : "Copy key name"}
            </button>
          </div>
        </div>
        <div className="field">
          <label htmlFor="cloud-whisper-keyvalue">Key value</label>
          <div className="connections__secret">
            <input
              id="cloud-whisper-keyvalue"
              type="password"
              value={`Bearer ${cloudTokenValue}`}
              readOnly
              aria-label="Cloud whisper key value"
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="btn btn--ghost connections__btn"
              onClick={() =>
                void copyCloud(`Bearer ${cloudTokenValue}`, "bearer")
              }
              disabled={!cloudTokenValue}
            >
              {cloudCopied === "bearer" ? "Copied!" : "Copy key value"}
            </button>
          </div>
        </div>
        <div className="field">
          <label htmlFor="cloud-whisper-keyalt">
            Alternative key name (raw token header)
          </label>
          <div className="connections__secret">
            <input
              id="cloud-whisper-keyalt"
              value="X-Whisper-Token"
              readOnly
              aria-label="Cloud whisper alternative key name"
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="btn btn--ghost connections__btn"
              onClick={() => void copyCloud("X-Whisper-Token", "keyalt")}
            >
              {cloudCopied === "keyalt" ? "Copied!" : "Copy"}
            </button>
          </div>
        </div>
        <div className="field">
          <label htmlFor="cloud-whisper-contenttype">Content-Type</label>
          <div className="connections__secret">
            <input
              id="cloud-whisper-contenttype"
              value="application/json"
              readOnly
              aria-label="Cloud whisper content type"
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="btn btn--ghost connections__btn"
              onClick={() =>
                void copyCloud("application/json", "contenttype")
              }
            >
              {cloudCopied === "contenttype" ? "Copied!" : "Copy"}
            </button>
          </div>
        </div>
        <p className="connections__meta">
          Form pair: key name <code>Authorization</code> + key value{" "}
          <code>Bearer &lt;token&gt;</code>. Alternative: key name{" "}
          <code>X-Whisper-Token</code> + raw token (Copy token). Method:{" "}
          <code>POST</code>.
        </p>
        <p className="connections__meta">
          Connection: <strong>{cloudLinkLabel}</strong>
          {crewRoom ? (
            <>
              {" "}
              · crew scope <code>{keyRoom}</code>
            </>
          ) : null}
        </p>
        {shownCloudLink?.error ? (
          <p className="gate__error" role="alert">
            {shownCloudLink.error}
          </p>
        ) : null}
        {cloudError ? (
          <p className="gate__error" role="alert">
            {cloudError}
          </p>
        ) : null}
        <p className="connections__meta">
          Agent curl:{" "}
          <code>
            {`curl -X POST ${cloudEndpoint} -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"text":"Build finished."}'`}
          </code>
        </p>
        <div className="room-create__row">
          <button
            type="submit"
            className="btn btn--primary room-create__btn"
            disabled={cloudBusy}
          >
            {cloudSaved ? "Saved!" : "Save cloud whisper"}
          </button>
          <button
            type="button"
            className="btn btn--ghost room-create__btn"
            onClick={() => void copyCloud(cloudAgentSetup, "prompt")}
            disabled={!cloudTokenValue || !cloudBase}
          >
            {cloudCopied === "prompt" ? "Copied!" : "Copy agent setup"}
          </button>
          <button
            type="button"
            className="btn btn--ghost room-create__btn"
            onClick={() => void copyCloud(cloudMcpSetup, "mcpsetup")}
            disabled={!cloudTokenValue || !cloudBase}
          >
            {cloudCopied === "mcpsetup" ? "Copied!" : "Copy MCP setup"}
          </button>
          <button
            type="button"
            className="btn btn--ghost room-create__btn"
            onClick={() => void copyCloud(cloudKeyNames, "keys")}
          >
            {cloudCopied === "keys" ? "Copied!" : "Copy key names"}
          </button>
        </div>
        <p className="connections__meta">
          For OpenCode / Claude remote MCP forms use the <strong>MCP endpoint</strong>{" "}
          (<code>{cloudMcpEndpoint}</code>) with header <code>Authorization</code>{" "}
          → <code>Bearer &lt;token&gt;</code>; tools are <code>whisper</code> (spoken
          text) and <code>send_image</code> (posts a generated image to Crew chat).
          “Copy agent setup” is the curl/HTTP alternative. Keep these private.
        </p>
      </form>

      <form className="connections__form" onSubmit={save}>
        <p className="connections__hint">
          <strong>LAN fallback (optional):</strong> local token-gated HTTP
          endpoint for agents on this network — plain HTTP, so only enable it
          on a trusted local network. Off by default; speaks
          with your own voice connection (Free voice or ElevenLabs).
        </p>
        <label className="audio-filter">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <span>Enable LAN whisper intake</span>
        </label>
        <label className="field">
          <span>Port</span>
          <input
            value={port}
            onChange={(e) => setPort(e.target.value)}
            inputMode="numeric"
            placeholder="8900"
            aria-label="Whisper intake port"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        {status?.ok ? (
          <>
            <div className="field">
              <label htmlFor="whisper-intake-token">Device token</label>
              <div className="connections__secret">
                <input
                  id="whisper-intake-token"
                  type={showToken ? "text" : "password"}
                  value={status.token}
                  readOnly
                  aria-label="Whisper intake token"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="connections__secret-toggle"
                  aria-label={showToken ? "Hide token" : "Show token"}
                  aria-pressed={showToken}
                  onClick={() => setShowToken((v) => !v)}
                >
                  {showToken ? "Hide" : "Show"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost connections__btn"
                  onClick={() => void copyToken()}
                >
                  {copied ? "Copied!" : "Copy"}
                </button>
              </div>
            </div>
            <p className="connections__meta">
              POST endpoint: <code>{endpoint}</code> ·{" "}
              {status.listening
                ? "listening on LAN"
                : status.enabled
                  ? "not listening"
                  : "disabled"}
            </p>
            {status.error ? (
              <p className="gate__error" role="alert">
                {status.error}
              </p>
            ) : null}
            <div className="room-create__row">
              <button
                type="button"
                className="btn btn--ghost room-create__btn"
                onClick={() => void regenerate()}
                disabled={busy}
              >
                Regenerate token
              </button>
            </div>
          </>
        ) : null}
        {error ? (
          <p className="gate__error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="room-create__row">
          <button
            type="submit"
            className="btn btn--primary room-create__btn"
            disabled={busy}
          >
            {saved ? "Saved!" : "Save LAN settings"}
          </button>
        </div>
      </form>
    </>
  );
}
