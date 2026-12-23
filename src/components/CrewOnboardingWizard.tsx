import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import crowMark from "../assets/brand/crow-mark.webp";
import heroMain from "../assets/brand/hero-main.webp";
import { templateById } from "../lib/connectionTemplates";
import {
  isConnectionEnabled,
  loadConnections,
  type ConnectionEntry,
} from "../lib/connections";

type WizardChannel = { name: string; mode: string };

type Props = {
  crewName: string;
  displayName?: string;
  channels?: WizardChannel[];
  /** First-run completion (mark done, not skipped). */
  onComplete: () => void;
  /** Skip / close / Escape (mark done, skipped). */
  onSkip: () => void;
  /** Open Settings → Connections (wizard hides while Settings is open). */
  onOpenConnections: () => void;
  /** Temporarily hidden (e.g. while Settings sits above it); keeps step. */
  suspended?: boolean;
};

type ArtSlot = "welcome" | "ai" | "build";

const STEP_COUNT = 5;

const ONBOARDING_PROVIDER_IDS = [
  "ollama",
  "lm-studio",
  "openai",
  "anthropic",
  "gemini",
  "github-mcp",
  "gemini-image",
  "elevenlabs",
] as const;

const PROVIDER_GROUP_LABELS: Record<string, string> = {
  network: "Local",
  cloud: "Cloud",
  agent: "Agent",
  mcp: "MCP tools",
  custom: "Custom",
};

const KIND_LABELS: Record<string, string> = {
  web: "Web",
  api: "API",
  ws: "WebSocket",
  bot: "Bot",
  llm: "LLM",
  agent: "Agent",
  image: "Image",
  tts: "Speech",
  mcp: "MCP",
};

/**
 * FLUX illustration with extension fallbacks and a bundled brand fallback.
 * The container keeps a fixed aspect ratio so image swaps never shift layout.
 */
function OnboardingArt({ slot, alt }: { slot: ArtSlot; alt: string }) {
  // Vite's base is "./" so the same relative URL works on the web and when
  // Electron loads dist/index.html via file://.
  const base = import.meta.env.BASE_URL || "./";
  const prefix = base.endsWith("/") ? base : `${base}/`;
  const sources = [
    `${prefix}onboarding/${slot}.webp`,
    `${prefix}onboarding/${slot}.png`,
    `${prefix}onboarding/${slot}.jpg`,
    heroMain,
  ];
  const [attempt, setAttempt] = useState(0);
  const index = Math.min(attempt, sources.length - 1);
  return (
    <div className="wizard__art">
      <img
        key={`${slot}-${index}`}
        src={sources[index]}
        alt={alt}
        draggable={false}
        onError={() => setAttempt((a) => Math.min(a + 1, sources.length - 1))}
      />
      <div className="wizard__art-glow" aria-hidden="true" />
    </div>
  );
}

function providerNameFor(conn: ConnectionEntry): string {
  const templateUrl = conn.templateId ? templateById(conn.templateId) : null;
  if (templateUrl) return templateUrl.label;
  return KIND_LABELS[conn.kind] ?? "Connection";
}

function connectionDetail(conn: ConnectionEntry): string {
  const provider = providerNameFor(conn);
  const model = conn.model?.trim();
  if (model) return `${provider} · ${model}`;
  const host = (() => {
    try {
      const parsed = new URL(conn.url);
      return parsed.host;
    } catch {
      return "";
    }
  })();
  return host ? `${provider} · ${host}` : provider;
}

export function CrewOnboardingWizard({
  crewName,
  displayName,
  channels = [],
  onComplete,
  onSkip,
  onOpenConnections,
  suspended = false,
}: Props) {
  const [step, setStep] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const previousFocusRef = useRef<Element | null>(null);

  // Read fresh device state each time the wizard mounts (first run, replay,
  // or returning from Settings) — never cached across opens.
  const connections = loadConnections();
  const enabledConnections = connections.filter(isConnectionEnabled);
  const disabledConnections = connections.filter((c) => !isConnectionEnabled(c));
  const orderedConnections = [...enabledConnections, ...disabledConnections];
  const codeRooms = channels.filter((c) => c.mode === "code");
  const roomCount = channels.length;

  const providers = ONBOARDING_PROVIDER_IDS.map((id) => templateById(id)).filter(
    (t): t is NonNullable<typeof t> => t !== null,
  );

  function providerState(templateId: string) {
    const matching = connections.filter((c) => c.templateId === templateId);
    const enabled = matching.find(isConnectionEnabled);
    const disabled = matching.find((c) => !isConnectionEnabled(c));
    if (enabled) {
      return {
        status: "connected" as const,
        label: "Connected",
        connection: enabled,
      };
    }
    if (disabled) {
      return {
        status: "disabled" as const,
        label: "Configured (off)",
        connection: disabled,
      };
    }
    return { status: "none" as const, label: "Add in Connections", connection: null };
  }

  // Remember + restore focus around the modal.
  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    return () => {
      const prev = previousFocusRef.current;
      if (prev instanceof HTMLElement && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    };
  }, []);

  // Move focus to the current step heading for screen readers.
  useEffect(() => {
    if (suspended) return;
    titleRef.current?.focus({ preventScroll: true });
  }, [step, suspended]);

  // Escape skips/closes; Tab stays inside the dialog.
  useEffect(() => {
    if (suspended) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onSkip();
        return;
      }
      if (e.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          "a[href]:not([tabindex='-1']), button:not(:disabled):not([tabindex='-1']), input:not(:disabled):not([tabindex='-1']), select:not(:disabled):not([tabindex='-1']), textarea:not(:disabled):not([tabindex='-1']), [tabindex]:not([tabindex='-1'])",
        ),
      );
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || active === dialog || !dialog.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onSkip, suspended]);

  const next = useCallback(() => {
    setStep((s) => Math.min(s + 1, STEP_COUNT - 1));
  }, []);
  const back = useCallback(() => {
    setStep((s) => Math.max(s - 1, 0));
  }, []);

  const artForStep: Record<number, { slot: ArtSlot; alt: string }> = {
    0: {
      slot: "welcome",
      alt: "A crow welcoming you to your private crew room",
    },
    1: {
      slot: "welcome",
      alt: "Crew members chatting and hanging out in rooms",
    },
    2: {
      slot: "ai",
      alt: "A crow wiring up local and cloud AI connections",
    },
    3: {
      slot: "build",
      alt: "A crow building and sharing a project in a build room",
    },
    4: {
      slot: "welcome",
      alt: "The crew settled in together",
    },
  };
  const art = artForStep[step] ?? artForStep[0]!;

  let body: ReactNode;
  if (step === 0) {
    body = (
      <>
        <p className="wizard__eyebrow">Private rooms for your small crew</p>
        <h2 className="wizard__title" id="wizard-title" ref={titleRef} tabIndex={-1}>
          Welcome to CrewCrows
        </h2>
        <p className="wizard__lead">
          {displayName ? `Hi ${displayName} — ` : ""}
          <strong>{crewName}</strong> is your crew&rsquo;s own space. Chat and
          voice first, with your data kept on this device.
        </p>
        <div className="wizard__points">
          <div className="wizard__point">
            <span className="wizard__point-icon" aria-hidden="true">💬</span>
            <div>
              <strong>Chat &amp; voice first</strong>
              <span>Jump into a room without turning on mic or camera.</span>
            </div>
          </div>
          <div className="wizard__point">
            <span className="wizard__point-icon" aria-hidden="true">🔒</span>
            <div>
              <strong>Local &amp; quiet</strong>
              <span>No accounts, no analytics — everything saves on this device.</span>
            </div>
          </div>
          <div className="wizard__point">
            <span className="wizard__point-icon" aria-hidden="true">🎛️</span>
            <div>
              <strong>You control the media</strong>
              <span>Mic and camera stay off until you enable them.</span>
            </div>
          </div>
          <div className="wizard__point">
            <span className="wizard__point-icon" aria-hidden="true">🔑</span>
            <div>
              <strong>Invite codes are the key</strong>
              <span>Treat them like passwords and share only in DMs.</span>
            </div>
          </div>
        </div>
      </>
    );
  } else if (step === 1) {
    body = (
      <>
        <p className="wizard__eyebrow">Rooms, agents &amp; trust</p>
        <h2 className="wizard__title" id="wizard-title" ref={titleRef} tabIndex={-1}>
          How a crew works
        </h2>
        <p className="wizard__lead">
          {roomCount > 0
            ? `${crewName} has ${roomCount} ${roomCount === 1 ? "room" : "rooms"} — pick one and dive in.`
            : "A crew is a small set of rooms and the people you invite."}
        </p>
        <div className="wizard__cards">
          <div className="wizard__card">
            <span className="wizard__card-icon" aria-hidden="true">💬</span>
            <strong>Chat first</strong>
            <span>Every room has chat, so you can join and say hi before going live.</span>
          </div>
          <div className="wizard__card">
            <span className="wizard__card-icon" aria-hidden="true">🎙️</span>
            <strong>Voice &amp; stage</strong>
            <span>Video/voice rooms let you turn on mic or cam, share screen, or pop out the stage.</span>
          </div>
          <div className="wizard__card">
            <span className="wizard__card-icon" aria-hidden="true">🔨</span>
            <strong>Build rooms</strong>
            <span>Code rooms pair a shared repo with build previews and optional AI helpers.</span>
          </div>
        </div>
        <div className="wizard__note">
          <strong>Shared agents run on the owner&rsquo;s device.</strong> Nothing
          executes on someone else&rsquo;s machine unless they share it. Like any
          call, peer-to-peer WebRTC can expose IP addresses to the small trusted
          group in the room — invite only people you trust.
        </div>
      </>
    );
  } else if (step === 2) {
    const hasConnections = connections.length > 0;
    body = (
      <>
        <p className="wizard__eyebrow">Bring your own AI — optional</p>
        <h2 className="wizard__title" id="wizard-title" ref={titleRef} tabIndex={-1}>
          Connect your AI (optional)
        </h2>
        <p className="wizard__lead">
          Use local models, cloud LLMs, MCP tools, image generators or voices.
          CrewCrows works fine without any — add what you like.
        </p>

        {hasConnections ? (
          <div className="wizard__configured">
            <div className="wizard__configured-head">
              <span>On this device</span>
              <span className="wizard__configured-count">
                {enabledConnections.length} connected
              </span>
            </div>
            <ul className="wizard__conn-list">
              {orderedConnections.map((conn) => {
                const connected = isConnectionEnabled(conn);
                return (
                  <li
                    key={conn.id}
                    className={`wizard__conn${connected ? " wizard__conn--connected" : ""}`}
                    data-status={connected ? "connected" : "disabled"}
                  >
                    <div className="wizard__conn-text">
                      <strong className="wizard__conn-name">{conn.name}</strong>
                      <span className="wizard__conn-meta">
                        {connectionDetail(conn)}
                      </span>
                    </div>
                    <span
                      className={`wizard__pill wizard__pill--${connected ? "connected" : "disabled"}`}
                    >
                      {connected ? "Connected" : "Configured (off)"}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <div className="wizard__empty">
            No connections saved yet — optional. Pick a provider anytime in
            Settings &rarr; Connections.
          </div>
        )}

        <div className="wizard__provider-grid" aria-label="Connection providers">
          {providers.map((t) => {
            const state = providerState(t.id);
            return (
              <button
                key={t.id}
                type="button"
                className={`wizard__provider wizard__provider--${state.status}`}
                data-provider={t.id}
                data-status={state.status}
                title={`${t.summary} — ${state.label}`}
                onClick={onOpenConnections}
              >
                <span className="wizard__provider-top">
                  <span className="wizard__provider-name">{t.label}</span>
                  <span className="wizard__provider-group">
                    {PROVIDER_GROUP_LABELS[t.group] ?? t.group}
                  </span>
                </span>
                <span
                  className={`wizard__pill wizard__pill--${state.status}`}
                >
                  {state.label}
                </span>
              </button>
            );
          })}
        </div>

        <div className="wizard__ai-actions">
          <button
            type="button"
            className="btn btn--primary wizard__connections-btn"
            onClick={onOpenConnections}
          >
            {enabledConnections.length > 0
              ? "Open Connections"
              : "Set up in Connections"}
          </button>
          <span className="wizard__hint">
            Keys stay sealed on this device and never go into invites or exports.
          </span>
        </div>
      </>
    );
  } else if (step === 3) {
    body = (
      <>
        <p className="wizard__eyebrow">Optional repo per code room</p>
        <h2 className="wizard__title" id="wizard-title" ref={titleRef} tabIndex={-1}>
          Build rooms &amp; collaborating
        </h2>
        <p className="wizard__lead">
          {codeRooms.length > 0
            ? `Your crew already has ${codeRooms.map((r) => r.name).join(", ")} — open a build room to bind a repo.`
            : "Any GitHub or git repo can live in a build room. Chat and voice work without one."}
        </p>
        <div className="wizard__cards wizard__cards--two">
          <div className="wizard__card">
            <span className="wizard__card-icon" aria-hidden="true">🌿</span>
            <strong>Any repo, optional</strong>
            <span>Members can join a build room for chat and audio without cloning anything.</span>
          </div>
          <div className="wizard__card">
            <span className="wizard__card-icon" aria-hidden="true">🔐</span>
            <strong>Your git, your SSH</strong>
            <span>Clone and bind on each device with your own git/SSH — CrewCrows stores no git credentials.</span>
          </div>
          <div className="wizard__card">
            <span className="wizard__card-icon" aria-hidden="true">🤖</span>
            <strong>AI repo tools opt-in</strong>
            <span>The owner decides per device whether agents may read or write the bound repo.</span>
          </div>
          <div className="wizard__card">
            <span className="wizard__card-icon" aria-hidden="true">🚀</span>
            <strong>Build, publish &amp; land</strong>
            <span>Share builds as hotload cards with the crew, and land changes through verified git checks.</span>
          </div>
        </div>
        <div className="wizard__note">
          <strong>Build rooms are for collaborating, not storing secrets.</strong>{" "}
          Keep private keys and tokens out of the repo and chat.
        </div>
      </>
    );
  } else {
    body = (
      <>
        <p className="wizard__eyebrow">Tour complete</p>
        <h2 className="wizard__title" id="wizard-title" ref={titleRef} tabIndex={-1}>
          You&rsquo;re set
        </h2>
        <p className="wizard__lead">
          That&rsquo;s the tour. <strong>{crewName}</strong> is ready when you
          are — you can replay this tour anytime from Settings.
        </p>
        <ul className="wizard__checklist">
          <li>
            <span className="wizard__check" aria-hidden="true">✓</span>
            <div>
              <strong>Open General and say hi</strong>
              <span>Chat is always on; no mic or camera needed.</span>
            </div>
          </li>
          <li>
            <span className="wizard__check" aria-hidden="true">✓</span>
            <div>
              <strong>
                {enabledConnections.length > 0
                  ? `${enabledConnections.length} connection${enabledConnections.length === 1 ? "" : "s"} ready`
                  : "Add connections anytime"}
              </strong>
              <span>
                {enabledConnections.length > 0
                  ? "Manage or add more in Settings → Connections."
                  : "Settings → Connections has local, cloud, MCP, image and speech providers."}
              </span>
            </div>
          </li>
          <li>
            <span className="wizard__check" aria-hidden="true">✓</span>
            <div>
              <strong>Create a build room or invite a friend</strong>
              <span>Invite codes are passwords — share them in DMs only.</span>
            </div>
          </li>
        </ul>
      </>
    );
  }

  const isLast = step === STEP_COUNT - 1;

  // Hidden while another overlay (Settings → Connections) sits above it;
  // staying mounted preserves the current step for when Settings closes.
  if (suspended) return null;

  return createPortal(
    <div className="wizard-overlay">
      <div
        ref={dialogRef}
        className="wizard"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wizard-title"
        tabIndex={-1}
      >
        <header className="wizard__head">
          <div className="wizard__brand">
            <img src={crowMark} alt="" width={24} height={24} aria-hidden="true" />
            <span>CrewCrows</span>
          </div>
          <div className="wizard__progress">
            <div className="wizard__dots" aria-hidden="true">
              {Array.from({ length: STEP_COUNT }, (_, i) => (
                <span
                  key={i}
                  className={`wizard__dot${
                    i === step
                      ? " wizard__dot--active"
                      : i < step
                        ? " wizard__dot--done"
                        : ""
                  }`}
                />
              ))}
            </div>
            <span className="wizard__step-count" aria-live="polite">
              Step {step + 1} of {STEP_COUNT}
            </span>
          </div>
          <button
            type="button"
            className="btn btn--ghost wizard__close"
            aria-label="Close welcome tour"
            onClick={onSkip}
          >
            ×
          </button>
        </header>

        <div className="wizard__body">
          <OnboardingArt key={art.slot + step} slot={art.slot} alt={art.alt} />
          <div className="wizard__content">{body}</div>
        </div>

        <footer className="wizard__foot">
          {!isLast ? (
            <button
              type="button"
              className="btn btn--ghost wizard__skip"
              onClick={onSkip}
            >
              Skip tour — I&rsquo;ll explore on my own
            </button>
          ) : (
            <span className="wizard__foot-spacer" aria-hidden="true" />
          )}
          <div className="wizard__nav">
            {step > 0 ? (
              <button
                type="button"
                className="btn btn--ghost wizard__back"
                onClick={back}
              >
                Back
              </button>
            ) : null}
            {isLast ? (
              <button
                type="button"
                className="btn btn--primary wizard__start"
                onClick={onComplete}
              >
                Get started
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--primary wizard__next"
                onClick={next}
              >
                Next
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
