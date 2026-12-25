import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadPhoneCodes, makePhoneCodes, nextPhoneCode, replacedPhones, type PhoneCode } from "./ownPhones";
import type { VdoPeer } from "./vdo";

const code = (n: number): PhoneCode => ({ visit: n, streamID: `crewph${n}`, key: `key${n}` });
const codes = [code(1), code(2), code(3)];
const peer = (streamID: string, label = "Alex (phone)", connected = true): VdoPeer => ({
  uuid: `uuid-${streamID}`,
  streamID,
  label,
  connected,
});

describe("replacedPhones", () => {
  it("leaves a single phone alone", () => {
    expect(replacedPhones(codes, [peer("crewph1")])).toEqual([]);
  });

  it("ends the page of the older code, with that code's own key", () => {
    const old = [{ uuid: "uuid-crewph1", key: "key1" }];
    expect(replacedPhones(codes, [peer("crewph1"), peer("crewph2")])).toEqual(old);
    expect(replacedPhones(codes, [peer("crewph2"), peer("crewph1")])).toEqual(old);
  });

  it("never lets someone who takes the phone's name end it or get a key", () => {
    expect(replacedPhones(codes, [peer("crewph1"), peer("impostor")])).toEqual([]);
    expect(replacedPhones(codes, [peer("impostor"), peer("crewph2")])).toEqual([]);
  });

  it("waits for a phone that is not connected yet", () => {
    expect(replacedPhones(codes, [peer("crewph1"), peer("crewph2", "Alex (phone)", false)])).toEqual([]);
  });
});

describe("nextPhoneCode", () => {
  it("moves on once a phone joined with it, so scanning again never uses a number twice", () => {
    expect(nextPhoneCode(codes, [])).toBe(codes[0]);
    expect(nextPhoneCode(codes, [peer("crewph1")])).toBe(codes[1]);
    expect(nextPhoneCode(codes, [peer("crewph2")])).toBe(codes[2]);
    expect(nextPhoneCode(codes, [peer("crewph3")])).toBe(codes[2]);
  });
});

describe("makePhoneCodes", () => {
  let store: Record<string, string>;
  beforeEach(() => {
    store = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => void (store[k] = v),
    });
  });

  it("makes new secrets each time and remembers them, newest last", () => {
    const first = makePhoneCodes();
    const second = makePhoneCodes();
    const all = [...first, ...second];
    expect(new Set(all.map((c) => c.streamID)).size).toBe(all.length);
    expect(new Set(all.map((c) => c.key)).size).toBe(all.length);
    expect(all.every((c) => /^crewph[a-f0-9]{12}$/.test(c.streamID) && /^[a-f0-9]{24}$/.test(c.key))).toBe(true);
    expect(loadPhoneCodes()).toEqual(all);
  });

  it("keeps a limited number and survives broken storage", () => {
    for (let i = 0; i < 40; i += 1) makePhoneCodes();
    expect(loadPhoneCodes().length).toBeLessThanOrEqual(60);
    store["crew.phoneCodes.v1"] = "[1,{\"streamID\":5}]";
    expect(loadPhoneCodes()).toEqual([]);
    store["crew.phoneCodes.v1"] = "{";
    expect(loadPhoneCodes()).toEqual([]);
  });
});
