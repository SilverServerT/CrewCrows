import { memo, useMemo } from "react";
import crowMark from "../assets/brand/crow-mark.webp";
import { aiImageLabel } from "../lib/aiImageLabel";
import type { ChatEntry } from "../lib/chatHistory";
import type { ChatRowState } from "../lib/chatRow";
import { isSafeLinkHref, shortenLinkText } from "../lib/links";
import { tokenizeMessage } from "../lib/pictureLink";
import { formatChatTime } from "../lib/timeFormat";
import { ChatPictureCard } from "./ChatPictureCard";
import { CrowAvatar } from "./CrowAvatar";

export type ChatLightboxImage = {
  src: string;
  name: string;
  prompt?: string;
  meta?: string;
};

/** Must keep one identity for the life of the panel, or memo has no effect. */
export type ChatRowActions = {
  openImage: (image: ChatLightboxImage) => void;
  imageLoaded: () => void;
  speak: (message: ChatEntry) => void;
};

type Props = ChatRowState & {
  message: ChatEntry;
  time24h: boolean;
  actions: ChatRowActions;
};

/**
 * One chat message. Memoized: typing and level meters re-render ChatPanel many
 * times a second. Anything a row shows must therefore arrive as a prop.
 */
export const ChatMessageRow = memo(function ChatMessageRow({
  message,
  time24h,
  speech,
  actions,
}: Props) {
  const chunks = useMemo(
    () => (message.text ? tokenizeMessage(message.text) : []),
    [message.text],
  );
  if (message.system) {
    return (
      <div className="chat__system" role="note">
        {message.text}
      </div>
    );
  }
  const speaking = speech === "speaking";
  // An AI from outside the app speaks under its own name, with its owner behind
  // it. The app's own agents are known by their @handle.
  const outsideAi = message.agent && !message.agent.handle ? message.agent : null;
  const speaker = outsideAi?.name ?? message.from;
  return (
    <div
      className={`chat__msg${message.self && !outsideAi ? " chat__msg--self" : ""}${
        speech === "off" ? "" : " chat__msg--speakable"
      }`}
    >
      <span className="chat__msg-head">
        <CrowAvatar name={speaker || "Peer"} size={24} />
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
        <span className="chat__from">{speaker}: </span>
        {message.via ? (
          <span
            className="chat__via"
            title={`You got this old message from ${message.via}, not from ${message.from}.`}
          >
            from {message.via}'s copy
          </span>
        ) : null}
      </span>
      {message.agent ? (
        <span
          className="chat__agent-meta"
          title={`Agent: ${message.agent.name}`}
        >
          {outsideAi ? `${message.from}'s AI` : `@${message.agent.handle}`}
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
                actions.openImage({
                  src: message.image,
                  name: message.imageName || "crew-image.jpg",
                  ...(message.aiImage?.prompt
                    ? { prompt: message.aiImage.prompt }
                    : {}),
                  ...(message.aiImage
                    ? {
                        meta: aiImageLabel(message.aiImage, message.from),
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
                onLoad={actions.imageLoaded}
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
                {aiImageLabel(message.aiImage, message.from)}
              </span>
              {message.aiImage.prompt ? (
                <span
                  className="chat__aigen-prompt"
                  title={message.aiImage.prompt}
                >
                  <b>Prompt:</b> {message.aiImage.prompt}
                </span>
              ) : null}
            </div>
            </div>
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
                actions.openImage({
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
                onLoad={actions.imageLoaded}
              />
            </button>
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
      {message.text ? (
        <span className="chat__text">
          {chunks.map((chunk, i) =>
            chunk.type === "picture" ? (
              <ChatPictureCard
                key={`${i}:${chunk.href}`}
                alt={chunk.alt}
                href={chunk.href}
                onImageLoad={actions.imageLoaded}
              />
            ) : chunk.type === "link" && isSafeLinkHref(chunk.href) ? (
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
      {speech !== "off" ? (
        <button
          type="button"
          className={`chat__speak${speaking ? " chat__speak--on" : ""}`}
          onClick={() => actions.speak(message)}
          title={
            speaking
              ? "Stop speaking"
              : "Speak message"
          }
          aria-label={
            speaking
              ? "Stop speaking message"
              : "Speak message"
          }
          aria-pressed={speaking}
        >
          {speaking ? "■" : "🔊"}
        </button>
      ) : null}
    </div>
  );
});
