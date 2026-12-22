import {
  useEffect,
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
import { tokenizeMessageLinks, type MessageChunk } from "../lib/links";
import { CrowAvatar } from "./CrowAvatar";
import { CrowBadge } from "./CrowBadge";

import type { ChatEntry } from "../lib/chatHistory";

export type { ChatEntry } from "../lib/chatHistory";

type Props = {
  channelName: string | null;
  messages: ChatEntry[];
  onChatWidthChange?: (width: number) => void;
  onChatWidthCommit?: (width: number) => void;
  typingLabel: string | null;
  onTyping?: () => void;
  onSend: (text: string) => void;
  onSendImage: (dataUrl: string, name: string) => void;
};

const EMOJIS = [
  "😀", "😁", "😂", "🤣", "😊", "😍", "😘", "😎",
  "🤔", "🤨", "😐", "😴", "😷", "🤯", "🥳", "😭",
  "😤", "😡", "👍", "👎", "👏", "🙌", "🙏", "💪",
  "🔥", "✨", "⭐", "💯", "🎉", "❤️", "💔", "💡",
  "🚀", "👀", "👋", "🫡", "🤝", "✅", "❌", "⚠️",
  "❓", "❗", "💬", "🎮", "🎵", "☕", "🍕", "🍺",
  "👌", "🤘", "🙂", "😉", "🙃", "😇", "🤠", "🥺",
];

function formatChatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ChatPanel({
  channelName,
  messages,
  onChatWidthChange,
  onChatWidthCommit,
  typingLabel,
  onTyping,
  onSend,
  onSendImage,
}: Props) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; name: string } | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const atBottomRef = useRef(true);
  const prevChannelRef = useRef<string | null>(null);
  const [showJump, setShowJump] = useState(false);

  // Follow new messages only while pinned to the bottom; when the user
  // has scrolled up, show a jump-to-latest pill instead of yanking them.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prevChannelRef.current !== channelName) {
      prevChannelRef.current = channelName;
      atBottomRef.current = true;
      setShowJump(false);
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (atBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    } else {
      setShowJump(true);
    }
  }, [messages, channelName]);

  function onListScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    atBottomRef.current = atBottom;
    if (atBottom) setShowJump(false);
  }

  function jumpToLatest() {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = true;
    setShowJump(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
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
    // Capture so moves over the cross-origin stage iframe still reach us.
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture unavailable — window listeners still get moves outside the iframe.
    }
    const startX = e.clientX;
    const startW = panelRef.current?.getBoundingClientRect().width ?? 300;
    let lastW = startW;
    const move = (ev: PointerEvent) => {
      lastW = Math.round(
        Math.min(560, Math.max(180, startW + (ev.clientX - startX))),
      );
      onChatWidthChange?.(lastW);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      onChatWidthCommit?.(lastW);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function onDraftChange(e: ChangeEvent<HTMLInputElement>) {
    setDraft(e.target.value);
    onTyping?.();
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    sendDraft();
  }

  async function handleImageFile(file: File | undefined) {
    if (!file || !canChat) return;
    setBusy(true);
    setError(null);
    try {
      const dataUrl = await fileToChatImage(file);
      atBottomRef.current = true;
      setShowJump(false);
      onSendImage(dataUrl, file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send that image.");
    } finally {
      setBusy(false);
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
      <div className="chat__messages" ref={scrollRef} onScroll={onListScroll}>
        {showJump ? (
          <button
            type="button"
            className="chat__jump"
            onClick={jumpToLatest}
          >
            ↓ New messages
          </button>
        ) : null}
        {messages.length === 0 ? (
          <p className="chat__empty">
            {channelName ? "Say hello…" : "Join a channel to chat."}
          </p>
        ) : (
          messages.map((message) => (
            <div
              key={message.id}
              className={`chat__msg${message.self ? " chat__msg--self" : ""}`}
            >
              <CrowAvatar name={message.from || "Peer"} size={24} />
              <span className="chat__time">{formatChatTime(message.time)}</span>
              <span className="chat__from">{message.from}: </span>
              {message.image ? (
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
                  />
                </button>
              ) : null}
              {message.text ? (
                <span>
                  {(chunksById.get(message.id) ?? []).map((chunk, i) =>
                    chunk.type === "link" ? (
                      <a
                        key={i}
                        className="chat__link"
                        href={chunk.href}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {chunk.text}
                      </a>
                    ) : (
                      <span key={i}>{chunk.text}</span>
                    ),
                  )}
                </span>
              ) : null}
            </div>
          ))
        )}
      </div>
      {error ? (
        <p className="chat__error" role="alert">
          {error}
        </p>
      ) : null}
      {typingLabel ? (
        <p className="chat__typing">
          <CrowBadge kind="typing" size={18} />
          <span>{typingLabel}</span>
        </p>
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
        <div className="chat__input-wrap">
          <input
            ref={inputRef}
            value={draft}
            onFocus={() => setShowEmoji(false)}
            onChange={onDraftChange}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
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
        <button
          type="button"
          className="btn btn--ghost chat__imgpick"
          disabled={!canChat || busy}
          onClick={() => fileRef.current?.click()}
          title="Send an image (or paste / drag one here)"
        >
          {busy ? "…" : "Image"}
        </button>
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
          aria-label="Full-size image"
          onClick={() => setLightbox(null)}
        >
          <figure className="chat__lightbox-inner">
            <img src={lightbox.src} alt="Shared image (full size)" />
            <figcaption>
              <button
                type="button"
                className="btn btn--primary chat__download"
                onClick={async (e) => {
                  e.stopPropagation();
                  try {
                    const blob = await (await fetch(lightbox.src)).blob();
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = lightbox.name;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
                  } catch {
                    // Fall back to the data URL directly.
                    const a = document.createElement("a");
                    a.href = lightbox.src;
                    a.download = lightbox.name;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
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
