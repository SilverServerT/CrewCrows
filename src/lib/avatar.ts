/**
 * Profile-picture assignment: a display name deterministically hashes
 * to one of the crow avatars, so every client shows the same crow for
 * the same name — no accounts, storage, or protocol needed.
 *
 * Order must match PROFILE_NAMES in scripts/extract_brand_assets.py
 * and the image array in src/components/CrowAvatar.tsx.
 */
export const AVATAR_KEYS = [
  "gamer",
  "cozy",
  "chef",
  "artist",
  "coder",
  "musician",
  "reader",
  "skater",
  "gardener",
  "explorer",
  "sleepy",
  "bookworm",
  "coffee",
  "chill",
  "wizard",
  "pilot",
  "photographer",
  "detective",
  "athlete",
  "mystic",
] as const;

export function avatarIndexForName(name: string): number {
  const normalized = name.trim().toLowerCase();
  let hash = 5381;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = ((hash * 33) ^ normalized.charCodeAt(i)) >>> 0;
  }
  return hash % AVATAR_KEYS.length;
}
