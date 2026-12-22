import { memo } from "react";
import { avatarIndexForName } from "../lib/avatar";
import gamer from "../assets/brand/avatar-gamer.webp";
import cozy from "../assets/brand/avatar-cozy.webp";
import chef from "../assets/brand/avatar-chef.webp";
import artist from "../assets/brand/avatar-artist.webp";
import coder from "../assets/brand/avatar-coder.webp";
import musician from "../assets/brand/avatar-musician.webp";
import reader from "../assets/brand/avatar-reader.webp";
import skater from "../assets/brand/avatar-skater.webp";
import gardener from "../assets/brand/avatar-gardener.webp";
import explorer from "../assets/brand/avatar-explorer.webp";
import sleepy from "../assets/brand/avatar-sleepy.webp";
import bookworm from "../assets/brand/avatar-bookworm.webp";
import coffee from "../assets/brand/avatar-coffee.webp";
import chill from "../assets/brand/avatar-chill.webp";
import wizard from "../assets/brand/avatar-wizard.webp";
import pilot from "../assets/brand/avatar-pilot.webp";
import photographer from "../assets/brand/avatar-photographer.webp";
import detective from "../assets/brand/avatar-detective.webp";
import athlete from "../assets/brand/avatar-athlete.webp";
import mystic from "../assets/brand/avatar-mystic.webp";

// Order must match AVATAR_KEYS in src/lib/avatar.ts.
const AVATARS = [
  gamer,
  cozy,
  chef,
  artist,
  coder,
  musician,
  reader,
  skater,
  gardener,
  explorer,
  sleepy,
  bookworm,
  coffee,
  chill,
  wizard,
  pilot,
  photographer,
  detective,
  athlete,
  mystic,
] as const;

/** Random-but-stable crow profile picture for a display name. */
export const CrowAvatar = memo(function CrowAvatar({
  name,
  size = 26,
  offline = false,
  title,
}: {
  name: string;
  size?: number;
  offline?: boolean;
  title?: string;
}) {
  return (
    <span
      className="crow-avatar-frame"
      title={offline ? title : undefined}
      data-offline={offline ? "true" : undefined}
    >
      <img
        className={`crow-avatar${offline ? " crow-avatar--offline" : ""}`}
        src={AVATARS[avatarIndexForName(name)]}
        alt=""
        aria-hidden
        width={size}
        height={size}
        draggable={false}
      />
      {offline ? (
        <span className="crow-avatar-status-dot" aria-hidden="true" />
      ) : null}
    </span>
  );
});
