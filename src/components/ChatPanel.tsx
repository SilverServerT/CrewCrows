import { useEffect, useRef, useState, type FormEvent } from "react";

export type ChatEntry = {
  id: number;
  text: string;
  from: string;
  self: boolean;
  time: number;
};

type Props = {
  channelName: string | null;
  messages: ChatEntry[];
  onSend: (text: string) => void;
};

export function ChatPanel({ channelName, messages, onSend }: Props) {
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !channelName) return;
    onSend(text);
    setDraft("");
  }

  return (
    <section className="chat" aria-label="Chat">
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
            <p
              key={message.id}
              className={`chat__msg${message.self ? " chat__msg--self" : ""}`}
            >
              <span className="chat__from">{message.from}: </span>
              {message.text}
            </p>
          ))
        )}
      </div>
      <form className="chat__form" onSubmit={onSubmit}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={channelName ? "Message…" : "Join a channel first"}
          disabled={!channelName}
          aria-label="Chat message"
        />
        <button
          type="submit"
          className="btn btn--primary chat__send"
          disabled={!channelName || !draft.trim()}
        >
          Send
        </button>
      </form>
    </section>
  );
}
