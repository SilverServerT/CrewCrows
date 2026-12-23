import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { fileToChatImage } from "../lib/image";
import { insertAtCursor } from "../lib/insertText";
import {
  isSafeLinkHref,
  shortenLinkText,
  tokenizeMessageLinks,
  type MessageChunk,
} from "../lib/links";
import {
  findMentionToken,
  rankMentionCandidates,
  replaceMention,
} from "../lib/mentions";
import { formatChatTime } from "../lib/timeFormat";
import crowMark from "../assets/brand/crow-mark.webp";
import { hotBuildKey, shortBuildId } from "../lib/hotload";
import { CrowAvatar } from "./CrowAvatar";
import { CrowBadge } from "./CrowBadge";
import {
  ScreenSharePreview,
  type ScreenSharePreviewInfo,
} from "./ScreenSharePreview";

import type { ChatEntry } from "../lib/chatHistory";

export type { ChatEntry } from "../lib/chatHistory";

type Props = {
  channelName: string | null;
  /**
   * Stable per-channel identity (e.g. "<crewId>:<channelId>") used to reset
   * composer/scroll state on channel change. Display names can collide
   * between channels, so identity must not be the name. Falls back to
   * channelName when omitted.
   */
  channelKey?: string | null;
  messages: ChatEntry[];
  /** Display names currently in the channel (for @mention autocomplete). */
  mentionNames?: string[];
  /** 24-hour chat timestamps (default true); false switches to 12-hour. */
  time24h?: boolean;
  onChatWidthChange?: (width: number) => void;
  onChatWidthCommit?: (width: number) => void;
  typingLabel: string | null;
  onTyping?: () => void;
  onSend: (text: string) => void;
  onSendImage: (dataUrl: string, name: string) => void;
  /** Desktop-only consented screenshot flow; omitted in browser dev. */
  onShareScreen?: () => void;
  /** Owner-only local Gemini image generation; omitted in browser dev. */
  onGenerateImage?: (
    prompt: string,
    connectionId?: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  /** Enabled image connections with saved keys, read fresh when the bar opens. */
  getImageConnections?: () => Array<{ id: string; name: string }>;
  /** Preload local image models (e.g. ComfyUI) when the bar opens/selection changes. */
  onWarmImageConnections?: (connectionId?: string) => void;
  /** Owner-only local ElevenLabs speech; omitted in browser dev. */
  onSpeakMessage?: (
    messageId: number,
    text: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  /** Chat message currently being synthesized/played in-app. */
  speakingMessageId?: number | null;
  /** Last TTS error (shown inline near the composer). */
  ttsError?: string | null;
  /** Open a hotload card's build (starts/verifies the local replica). */
  onOpenHotBuild?: (entry: ChatEntry) => void;
  /** Sync state per hotload builder key (`from:topic`), e.g. "sync needed". */
  hotBuildState?: Record<string, string>;
  /** Compact live preview of the active channel screen share (own/remote). */
  screenSharePreview?: ScreenSharePreviewInfo | null;
  /** Open the screen share feed in its own bigger window. */
  onPopOutScreen?: (() => void) | null;
  /** Desktop-only image save via a single native Save dialog. */
  onDownloadImage?: (
    dataUrl: string,
    name: string,
  ) => Promise<{ ok: boolean; canceled?: boolean; error?: string }>;
  /** Desktop Build Room only: push an image into the bound git repo. */
  onPushImageToRepo?: (
    messageId: number,
    dataUrl: string,
    name: string,
  ) => Promise<{ ok: boolean; error?: string; path?: string; branch?: string }>;
};

async function blobToDataUrl(blob: Blob): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("Couldn't read image."));
    reader.readAsDataURL(blob);
  });
}

const EMOJIS = [
  "😀", "😁", "😂", "🤣", "😊", "😍", "😘", "😎",
  "🤔", "🤨", "😐", "😴", "😷", "🤯", "🥳", "😭",
  "😤", "😡", "👍", "👎", "👏", "🙌", "🙏", "💪",
  "🔥", "✨", "⭐", "💯", "🎉", "❤️", "💔", "💡",
  "🚀", "👀", "👋", "🫡", "🤝", "✅", "❌", "⚠️",
  "❓", "❗", "💬", "🎮", "🎵", "☕", "🍕", "🍺",
  "👌", "🤘", "🙂", "😉", "🙃", "😇", "🤠", "🥺",
];

export function ChatPanel({
  channelName,
  channelKey,
  messages,
  mentionNames,
  time24h = true,
  onChatWidthChange,
  onChatWidthCommit,
  typingLabel,
  onTyping,
  onSend,
  onSendImage,
  onShareScreen,
  onGenerateImage,
  getImageConnections,
  onWarmImageConnections,
  onSpeakMessage,
  speakingMessageId,
  ttsError,
  onOpenHotBuild,
  hotBuildState,
  screenSharePreview,
  onPopOutScreen,
  onDownloadImage,
  onPushImageToRepo,
}: Props) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [genPrompt, setGenPrompt] = useState("");
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [genConns, setGenConns] = useState<Array<{ id: string; name: string }>>([]);
  const [genConnId, setGenConnId] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [lightbox, setLightbox] = useState<{
    src: string;
    name: string;
    prompt?: string;
    meta?: string;
  } | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [dismissedMention, setDismissedMention] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messagesInnerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const [showPlus, setShowPlus] = useState(false);
  const downloadBusyRef = useRef(false);
  const [pushingImageId, setPushingImageId] = useState<number | null>(null);

  const atBottomRef = useRef(true);
  const prevChannelRef = useRef<string | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const [showJump, setShowJump] = useState(false);

  const channelIdentity = channelKey ?? channelName;
  const channelIdentityRef = useRef(channelIdentity);
  useEffect(() => {
    channelIdentityRef.current = channelIdentity;
  }, [channelIdentity]);
  const screenSharePreviewUrl = screenSharePreview?.url ?? null;

  // Lightbox: Escape closes; backdrop click already closes.
  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightbox(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  // Composer + menu: outside click / Escape closes it.
  useEffect(() => {
    if (!showPlus) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowPlus(false);
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && plusMenuRef.current?.contains(target)) return;
      setShowPlus(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [showPlus]);

  // Grow the message textarea with its content (Shift+Enter newlines).
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(120, Math.max(36, el.scrollHeight))}px`;
  }, [draft]);

  // A resize drag registers window listeners outside React's lifecycle;
  // never leave them (or a pending commit) behind on unmount.
  useEffect(
    () => () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    },
    [],
  );

  // Scroll pinning helper: re-pin after layout settles (images decode
  // after the message effect runs, so a text-only scroll misses the last
  // image row and leaves it below the fold after reopening a channel).
  const pinBottomNow = (force = false) => {
    const el = scrollRef.current;
    if (!el) return;
    if (!force && !atBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  };

  const pinBottomSoon = (force = false) => {
    pinBottomNow(force);
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => pinBottomNow(force));
    }
  };

  // Content height changes after paint (lazy images, image-replace swaps,
  // web fonts, image cards) — keep the view pinned when it was at bottom.
  // ResizeObserver runs even when rAF is throttled by an occluded window.
  useLayoutEffect(() => {
    const inner = messagesInnerRef.current;
    if (!inner || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current) pinBottomNow(true);
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  // Follow new messages only while pinned to the bottom; when the user
  // has scrolled up, show a jump-to-latest pill instead of yanking them.
  // On a channel change, also drop channel-scoped composer state (draft,
  // error, lightbox, emoji picker): carrying a draft into the new channel
  // would send it to the wrong room.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prevChannelRef.current !== channelIdentity) {
      prevChannelRef.current = channelIdentity;
      atBottomRef.current = true;
      setShowJump(false);
      setCursor(null);
      setMentionIndex(0);
      setDismissedMention(null);
      setDraft("");
      setError(null);
      setLightbox(null);
      setShowEmoji(false);
      setDragOver(false);
      setGenOpen(false);
      setGenPrompt("");
      setGenError(null);
      pinBottomNow(true);
      pinBottomSoon(true);
      return;
    }
    if (atBottomRef.current) {
      pinBottomNow(true);
      pinBottomSoon(true);
    } else {
      setShowJump(true);
    }
  }, [messages, channelIdentity]);

  // The screen preview sits above the message list and shrinks the
  // available scroll area when it appears/changes. Re-pin only when the
  // user was already at the bottom; preserve their position if scrolled up.
  useEffect(() => {
    if (atBottomRef.current) pinBottomSoon(true);
  }, [screenSharePreviewUrl]);

  function onListScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    atBottomRef.current = atBottom;
    // Keep a jump-to-latest control available whenever the user is scrolled
    // away from the bottom, even if no new message has arrived yet.
    setShowJump(!atBottom);
  }

  function jumpToLatest() {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = true;
    setShowJump(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    pinBottomNow(true);
    pinBottomSoon(true);
  }

  const canChat = Boolean(channelName);

  function sendDraft() {
    const text = draft.trim();
    if (!text || !canChat) return;
    atBottomRef.current = true;
    setShowJump(false);
    onSend(text);
    setDraft("");
  }

  function onResizePointerDown(e: React.PointerEvent) {
    e.preventDefault();
    // Finish any previous drag's listeners first (e.g. its pointerup was
    // missed); normally the up/cancel handler already cleared the ref.
    resizeCleanupRef.current?.();
    const target = e.currentTarget as HTMLElement;
    // Capture so moves over the cross-origin stage iframe still reach us.
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture unavailable — window listeners still get moves outside the iframe.
    }
    const startX = e.clientX;
    const startW = panelRef.current?.getBoundingClientRect().width ?? 300;
    let lastW = startW;
    let done = false;
    const teardown = (commit: boolean) => {
      if (done) return;
      done = true;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      resizeCleanupRef.current = null;
      try {
        if (target.hasPointerCapture?.(e.pointerId)) {
          target.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Capture already released (pointerup/cancel auto-release).
      }
      // pointercancel commits too: moves already applied the live width,
      // so persisting it keeps storage in sync with what is on screen.
      // Unmount teardown passes commit=false (parent is going away).
      if (commit) onChatWidthCommit?.(lastW);
    };
    const move = (ev: PointerEvent) => {
      lastW = Math.round(
        Math.min(560, Math.max(180, startW + (ev.clientX - startX))),
      );
      onChatWidthChange?.(lastW);
    };
    const finish = () => teardown(true);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    resizeCleanupRef.current = () => teardown(false);
  }

  function onDraftChange(e: ChangeEvent<HTMLTextAreaElement>) {
    setDraft(e.target.value);
    setCursor(e.target.selectionStart);
    onTyping?.();
    setShowEmoji(false);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    sendDraft();
  }

  async function handleImageFile(file: File | undefined) {
    if (!file || !canChat) return;
    const identityAtStart = channelIdentity;
    setBusy(true);
    setError(null);
    try {
      const dataUrl = await fileToChatImage(file);
      // The channel may have switched while the file was processing; the
      // captured onSendImage targets the old channel, so sending now
      // would write this image (and the new channel's history list) into
      // the wrong channel. Drop it instead.
      if (channelIdentityRef.current !== identityAtStart) return;
      atBottomRef.current = true;
      setShowJump(false);
      onSendImage(dataUrl, file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send that image.");
    } finally {
      setBusy(false);
    }
  }

  async function submitGenerate() {
    if (!onGenerateImage || !canChat || genBusy) return;
    const prompt = genPrompt.trim();
    if (!prompt) return;
    const identityAtStart = channelIdentity;
    setGenBusy(true);
    setGenError(null);
    try {
      const result = await onGenerateImage(prompt, genConnId || undefined);
      // The channel may have switched while generating; drop the result
      // so it cannot touch the new channel's composer/preview state.
      if (channelIdentityRef.current !== identityAtStart) return;
      if (result.ok) {
        setGenPrompt("");
        setGenOpen(false);
      } else {
        setGenError(result.error || "Image generation failed.");
      }
    } catch {
      if (channelIdentityRef.current !== identityAtStart) return;
      setGenError("Image generation failed.");
    } finally {
      setGenBusy(false);
    }
  }

  function insertEmoji(emoji: string) {
    const input = inputRef.current;
    if (!input) {
      setDraft((d) => d + emoji);
      return;
    }
    const start = input.selectionStart ?? draft.length;
    const end = input.selectionEnd ?? draft.length;
    setDraft((d) => insertAtCursor(d, start, end, emoji));
    requestAnimationFrame(() => {
      input.focus();
      const pos = start + emoji.length;
      input.setSelectionRange(pos, pos);
    });
  }

  function onPaste(e: ClipboardEvent) {
    const file = e.clipboardData.files?.[0];
    if (file) {
      e.preventDefault();
      void handleImageFile(file);
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragOver(false);
    void handleImageFile(e.dataTransfer.files?.[0]);
  }

  // Tokenize once per message text; loudness re-renders must not redo this.
  const chunksById = useMemo(() => {
    const map = new Map<number, MessageChunk[]>();
    for (const m of messages) {
      if (m.text) map.set(m.id, tokenizeMessageLinks(m.text));
    }
    return map;
  }, [messages]);

  // @mention autocomplete: candidates are current peers plus anyone who
  // has spoken in this channel's history (excluding our own messages).
  const mentionCandidates = useMemo(() => {
    const byLower = new Map<string, string>();
    const add = (name: string | null | undefined) => {
      const trimmed = name?.trim();
      if (!trimmed || trimmed === "Peer") return;
      const key = trimmed.toLowerCase();
      if (!byLower.has(key)) byLower.set(key, trimmed);
    };
    for (const name of mentionNames ?? []) add(name);
    // Add human speakers from history only. AI/agent rows (new-style with
    // `agent` meta, legacy "Agent via Owner" senders, or bridge "[Qn
    // answered]" bot rows) are not people and would duplicate agent handles
    // in the autocomplete (e.g. "Cloudflare Workers AI via SilverServerT"
    // next to `cloudflare-workers-ai`).
    for (const message of messages) {
      if (message.self || message.agent || message.system) continue;
      const from = message.from?.trim();
      if (!from) continue;
      if (/\bvia\b/i.test(from)) continue;
      if (/^\[\s*Q\d+/i.test(message.text ?? "")) continue;
      add(from);
    }
    return [...byLower.values()];
  }, [mentionNames, messages]);

  const mentionToken =
    cursor !== null ? findMentionToken(draft, cursor) : null;
  const mentionSuggestions = mentionToken
    ? rankMentionCandidates(mentionCandidates, mentionToken.query)
    : [];
  const mentionSig = mentionToken
    ? `${mentionToken.start}:${mentionToken.query}`
    : null;
  const showMentions = Boolean(
    mentionToken &&
      mentionSuggestions.length > 0 &&
      dismissedMention !== mentionSig,
  );
  const activeMentionIndex =
    mentionSuggestions.length > 0
      ? Math.min(mentionIndex, mentionSuggestions.length - 1)
      : 0;

  // Reset the highlighted suggestion whenever the token changes
  // (adjust-state-during-render pattern; no effect needed).
  const [prevMentionSig, setPrevMentionSig] = useState(mentionSig);
  if (mentionSig !== prevMentionSig) {
    setPrevMentionSig(mentionSig);
    setMentionIndex(0);
  }

  function acceptMention(name: string) {
    if (!mentionToken || cursor === null) return;
    const next = replaceMention(draft, mentionToken, cursor, name);
    setDraft(next);
    setMentionIndex(0);
    setDismissedMention(null);
    onTyping?.();
    const pos = mentionToken.start + name.length + 2;
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(pos, pos);
      setCursor(pos);
    });
  }

  async function pushImageToRepo(message: ChatEntry) {
    if (!onPushImageToRepo || !message.image || pushingImageId !== null) return;
    setError(null);
    setPushingImageId(message.id);
    try {
      let dataUrl = message.image;
      if (!dataUrl.startsWith("data:")) {
        const blob = await (await fetch(dataUrl)).blob();
        dataUrl = await blobToDataUrl(blob);
      }
      const result = await onPushImageToRepo(
        message.id,
        dataUrl,
        message.imageName || "crew-image.jpg",
      );
      if (!result.ok) {
        setError(result.error || "Couldn't push image to repo.");
      }
    } catch {
      setError("Couldn't push image to repo.");
    } finally {
      setPushingImageId(null);
    }
  }

  function imagePushButton(message: ChatEntry) {
    if (!onPushImageToRepo || !message.image) return null;
    const busy = pushingImageId === message.id;
    return (
      <button
        type="button"
        className={`chat__imgpush${busy ? " chat__imgpush--busy" : ""}`}
        title="Push image to git repo"
        aria-label="Push image to git repo"
        disabled={pushingImageId !== null}
        onClick={(e) => {
          e.stopPropagation();
          void pushImageToRepo(message);
        }}
      >
        {busy ? "…" : "⇧"}
      </button>
    );
  }

  return (
    <section
      ref={panelRef}
      className={`chat${dragOver ? " chat--dragover" : ""}`}
      aria-label="Chat"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      <h2 className="sidebar__label chat__title">
        Chat{channelName ? ` · ${channelName}` : ""}
      </h2>
      <ScreenSharePreview
        preview={screenSharePreview}
        onPopOutScreen={onPopOutScreen}
      />
      <div className="chat__messages" ref={scrollRef} onScroll={onListScroll}>
        {showJump ? (
          <button
            type="button"
            className="chat__jump"
            onClick={jumpToLatest}
          >
            ↓ Jump to latest
          </button>
        ) : null}
        <div className="chat__messages-inner" ref={messagesInnerRef}>
        {messages.length === 0 ? (
          <p className="chat__empty">
            {channelName ? "Say hello…" : "Join a channel to chat."}
          </p>
        ) : (
          messages.map((message) =>
            message.system ? (
              <div key={message.id} className="chat__system" role="note">
                {message.text}
              </div>
            ) : (
            <div
              key={message.id}
              className={`chat__msg${message.self ? " chat__msg--self" : ""}${
                onSpeakMessage &&
                message.text &&
                message.text.trim() &&
                !message.hotBuild
                  ? " chat__msg--speakable"
                  : ""
              }`}
            >
              <span className="chat__msg-head">
                <CrowAvatar name={message.from || "Peer"} size={24} />
                {message.agent ? (
                  <span className="chat__ai-badge" title="AI agent">
                    AI
                  </span>
                ) : null}
                {message.aiImage ? (
                  <span
                    className="chat__ai-badge chat__ai-badge--image"
                    title={
                      message.aiImage.prompt
                        ? `AI-generated image — prompt: ${message.aiImage.prompt}`
                        : "AI-generated image"
                    }
                  >
                    AI image
                  </span>
                ) : null}
                <span className="chat__time">
                  {formatChatTime(message.time, time24h)}
                </span>
                <span className="chat__from">{message.from}: </span>
              </span>
              {message.agent ? (
                <span
                  className="chat__agent-meta"
                  title={`Agent: ${message.agent.name}`}
                >
                  {message.agent.handle
                    ? `@${message.agent.handle}`
                    : message.agent.name}
                  {message.agent.model ? ` · ${message.agent.model}` : ""}
                </span>
              ) : null}
              {message.image ? (
                message.aiImage ? (
                  <div className="chat__media-row">
                  <div className="chat__media chat__media--aigen">
                    <div className="chat__aigen">
                    <button
                      type="button"
                      className="chat__imgbtn chat__aigen-media"
                      onClick={() =>
                        message.image &&
                        setLightbox({
                          src: message.image,
                          name: message.imageName || "crew-image.jpg",
                          ...(message.aiImage?.prompt
                            ? { prompt: message.aiImage.prompt }
                            : {}),
                          ...(message.aiImage
                            ? {
                                meta: `${message.aiImage.connection || "AI image"}${message.aiImage.model ? ` · ${message.aiImage.model}` : ""}`,
                              }
                            : {}),
                        })
                      }
                      title="View full size / download"
                    >
                      <img
                        className="chat__img chat__aigen-img"
                        src={message.image}
                        alt={
                          message.aiImage.prompt ||
                          message.imageName ||
                          "AI-generated image"
                        }
                        loading="lazy"
                        onLoad={() => pinBottomSoon()}
                      />
                      <span className="chat__aigen-open" aria-hidden="true">
                        ⤢
                      </span>
                    </button>
                    <div className="chat__aigen-foot">
                      <span
                        className="chat__aigen-provider"
                        title={
                          message.aiImage.prompt
                            ? `Prompt: ${message.aiImage.prompt}`
                            : "AI-generated image"
                        }
                      >
                        <span aria-hidden="true">✦</span>{" "}
                        {message.aiImage.connection || "AI image"}
                        {message.aiImage.model
                          ? ` · ${message.aiImage.model}`
                          : ""}
                      </span>
                      {message.aiImage.prompt ? (
                        <span
                          className="chat__aigen-prompt"
                          title={message.aiImage.prompt}
                        >
                          {message.aiImage.prompt}
                        </span>
                      ) : null}
                    </div>
                    </div>
                    {imagePushButton(message)}
                    <span
                      className="chat__media-chip chat__media-chip--ai"
                      title="AI image"
                    >
                      <img
                        className="chat__media-chip-mark"
                        src={crowMark}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                      />
                      <span>AI image</span>
                    </span>
                  </div>
                  </div>
                ) : (
                  <div className="chat__media-row">
                  <div className="chat__media">
                    <button
                      type="button"
                      className="chat__imgbtn"
                      onClick={() =>
                        message.image &&
                        setLightbox({
                          src: message.image,
                          name: message.imageName || "crew-image.jpg",
                        })
                      }
                      title="View full size / download"
                    >
                      <img
                        className="chat__img"
                        src={message.image}
                        alt={message.imageName || "Shared image"}
                        loading="lazy"
                        onLoad={() => pinBottomSoon()}
                      />
                    </button>
                    {imagePushButton(message)}
                    <span
                      className="chat__media-chip chat__media-chip--brand"
                      title="Shared via CrewCrows"
                    >
                      <img
                        className="chat__media-chip-mark"
                        src={crowMark}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                      />
                      <span>CrewCrows</span>
                    </span>
                  </div>
                  </div>
                )
              ) : null}
              {message.image && message.imageRepo ? (
                <span
                  className="chat__repo-pushed"
                  title={`Pushed to ${message.imageRepo.branch}${message.imageRepo.commit ? ` @ ${message.imageRepo.commit}` : ""}`}
                >
                  Git · {message.imageRepo.branch} · {message.imageRepo.path}
                </span>
              ) : null}
              {message.hotBuild ? (
                <span
                  className="chat__hotcard"
                  data-hot-from={message.hotBuild.from}
                  data-hot-topic={message.hotBuild.topic}
                  data-hot-build={message.hotBuild.buildId}
                >
                  <span>
                    {message.hotBuild.from} hotloaded a build
                    {message.hotBuild.title
                      ? ` — ${message.hotBuild.title}`
                      : ""}
                  </span>{" "}
                  <span className="chat__hotbuildid" title={message.hotBuild.buildId}>
                    build {shortBuildId(message.hotBuild.buildId)}
                  </span>
                  {hotBuildState?.[
                    hotBuildKey(message.hotBuild.from, message.hotBuild.topic)
                  ] ? (
                    <span className="chat__hotstate">
                      {
                        hotBuildState[
                          hotBuildKey(
                            message.hotBuild.from,
                            message.hotBuild.topic,
                          )
                        ]
                      }
                    </span>
                  ) : null}{" "}
                  <button
                    type="button"
                    className="btn btn--ghost chat__hotopen"
                    onClick={() => onOpenHotBuild?.(message)}
                  >
                    Open
                  </button>
                </span>
              ) : message.text ? (
                <span className="chat__text">
                  {(chunksById.get(message.id) ?? []).map((chunk, i) =>
                    chunk.type === "link" && isSafeLinkHref(chunk.href) ? (
                      <a
                        key={i}
                        className="chat__link"
                        href={chunk.href}
                        title={chunk.href}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {shortenLinkText(chunk.text)}
                      </a>
                    ) : (
                      <span key={i}>
                        {chunk.type === "link"
                          ? shortenLinkText(chunk.text)
                          : chunk.text}
                      </span>
                    ),
                  )}
                </span>
              ) : null}
              {onSpeakMessage &&
              message.text &&
              message.text.trim() &&
              !message.hotBuild ? (
                <button
                  type="button"
                  className={`chat__speak${
                    speakingMessageId === message.id
                      ? " chat__speak--on"
                      : ""
                  }`}
                  onClick={() =>
                    void onSpeakMessage(message.id, message.text)
                  }
                  title={
                    speakingMessageId === message.id
                      ? "Stop speaking"
                      : "Speak message"
                  }
                  aria-label={
                    speakingMessageId === message.id
                      ? "Stop speaking message"
                      : "Speak message"
                  }
                  aria-pressed={speakingMessageId === message.id}
                >
                  {speakingMessageId === message.id ? "■" : "🔊"}
                </button>
              ) : null}
            </div>
            ),
          )
        )}
        </div>
      </div>
      {error ? (
        <p className="chat__error" role="alert">
          {error}
        </p>
      ) : null}
      {ttsError ? (
        <p className="chat__error" role="alert">
          {ttsError}
        </p>
      ) : null}
      {typingLabel ? (
        <p className="chat__typing">
          <CrowBadge kind="typing" size={18} />
          <span>{typingLabel}</span>
        </p>
      ) : null}
      {onGenerateImage && genOpen ? (
        <form
          id="chat-image-gen"
          className={`chat__genpanel${genBusy ? " chat__genpanel--busy" : ""}`}
          aria-busy={genBusy}
          onSubmit={(e) => {
            e.preventDefault();
            void submitGenerate();
          }}
        >
          <div className="chat__genhead">
            <div className="chat__genheading">
              <span className="chat__genspark" aria-hidden="true">
                ✦
              </span>
              <div>
                <strong className="chat__gentitle">Generate an image</strong>
                <span className="chat__gensub">
                  Private · runs on this device with your saved key
                </span>
              </div>
            </div>
            <button
              type="button"
              className="chat__genclose"
              aria-label="Close image generation"
              title="Close"
              disabled={genBusy}
              onClick={() => {
                setGenOpen(false);
                setGenError(null);
              }}
            >
              ×
            </button>
          </div>
          <div className="chat__genprompt-wrap">
            <textarea
              className="chat__genprompt"
              value={genPrompt}
              onChange={(e) => setGenPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void submitGenerate();
                }
              }}
              placeholder="Describe the image you want… e.g. a cozy crow in headphones, warm studio light"
              aria-label="Image prompt"
              rows={2}
              disabled={genBusy || !canChat}
              maxLength={600}
              autoComplete="off"
              autoFocus
            />
            <span className="chat__gencount">
              {genPrompt.length}/600
            </span>
          </div>
          <div className="chat__genrow">
            <div className="chat__genprovider">
              {genConns.length > 0 ? (
                <>
                  <label htmlFor="chat-image-conn">Provider</label>
                  <select
                    id="chat-image-conn"
                    className="mic-select chat__genconn"
                    aria-label="Image provider"
                    value={genConnId}
                    onChange={(e) => {
                      setGenConnId(e.target.value);
                      onWarmImageConnections?.(e.target.value);
                    }}
                    disabled={genBusy}
                  >
                    {genConns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <span className="chat__gennoconn">
                  No image connection ready — add one in Settings →
                  Connections.
                </span>
              )}
            </div>
            <div className="chat__genactions">
              <button
                type="submit"
                className="btn btn--primary chat__genbtn"
                disabled={
                  genBusy ||
                  !canChat ||
                  !genPrompt.trim() ||
                  genConns.length === 0
                }
              >
                {genBusy ? "Generating…" : "✦ Generate"}
              </button>
              <button
                type="button"
                className="btn btn--ghost chat__genbtn"
                disabled={genBusy}
                onClick={() => {
                  setGenOpen(false);
                  setGenError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
          {genBusy ? (
            <div className="chat__genstatus" role="status">
              <span className="chat__genspinner" aria-hidden="true" />
              Generating with{" "}
              {genConns.find((c) => c.id === genConnId)?.name ||
                "your image connection"}{" "}
              — this can take a few seconds…
            </div>
          ) : null}
          {genError ? (
            <p className="chat__generror" role="alert">
              {genError}
            </p>
          ) : null}
          <div className="chat__genhint">
            Tip: Ctrl/⌘ + Enter generates · owner-only
          </div>
        </form>
      ) : null}
      <form className="chat__form" onSubmit={onSubmit} onPaste={onPaste}>
        {showEmoji ? (
          <div className="emoji-picker" role="dialog" aria-label="Emoji picker">
            {EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="emoji-btn"
                onClick={() => insertEmoji(emoji)}
              >
                {emoji}
              </button>
            ))}
          </div>
        ) : null}
        {showMentions && mentionToken ? (
          <div
            className="mention-suggestions"
            role="listbox"
            aria-label="Mention suggestions"
          >
            {mentionSuggestions.map((name, i) => (
              <button
                key={name}
                type="button"
                role="option"
                aria-selected={i === activeMentionIndex}
                className={`mention-suggestion${
                  i === activeMentionIndex ? " mention-suggestion--active" : ""
                }`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  acceptMention(name);
                }}
                onMouseEnter={() => setMentionIndex(i)}
              >
                <CrowAvatar name={name} size={22} />
                <span className="mention-suggestion__name">{name}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="chat__composer-row">
          <div className="chat__plus-wrap" ref={plusMenuRef}>
            <button
              type="button"
              className="chat__plus-btn"
              aria-label="Add attachment or share"
              aria-haspopup="menu"
              aria-expanded={showPlus}
              disabled={!canChat}
              onClick={() => {
                setShowEmoji(false);
                setShowPlus((v) => !v);
              }}
              title="Image, AI image or Share window"
            >
              +
            </button>
            {showPlus ? (
              <div className="chat__plus-menu" role="menu" aria-label="Add or share">
                <button
                  type="button"
                  role="menuitem"
                  className="chat__plus-item"
                  aria-label="Send an image"
                  disabled={!canChat || busy}
                  onClick={() => {
                    setShowPlus(false);
                    fileRef.current?.click();
                  }}
                >
                  <span aria-hidden="true">🖼</span>
                  <span>Image</span>
                </button>
                {onGenerateImage ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={`chat__plus-item${genOpen ? " chat__plus-item--active" : ""}`}
                    aria-label="Generate an AI image"
                    aria-expanded={genOpen}
                    aria-controls="chat-image-gen"
                    disabled={!canChat || busy || genBusy}
                    onClick={() => {
                      setShowPlus(false);
                      const next = !genOpen;
                      setGenOpen(next);
                      if (next) {
                        const conns = getImageConnections?.() ?? [];
                        setGenConns(conns);
                        const initial = conns.some((c) => c.id === genConnId)
                          ? genConnId
                          : (conns[0]?.id ?? "");
                        setGenConnId(initial);
                        onWarmImageConnections?.(initial);
                      }
                      setGenError(null);
                    }}
                  >
                    <span aria-hidden="true">✦</span>
                    <span>AI image</span>
                  </button>
                ) : null}
                {onShareScreen ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="chat__plus-item"
                    aria-label="Share window"
                    disabled={!canChat || busy}
                    onClick={() => {
                      setShowPlus(false);
                      onShareScreen();
                    }}
                  >
                    <span aria-hidden="true">▣</span>
                    <span>Share window</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="chat__input-wrap">
            <textarea
              ref={inputRef}
              className="chat__input"
              rows={1}
              value={draft}
              onFocus={() => setShowEmoji(false)}
              onChange={onDraftChange}
              onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
              onKeyDown={(e) => {
                if (showMentions && mentionSuggestions.length > 0) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setMentionIndex(
                      (i) => (i + 1) % mentionSuggestions.length,
                    );
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setMentionIndex(
                      (i) =>
                        (i - 1 + mentionSuggestions.length) %
                        mentionSuggestions.length,
                    );
                    return;
                  }
                  if (e.key === "Enter" || e.key === "Tab") {
                    e.preventDefault();
                    const name = mentionSuggestions[activeMentionIndex];
                    if (name) acceptMention(name);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setDismissedMention(mentionSig);
                    return;
                  }
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendDraft();
                }
              }}
              placeholder={canChat ? "Message…" : "Join a channel first"}
              disabled={!canChat}
              aria-label="Chat message"
            />
            <button
              type="button"
              className="chat__emoji-toggle"
              disabled={!canChat}
              onClick={() => setShowEmoji((v) => !v)}
              aria-expanded={showEmoji}
              aria-label="Insert emoji"
              title="Insert emoji"
            >
              <span aria-hidden="true">🙂</span>
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            aria-label="Choose an image"
            onChange={(e) => {
              void handleImageFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button
            type="submit"
            className="btn btn--primary chat__send"
            disabled={!canChat || !draft.trim()}
          >
            Send
          </button>
        </div>
      </form>
      <div
        className="chat__resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize chat"
        title="Drag to resize chat"
        onPointerDown={onResizePointerDown}
      />
      {lightbox ? (
        <div
          className="chat__lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Full-size image"
          onClick={() => setLightbox(null)}
        >
          <button
            type="button"
            className="chat__lightbox-close"
            aria-label="Close image"
            onClick={() => setLightbox(null)}
          >
            ✕
          </button>
          <figure className="chat__lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <img src={lightbox.src} alt={lightbox.prompt || "Shared image (full size)"} />
            <figcaption className="chat__lightbox-meta">
              {lightbox.prompt || lightbox.meta ? (
                <div className="chat__lightbox-info">
                  {lightbox.meta ? (
                    <span className="chat__aigen-provider">
                      <span aria-hidden="true">✦</span> {lightbox.meta}
                    </span>
                  ) : null}
                  {lightbox.prompt ? (
                    <p className="chat__lightbox-prompt">{lightbox.prompt}</p>
                  ) : null}
                </div>
              ) : null}
              <button
                type="button"
                className="btn btn--primary chat__download"
                onClick={async (e) => {
                  e.stopPropagation();
                  if (downloadBusyRef.current) return;
                  downloadBusyRef.current = true;
                  let url: string | null = null;
                  try {
                    if (onDownloadImage) {
                      let dataUrl = lightbox.src;
                      if (!dataUrl.startsWith("data:")) {
                        const blob = await (await fetch(lightbox.src)).blob();
                        dataUrl = await blobToDataUrl(blob);
                      }
                      const result = await onDownloadImage(
                        dataUrl,
                        lightbox.name,
                      );
                      if (!result.ok && !result.canceled) {
                        setError(result.error || "Couldn't save the image.");
                      }
                      return;
                    }
                    // Browser preview fallback (no native Save dialog).
                    try {
                      const blob = await (await fetch(lightbox.src)).blob();
                      url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = lightbox.name;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                    } catch {
                      // Fall back to the data URL directly.
                      const a = document.createElement("a");
                      a.href = lightbox.src;
                      a.download = lightbox.name;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                    }
                  } catch {
                    setError("Couldn't save the image.");
                  } finally {
                    downloadBusyRef.current = false;
                    // Revoke even if the click path threw after creating
                    // the URL (previously scheduled only on success).
                    if (url) {
                      const created = url;
                      window.setTimeout(
                        () => URL.revokeObjectURL(created),
                        4000,
                      );
                    }
                  }
                }}
              >
                Download
              </button>
            </figcaption>
          </figure>
        </div>
      ) : null}
    </section>
  );
}
