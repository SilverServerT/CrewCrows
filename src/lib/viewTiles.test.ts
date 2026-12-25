import { describe, expect, it } from "vitest";
import {
  DEFAULT_LAYOUT_PRESET,
  LAYOUT_PRESETS,
  loadLayoutPreset,
  saveLayoutPreset,
  screenShareLabel,
} from "./vdo";
import { TILE_ABSENT_GRACE_MS, TILE_SLOT_CAP, buildTileUrl, reconcileTileSlots, stackLayout, tileShouldMount, type TileSlot, buildScreenFeedUrl, isLostSlot } from "./viewTiles";

const peer = (streamID: string, label?: string) => ({ streamID, label });

function reconcile(
  prev: TileSlot[],
  over: Partial<Parameters<typeof reconcileTileSlots>[1]> = {},
): TileSlot[] {
  return reconcileTileSlots(prev, {
    peers: [],
    videoByStream: null,
    selfStreamID: null,
    selfLabel: "Me",
    selfVideoOn: false,
    now: 1000,
    ...over,
  });
}

describe("buildTileUrl", () => {
  it("uses the proven room+viewonly form, muted, scale-pinned", () => {
    const url = new URL(
      buildTileUrl({ room: "room42", password: "pw", streamID: "abc123", label: "Bob" }),
    );
    expect(url.origin).toBe("https://vdo.ninja");
    expect(url.searchParams.get("room")).toBe("room42");
    expect(url.searchParams.get("view")).toBe("abc123");
    expect(url.searchParams.get("password")).toBe("pw");
    expect(url.searchParams.has("viewonly")).toBe(true);
    expect(url.searchParams.has("cleanoutput")).toBe(true);
    expect(url.searchParams.has("showlabels")).toBe(true);
    // Tiles must stay silent: the hidden group guest is the only
    // audio path.
    expect(url.searchParams.get("volume")).toBe("0");
    expect(url.searchParams.has("videoonly")).toBe(true);
    expect(url.searchParams.get("scale")).toBe("60");
    // A view page ignores the room budget, so it needs its own limit.
    expect(url.searchParams.get("videobitrate")).toBe("400");
  });

  it("does not put the small camera limit on the large screen tile", () => {
    const url = new URL(
      buildTileUrl({
        room: "room42",
        password: "pw",
        streamID: "abc123",
        label: screenShareLabel("Bob"),
      }),
    );
    expect(url.searchParams.has("videobitrate")).toBe(false);
    expect(url.searchParams.get("scale")).toBe("60");
    expect(url.searchParams.get("volume")).toBe("0");
  });
});

describe("tiles layout preset", () => {
  it("is registered alongside stack/grid/row and persists", () => {
    expect(LAYOUT_PRESETS.map((p) => p.id)).toEqual([
      "stack",
      "grid",
      "row",
      "tiles",
    ]);
    // Default stays `stack` (tiles is opt-in until compared).
    expect(DEFAULT_LAYOUT_PRESET).toBe("stack");
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    saveLayoutPreset("tiles", storage);
    expect(loadLayoutPreset(storage)).toBe("tiles");
    saveLayoutPreset("bogus", storage);
    expect(loadLayoutPreset(storage)).toBe("stack");
  });
});

describe("reconcileTileSlots", () => {
  it("keeps Stack cameras in their crow rows when an earlier camera turns off", () => {
    expect(stackLayout([])).toBe(false);
    const peers = ["a", "b", "c", "d"].map((id) => peer(id, id));
    const videoByStream = { a: true, b: true, c: true, d: true };
    let slots: TileSlot[] = [];
    for (let count = 1; count <= 4; count++) {
      slots = reconcile(slots, { peers: peers.slice(0, count), videoByStream });
      const layout = stackLayout(slots);
      expect(Object.keys(layout)).toHaveLength(count);
      slots.forEach(({ streamID }, i) => {
        expect(layout && layout[streamID]).toMatchObject({
          x: 2, w: 96, h: 23.8, cover: true,
        });
        expect(layout && layout[streamID]).not.toHaveProperty("text");
        expect(layout && layout[streamID]!.y).toBeCloseTo([1.2, 25.9, 50.6, 75.3][i]!);
      });
    }
    const muted = reconcile(slots, { peers, videoByStream: { ...videoByStream, a: false } });
    expect(stackLayout(muted)).toEqual(stackLayout(slots));
    const rotated = reconcile(muted, {
      peers: [peer("new", "a"), ...peers.slice(1)],
      videoByStream: { ...videoByStream, new: true },
    });
    expect(stackLayout(rotated)).toMatchObject({
      new: { x: 2, w: 96, h: 23.8, cover: true },
      b: { x: 2, w: 96, h: 23.8, cover: true },
    });
  });

  it("appends video peers in peer order; audio-only peers get no slot", () => {
    const slots = reconcile([], {
      peers: [peer("s1", "A"), peer("s2", "B"), peer("s3", "C")],
      videoByStream: { s1: true, s2: false, s3: true },
      now: 1000,
    });
    expect(slots.map((s) => s.streamID)).toEqual(["s1", "s3"]);
    expect(slots.every((s) => s.videoOn && s.present)).toBe(true);
    expect(slots.every(tileShouldMount)).toBe(true);
  });

  it("does not append peers the director has not reported yet", () => {
    const slots = reconcile([], {
      peers: [peer("s1", "A")],
      videoByStream: null,
      now: 1000,
    });
    expect(slots).toEqual([]);
  });

  it("caps at TILE_SLOT_CAP video slots (5th publisher gets no tile)", () => {
    expect(TILE_SLOT_CAP).toBe(4);
    const peers = ["s1", "s2", "s3", "s4", "s5"].map((id) => peer(id, id));
    const videoByStream = Object.fromEntries(
      peers.map((p) => [p.streamID, true]),
    );
    const slots = reconcile([], { peers, videoByStream, now: 1000 });
    expect(slots.map((s) => s.streamID)).toEqual(["s1", "s2", "s3", "s4"]);
  });

  it("cam-off retains the slot in place and unmounts the tile", () => {
    const on = reconcile([], {
      peers: [peer("s1", "A"), peer("s2", "B"), peer("s3", "C")],
      videoByStream: { s1: true, s2: true, s3: true },
      now: 1000,
    });
    const off = reconcile(on, {
      peers: [peer("s1", "A"), peer("s2", "B"), peer("s3", "C")],
      videoByStream: { s1: true, s2: false, s3: true },
      now: 2000,
    });
    // Order unchanged; B's slot shows the crow band (no iframe).
    expect(off.map((s) => s.streamID)).toEqual(["s1", "s2", "s3"]);
    expect(off[1]).toMatchObject({ videoOn: false, present: true });
    expect(tileShouldMount(off[1]!)).toBe(false);
    expect(tileShouldMount(off[0]!)).toBe(true);
    expect(tileShouldMount(off[2]!)).toBe(true);
  });

  it("leave vacates after the grace window; later slots compact up", () => {
    const on = reconcile([], {
      peers: [peer("s1", "A"), peer("s2", "B"), peer("s3", "C")],
      videoByStream: { s1: true, s2: true, s3: true },
      now: 1000,
    });
    const gone = reconcile(on, {
      peers: [peer("s1", "A"), peer("s3", "C")],
      videoByStream: { s1: true, s3: true },
      now: 2000,
    });
    // Within grace: B's slot retained but not presenting.
    expect(gone.map((s) => s.streamID)).toEqual(["s1", "s2", "s3"]);
    expect(gone[1]).toMatchObject({ present: false });
    expect(tileShouldMount(gone[1]!)).toBe(false);

    const vacated = reconcile(gone, {
      peers: [peer("s1", "A"), peer("s3", "C")],
      videoByStream: { s1: true, s3: true },
      now: 2000 + TILE_ABSENT_GRACE_MS + 1,
    });
    expect(vacated.map((s) => s.streamID)).toEqual(["s1", "s3"]);
  });

  it("rejoin after vacating appends at the end", () => {
    const on = reconcile([], {
      peers: [peer("s1", "A"), peer("s2", "B"), peer("s3", "C"), peer("s4", "D")],
      videoByStream: { s1: true, s2: true, s3: true, s4: true },
      now: 1000,
    });
    const vacated = reconcile(on, {
      peers: [peer("s1", "A"), peer("s2", "B"), peer("s4", "D")],
      videoByStream: { s1: true, s2: true, s4: true },
      now: 1000 + TILE_ABSENT_GRACE_MS + 1,
    });
    expect(vacated.map((s) => s.streamID)).toEqual(["s1", "s2", "s4"]);

    const rejoined = reconcile(vacated, {
      peers: [peer("s1", "A"), peer("s2", "B"), peer("s4", "D"), peer("s9", "C")],
      videoByStream: { s1: true, s2: true, s4: true, s9: true },
      now: 20000,
    });
    expect(rejoined.map((s) => s.streamID)).toEqual(["s1", "s2", "s4", "s9"]);
  });

  it("guest-reload rotation keeps the slot position under the new streamID", () => {
    const on = reconcile([], {
      peers: [peer("s1", "A"), peer("s2", "B"), peer("s3", "C")],
      videoByStream: { s1: true, s2: true, s3: true },
      now: 1000,
    });
    // B toggled cam off: guest reloads, streamID rotates s2 -> s2new,
    // director reports the new stream videoVisible=false.
    const rotated = reconcile(on, {
      peers: [peer("s1", "A"), peer("s2new", "B"), peer("s3", "C")],
      videoByStream: { s1: true, s2new: false, s3: true },
      now: 2500,
    });
    expect(rotated.map((s) => s.streamID)).toEqual(["s1", "s2new", "s3"]);
    expect(rotated[1]).toMatchObject({ videoOn: false, present: true });

    // Until the director reports the rotated stream, video state is
    // unknown — treated as off so no blank tile covers the crow.
    const unknown = reconcile(on, {
      peers: [peer("s1", "A"), peer("s2new", "B"), peer("s3", "C")],
      videoByStream: { s1: true, s3: true },
      now: 2500,
    });
    expect(unknown[1]).toMatchObject({ streamID: "s2new", videoOn: false });
  });

  it("self slot appends on first video, retains on cam-off, rotates in place", () => {
    const peers = [peer("me1", "Me"), peer("s1", "A")];
    const videoByStream = { me1: false, s1: true };

    // Cam off (director flag for self ignored): no self slot yet.
    const off0 = reconcile([], {
      peers,
      videoByStream,
      selfStreamID: "me1",
      selfVideoOn: false,
      now: 1000,
    });
    expect(off0.map((s) => s.isSelf)).toEqual([false]);

    // Cam on: self appends after the already-video peer (first-seen video).
    const on = reconcile(off0, {
      peers,
      videoByStream,
      selfStreamID: "me1",
      selfVideoOn: true,
      now: 2000,
    });
    expect(on.map((s) => s.streamID)).toEqual(["s1", "me1"]);
    expect(on[1]).toMatchObject({ isSelf: true, videoOn: true });
    expect(tileShouldMount(on[1]!)).toBe(true);

    // Cam off again: retained, unmounted.
    const off = reconcile(on, {
      peers,
      videoByStream,
      selfStreamID: "me1",
      selfVideoOn: false,
      now: 3000,
    });
    expect(off.map((s) => s.streamID)).toEqual(["s1", "me1"]);
    expect(off[1]).toMatchObject({ isSelf: true, videoOn: false, present: true });

    // Guest reload rotates the self streamID; the seat stays put.
    const rotated = reconcile(off, {
      peers: [peer("me2", "Me"), peer("s1", "A")],
      videoByStream: { me2: true, s1: true },
      selfStreamID: "me2",
      selfVideoOn: true,
      now: 4000,
    });
    expect(rotated.map((s) => s.streamID)).toEqual(["s1", "me2"]);
    expect(rotated[1]).toMatchObject({ isSelf: true, videoOn: true });
  });

  it("self slot appends from a director-known streamID absent from peers", () => {
    // Rig-verified: the guest's peer tracker never lists self, so the
    // self streamID comes from the director map (AppShell resolves
    // the one in-channel stream that is not a remote peer).
    const slots = reconcile([], {
      peers: [peer("s1", "A")],
      videoByStream: { me9: true, s1: true },
      selfStreamID: "me9",
      selfVideoOn: true,
      now: 1000,
    });
    expect(slots.map((s) => s.streamID)).toEqual(["me9", "s1"]);
    expect(slots[0]).toMatchObject({ isSelf: true, present: true, videoOn: true });
    expect(tileShouldMount(slots[0]!)).toBe(true);
  });

  it("a freed slot lets the next video peer in (cap re-checks each pass)", () => {
    const four = reconcile([], {
      peers: [peer("s1", "A"), peer("s2", "B"), peer("s3", "C"), peer("s4", "D")],
      videoByStream: { s1: true, s2: true, s3: true, s4: true },
      now: 1000,
    });
    const withFifth = reconcile(four, {
      peers: [
        peer("s1", "A"),
        peer("s2", "B"),
        peer("s3", "C"),
        peer("s4", "D"),
        peer("s5", "E"),
      ],
      videoByStream: { s1: true, s2: true, s3: true, s4: true, s5: true },
      now: 2000,
    });
    expect(withFifth).toHaveLength(4);

    const freed = reconcile(withFifth, {
      peers: [peer("s2", "B"), peer("s3", "C"), peer("s4", "D"), peer("s5", "E")],
      videoByStream: { s2: true, s3: true, s4: true, s5: true },
      now: 2000 + TILE_ABSENT_GRACE_MS + 1,
    });
    expect(freed.map((s) => s.streamID)).toEqual(["s2", "s3", "s4", "s5"]);
  });
});

describe("buildScreenFeedUrl", () => {
  it("builds a full-res silent screen feed view URL", () => {
    const url = new URL(
      buildScreenFeedUrl({
        room: "crew-test-room",
        password: "pw",
        streamID: "abc123",
      }),
    );
    expect(url.origin).toBe("https://vdo.ninja");
    expect(url.searchParams.get("room")).toBe("crew-test-room");
    expect(url.searchParams.get("view")).toBe("abc123");
    expect(url.searchParams.has("viewonly")).toBe(true);
    expect(url.searchParams.has("cleanoutput")).toBe(true);
    expect(url.searchParams.get("volume")).toBe("0");
    expect(url.searchParams.has("videoonly")).toBe(true);
    expect(url.searchParams.has("showlabels")).toBe(false);
    expect(url.searchParams.has("scale")).toBe(false);
    // The pop-out must never get the preview's limit.
    expect(url.searchParams.has("videobitrate")).toBe(false);
  });

  it("limits size and bitrate together for the small chat preview", () => {
    const url = new URL(
      buildScreenFeedUrl({ streamID: "abc123", preview: true }),
    );
    expect(url.searchParams.get("scale")).toBe("30");
    expect(url.searchParams.get("videobitrate")).toBe("600");
    expect(url.searchParams.get("volume")).toBe("0");
    expect(url.searchParams.has("nif")).toBe(true);
    expect(url.searchParams.has("nofiles")).toBe(true);
  });
});

describe("a dropped connection", () => {
  const maya = [peer("m1", "Maya")];
  const on = { m1: true };
  const lost = { lostSince: { m1: 5000 } };
  const seated = () => reconcile([], { peers: maya, videoByStream: on, now: 5000 });

  it("marks the seat, also after VDO took the video track away", () => {
    const slots = reconcile(seated(), { peers: maya, videoByStream: { m1: false }, ...lost, now: 9000 });
    expect(slots.map(isLostSlot)).toEqual([true]);
  });

  it("holds the seat for 34 s and then gives it up", () => {
    const held = reconcile(seated(), { ...lost, now: 5000 + 34_000 });
    expect(held.map(isLostSlot)).toEqual([true]);
    expect(reconcile(held, { ...lost, now: 5000 + 34_001 })).toEqual([]);
  });

  it("goes back to a normal picture when they return", () => {
    const held = reconcile(seated(), { ...lost, now: 20_000 });
    const back = reconcile(held, { peers: maya, videoByStream: on, now: 21_000 });
    expect(back).toMatchObject([{ streamID: "m1", present: true, videoOn: true }]);
    expect(back.map(isLostSlot)).toEqual([false]);
  });

  it("gives the seat to a phone that joined again while the old page hangs", () => {
    const both = [...maya, peer("m2", "Maya")];
    const first = reconcile(seated(), { peers: both, videoByStream: on, ...lost, now: 9000 });
    expect(first.map((s) => s.streamID)).toEqual(["m2"]);
    expect(first.map(isLostSlot)).toEqual([false]);
  });

  it("drops the old seat when the new page already has its own", () => {
    const both = [...maya, peer("m2", "Maya")];
    const live = { m1: true, m2: true };
    const two = reconcile(seated(), { peers: both, videoByStream: live, now: 6000 });
    expect(two).toHaveLength(2);
    for (const peers of [both, [both[1]!]]) {
      const slots = reconcile(two, { peers, videoByStream: live, ...lost, now: 10_000 });
      expect(slots.map((s) => s.streamID)).toEqual(["m2"]);
    }
  });

  it("gives the same seat to a phone that reloaded its page", () => {
    const held = reconcile(seated(), { ...lost, now: 20_000 });
    const back = reconcile(held, { peers: [peer("m2", "Maya")], videoByStream: { m2: true }, ...lost, now: 21_000 });
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ streamID: "m2", videoOn: true });
    expect(back.map(isLostSlot)).toEqual([false]);
  });

  it("shows nothing for a camera that was off", () => {
    const off = reconcile(seated(), { peers: maya, videoByStream: { m1: false }, now: 6000 });
    expect(reconcile(off, { peers: maya, ...lost, now: 9000 }).map(isLostSlot)).toEqual([false]);
  });
});

describe("one seat per stream", () => {
  const seats = (slots: TileSlot[]) => slots.map((s) => `${s.isSelf ? "me" : "peer"}:${s.streamID}`);
  const bella = { streamID: "bella", label: "Bella" };
  const base = { selfLabel: "Alex", selfVideoOn: true, now: 1000, videoByStream: null };

  it("never takes someone else's stream for our own", () => {
    // Our own stream is learned from the sound levels, which can name Bella just before she is listed.
    const first = reconcileTileSlots([], { ...base, peers: [], selfStreamID: "bella" });
    const next = reconcileTileSlots(first, { ...base, peers: [bella], selfStreamID: "bella", videoByStream: { bella: true } });
    expect(new Set(next.map((s) => s.streamID)).size).toBe(next.length);
    const learned = reconcileTileSlots(next, { ...base, peers: [bella], selfStreamID: "alex", videoByStream: { bella: true } });
    expect(seats(learned)).toEqual(["me:alex", "peer:bella"]);
  });

  it("does not give our seat the stream of a person who has a seat", () => {
    const both = reconcileTileSlots([], { ...base, peers: [bella], selfStreamID: "alex", videoByStream: { bella: true } });
    const next = reconcileTileSlots(both, { ...base, peers: [bella], selfStreamID: "bella", videoByStream: { bella: true } });
    expect(seats(next)).toEqual(["me:alex", "peer:bella"]);
  });

  it("keeps one seat when that person was not listed for a moment", () => {
    const both = reconcileTileSlots([], { ...base, peers: [bella], selfStreamID: "alex", videoByStream: { bella: true } });
    const next = reconcileTileSlots(both, { ...base, peers: [], selfStreamID: "bella", videoByStream: {} });
    expect(new Set(next.map((s) => s.streamID)).size).toBe(next.length);
  });
});
