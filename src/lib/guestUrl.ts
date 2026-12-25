import { buildVdoUrl, type BuildVdoUrlOptions } from "./vdo";

type Publish = {
  micEnabled: boolean;
  camEnabled: boolean;
  videoDevice: string | undefined;
};

/** Everything about the call page except what it publishes. */
export type GuestSettings = Omit<
  BuildVdoUrlOptions,
  keyof Publish | "startMuted" | "receiverScale" | "screenshare" | "groupJoin"
>;

/**
 * The address of your own call page. Mic and camera are always said out loud,
 * because the builder turns them on by default, and the page always starts
 * muted: the app unmutes it after the join. Any change in the address reloads
 * the call.
 */
export function guestUrl(
  settings: GuestSettings,
  { micEnabled, camEnabled, videoDevice }: Publish,
  { popped = false }: { popped?: boolean } = {},
): string {
  return buildVdoUrl({
    ...settings,
    micEnabled,
    camEnabled,
    videoDevice,
    startMuted: true,
    // The pop-out is big enough for the full picture.
    ...(popped ? { receiverScale: 100 } : {}),
  });
}
