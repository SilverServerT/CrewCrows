/**
 * Which guest page may report "Connected". A page reloaded in place keeps
 * running, and sending, until the new one arrives; its messages look the
 * same because the frame is the same.
 */
export function createGuestPage() {
  let frame: object | null = null;
  let url: string | null = null;
  let waiting = false;
  let joined = false;
  // Only a join after a joined page is known to come from the new page.
  let joinIsNew = false;
  let joinedEarly = false;

  return {
    /** The frame and address on screen now. True when a new page is due. */
    show(nextFrame: object | null, nextUrl: string | null): boolean {
      const sameFrame = nextFrame !== null && nextFrame === frame;
      const changed = url !== null && nextUrl !== url;
      if (sameFrame && !changed) return false;
      waiting = sameFrame && url !== null;
      joinIsNew = joined;
      joined = false;
      joinedEarly = false;
      frame = nextFrame;
      url = nextUrl;
      return changed;
    },
    /** A sign of a joined guest. True when it counts. */
    signal(isJoin: boolean): boolean {
      if (waiting) {
        if (isJoin && joinIsNew) joinedEarly = true;
        return false;
      }
      joined = true;
      return true;
    },
    /** The frame's load event. True when a join was already reported. */
    load(): boolean {
      if (!waiting) return false;
      waiting = false;
      joined = joinedEarly;
      return joinedEarly;
    },
  };
}
