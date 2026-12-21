import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { fileToChatImage } from "../lib/image";

export type ChatEntry = {
  id: number;
  text: string;
  from: string;
  self: boolean;
  time: number;
  image?: string;
  imageName?: string;
};

type Props = {
  channelName: string | null;
  messages: ChatEntry[];
  onSend: (text: string) => void;
  onSendImage: (dataUrl: string, name: string) => void;
};

export function ChatPanel({ channelName, messages, onSend, onSendImage }: Props) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; name: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  function sendDraft() {
    const text = draft.trim();
    if (!text || !channelName) return;
    onSend(text);
    setDraft("");
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    sendDraft();
  }

  async function handleImageFile(file: File | undefined) {
    if (!file || !channelName) return;
    setBusy(true);
    setError(null);
    try {
      const dataUrl = await fileToChatImage(file);
      onSendImage(dataUrl, file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send that image.");
    } finally {
      setBusy(false);
    }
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

  return (
    <section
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
      <div className="chat__messages" ref={scrollRef}>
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
              {message.text ? <span>{message.text}</span> : null}
            </div>
          ))
        )}
      </div>
      {error ? (
        <p className="chat__error" role="alert">
          {error}
        </p>
      ) : null}
      <form className="chat__form" onSubmit={onSubmit} onPaste={onPaste}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              sendDraft();
            }
          }}
          placeholder={channelName ? "Message…" : "Join a channel first"}
          disabled={!channelName}
          aria-label="Chat message"
        />
        <button
          type="button"
          className="btn btn--ghost chat__imgpick"
          disabled={!channelName || busy}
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
          disabled={!channelName || !draft.trim()}
        >
          Send
        </button>
      </form>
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
