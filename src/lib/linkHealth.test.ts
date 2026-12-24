import { describe, expect, it } from "vitest";
import {
  LOST_AFTER_MS,
  LOST_HOLD_MS,
  lostSince,
  replacedStreams,
  parseInboundLinks,
  updateLinks,
  type LinkMap,
} from "./linkHealth";

const sample = (pictures: number, measuredAt: number) => ({ maya: { pictures, measuredAt } });

/** Camera running until t=6 s, then nothing. VDO measures every 3 s. */
function dropped(): LinkMap {
  let links: LinkMap = {};
  links = updateLinks(links, sample(100, 0), 0);
  links = updateLinks(links, sample(200, 3000), 3000);
  links = updateLinks(links, sample(300, 6000), 6000);
  return links;
}

describe("parseInboundLinks", () => {
  it("counts the pictures per stream and skips streams without video", () => {
    const link = { "Peer-to-Peer_Connection": { _bytesReceived: 42, _timestamp: 7 } };
    const stats = {
      inbound: {
        maya: {
          ...link,
          track1: { _type: "video", _decodeFrames: 265 },
          track2: { _type: "audio", _packetsReceived: 999 },
        },
        swapped: {
          ...link,
          old: { _type: "video", _decodeFrames: 100 },
          new: { _type: "video", _decodeFrames: 5 },
        },
        soundOnly: { ...link, track: { _type: "audio" } },
        noTime: { track: { _type: "video", _decodeFrames: 3 } },
        presence: { Audio_Loudness: false },
        none: null,
      },
    };
    expect(parseInboundLinks({ stats })).toEqual({
      maya: { pictures: 265, measuredAt: 7 },
      swapped: { pictures: 105, measuredAt: 7 },
    });
  });

  it("survives answers in another shape", () => {
    for (const payload of [{}, { stats: null }, { stats: { inbound: 3 } }]) {
      expect(parseInboundLinks(payload)).toEqual({});
    }
  });
});

describe("updateLinks", () => {
  it("does not call it lost while pictures keep coming", () => {
    expect(lostSince(dropped())).toEqual({});
  });

  it("calls it lost once a new measurement shows nothing came in", () => {
    const links = updateLinks(dropped(), sample(300, 9000), 6000 + LOST_AFTER_MS);
    expect(lostSince(links)).toEqual({ maya: 6000 });
  });

  it("does not judge by an old measurement that is repeated", () => {
    const links = updateLinks(dropped(), sample(300, 6000), 20000);
    expect(lostSince(links)).toEqual({});
  });

  it("waits out a short hiccup", () => {
    let links = updateLinks(dropped(), sample(300, 9000), 6000 + LOST_AFTER_MS - 1);
    expect(lostSince(links)).toEqual({});
    links = updateLinks(links, sample(400, 12000), 12000);
    expect(lostSince(links)).toEqual({});
  });

  it("treats someone who leaves neatly as gone, not lost", () => {
    let links = updateLinks(dropped(), {}, 7000);
    links = updateLinks(links, {}, 15000);
    expect(lostSince(links)).toEqual({});
  });

  it("keeps a lost person after VDO closes the connection, until time is up", () => {
    let links = updateLinks(dropped(), sample(300, 9000), 10000);
    links = updateLinks(links, {}, 20000);
    expect(lostSince(links)).toEqual({ maya: 6000 });
    links = updateLinks(links, {}, 6000 + LOST_HOLD_MS);
    expect(lostSince(links)).toEqual({});
  });

  it("clears when they return, also when the counter starts again", () => {
    const lost = updateLinks(dropped(), sample(300, 9000), 10000);
    expect(lostSince(updateLinks(lost, sample(310, 12000), 12000))).toEqual({});
    expect(lostSince(updateLinks(lost, sample(5, 12000), 12000))).toEqual({});
  });

  it("waits for the first picture after they reconnect", () => {
    const lost = updateLinks(dropped(), sample(300, 9000), 10000);
    const waiting = updateLinks(lost, sample(0, 20000), 20000);
    expect(lostSince(waiting)).toEqual({ maya: 6000 });
    expect(lostSince(updateLinks(waiting, sample(8, 23000), 23000))).toEqual({});
  });

  it("never marks someone who sent nothing from the start", () => {
    let links: LinkMap = {};
    for (let t = 0; t <= 30000; t += 3000) links = updateLinks(links, sample(50, t), t);
    expect(lostSince(links)).toEqual({});
  });

  it("does not mark a camera that was switched off", () => {
    const links = updateLinks(dropped(), sample(300, 9000), 12000, new Set(["maya"]));
    expect(lostSince(links)).toEqual({});
  });

  it("counts from the measurement, not from when we heard about it", () => {
    let links = updateLinks({}, sample(100, 0), 1900);
    links = updateLinks(links, sample(200, 3000), 4900);
    links = updateLinks(links, sample(200, 6000), 7000);
    expect(lostSince(links)).toEqual({ maya: 3000 });
  });

  it("keeps the crow as long as a stopped picture stays connected", () => {
    let links = updateLinks(dropped(), sample(300, 9000), 12000);
    links = updateLinks(links, sample(300, 50000), 50000);
    expect(lostSince(links)).toEqual({ maya: 6000 });
    expect(lostSince(updateLinks(links, {}, 51000))).toEqual({});
  });

  it("does not change the previous map", () => {
    const before = dropped();
    const copy = JSON.stringify(before);
    updateLinks(before, sample(300, 9000), 12000);
    expect(JSON.stringify(before)).toBe(copy);
  });
});

describe("replacedStreams", () => {
  const phones = [
    { streamID: "old", label: "Phone" },
    { streamID: "new", label: "phone " },
    { streamID: "maya", label: "Maya" },
  ];

  it("finds the dropped page of someone who joined again", () => {
    expect(replacedStreams(phones, { old: 5 })).toEqual(new Set(["old"]));
  });

  it("keeps two live phones, two dropped ones and someone alone", () => {
    expect(replacedStreams(phones, {})).toEqual(new Set());
    expect(replacedStreams(phones, { old: 5, new: 6 })).toEqual(new Set());
    expect(replacedStreams(phones, { maya: 5 })).toEqual(new Set());
    expect(replacedStreams([{ streamID: "a" }, { streamID: "b" }], { a: 5 })).toEqual(new Set());
  });
});
