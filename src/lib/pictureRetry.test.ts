import { describe, expect, it } from "vitest";
import { createPictureRetry } from "./pictureRetry";

const bella = (watched: boolean, connected = true) => [
  { uuid: "u1", streamID: "bella", connected, watched },
];

function setup() {
  let time = 1_000_000;
  const retry = createPictureRetry(() => time);
  return { due: retry.due, wait: (ms: number) => void (time += ms) };
}

describe("createPictureRetry", () => {
  it("asks again for someone who is back without a picture, after a moment", () => {
    const { due, wait } = setup();
    due(bella(true));
    due([]);
    expect(due(bella(false))).toEqual([]);
    wait(2500);
    expect(due(bella(false))).toEqual(["bella"]);
  });

  it("gives each try time, and stops when the picture is there", () => {
    const { due, wait } = setup();
    due(bella(true));
    due(bella(false));
    wait(2500);
    expect(due(bella(false))).toEqual(["bella"]);
    wait(5000);
    expect(due(bella(false))).toEqual([]);
    wait(6000);
    expect(due(bella(false))).toEqual(["bella"]);
    due(bella(true));
    wait(60_000);
    expect(due(bella(true))).toEqual([]);
  });

  it("gives up after a few tries", () => {
    const { due, wait } = setup();
    due(bella(true));
    let asked = 0;
    for (let i = 0; i < 100; i += 1) {
      asked += due(bella(false)).length;
      wait(1000);
    }
    expect(asked).toBe(5);
  });

  it("leaves people alone whose picture we never had, and those who are gone", () => {
    const { due, wait } = setup();
    due(bella(false));
    wait(60_000);
    expect(due(bella(false))).toEqual([]);
    due(bella(true));
    due(bella(false, false));
    wait(60_000);
    expect(due(bella(false, false))).toEqual([]);
  });
});
