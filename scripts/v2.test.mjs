import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { continuesCheat, matchCheatSequence } from "../src/game/cheats.ts";
import { computeNearMissBonus, stepDriftCharge } from "../src/game/driving.ts";

const keys = word => Array.from(word, letter => "Key" + letter);
describe("gameplay codes", () => {
  for (const id of ["turbo", "cooloff", "stash", "sports", "silly"]) {
    it("matches " + id + " only at the end of the buffer", () => {
      const codes = keys(id.toUpperCase());
      assert.equal(matchCheatSequence(["Space", ...codes]), id);
      assert.equal(matchCheatSequence(codes.slice(1)), null);
      assert.equal(matchCheatSequence([...codes, "Space"]), null);
    });
  }
  it("recognizes the complete Konami sequence", () => {
    const codes = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight",
      "ArrowLeft", "ArrowRight", "KeyB", "KeyA"];
    assert.equal(matchCheatSequence(["Space", "KeyW", ...codes]), "turbo");
    assert.equal(matchCheatSequence(codes.slice(1)), null);
  });
  it("reserves conflicting shortcuts only inside codes", () => {
    for (const word of ["SP", "SPOR", "TUR"]) assert.ok(continuesCheat(keys(word)));
    for (const word of ["P", "R", "WR", "WP"]) assert.equal(continuesCheat(keys(word)), false);
  });
});

describe("arcade driving", () => {
  it("requires speed and steering, scales with turbo and caps at full", () => {
    const slide = (speed, steer, turbo = false, dt = 0.45) =>
      stepDriftCharge(0, true, speed, steer, dt, turbo).charge;
    assert.equal(slide(125, 1), 0);
    assert.equal(slide(200, 0.25), 0);
    assert.equal(slide(-150, 1), 0);
    assert.equal(slide(150, 1, true), 0.8);
    assert.equal(slide(150, 1, false, 0.9), 1);
    assert.equal(slide(150, 1, true, 1), 1);
  });
  it("spends a ready charge once on handbrake release", () => {
    const release = (charge, turbo = false) => stepDriftCharge(charge, false, 180, 0, 0.01, turbo);
    assert.equal(stepDriftCharge(0.5, true, 180, 0, 0.01, false).boostTriggered, false);
    assert.deepEqual(release(0.44), { charge: 0, boostTriggered: false, boostDuration: 0 });
    assert.deepEqual(release(0.45), { charge: 0, boostTriggered: true, boostDuration: 0.85 });
    assert.equal(release(1, true).boostDuration, 1.15);
    assert.equal(release(release(1).charge).boostTriggered, false);
  });
  it("checks distance, speed and cooldown for a close pass", () => {
    assert.ok(computeNearMissBonus(29, -181, 0));
    assert.ok(computeNearMissBonus(41.99, 200, -1));
    for (const args of [[28.99, 190, 0], [42, 190, 0], [35, 180, 0], [35, 190, 0.01]])
      assert.equal(computeNearMissBonus(...args), false);
  });
});
