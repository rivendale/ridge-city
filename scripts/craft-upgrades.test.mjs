import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BOOST_DURATION_NORMAL,
  BOOST_DURATION_TURBO,
  DRIFT_READY,
  canChargeDrift,
  computeDriftMeterFill,
  computeDriftMeterState,
  stepDriftCharge,
} from "../src/game/driving.ts";
import { computeBuildingStyle, computeEscapeProgress } from "../src/game/streetStyle.ts";
import { createHoldTracker } from "../src/game/touchHold.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("craft upgrades: building depth & lighting", () => {
  it("computes deterministic building styles for houses, shops, and civic buildings", () => {
    assert.deepEqual(computeBuildingStyle({ label: "", w: 140, h: 110, shop: false }), {
      kind: "house",
      height: 8,
      shadowX: 6,
      shadowY: 9,
      roofInset: 3,
      roofHighlight: 1,
    });
    assert.deepEqual(computeBuildingStyle({ label: "SLICE CO.", w: 210, h: 160, shop: true }), {
      kind: "shop",
      height: 14,
      shadowX: 10,
      shadowY: 16,
      roofInset: 5,
      roofHighlight: 2,
    });
    assert.deepEqual(computeBuildingStyle({ label: "CITY HALL", w: 280, h: 200, shop: false }), {
      kind: "civic",
      height: 24,
      shadowX: 16,
      shadowY: 26,
      roofInset: 7,
      roofHighlight: 2,
    });
    assert.deepEqual(computeBuildingStyle({ label: "", w: 220, h: 170, shop: false }), {
      kind: "civic",
      height: 24,
      shadowX: 16,
      shadowY: 26,
      roofInset: 7,
      roofHighlight: 2,
    });
  });

  it("gates enhanced building depth behind active gameplay and uses unsigned hash shifts", () => {
    const engine = readFileSync(join(root, "src/game/engine.ts"), "utf8");
    const draw = readFileSync(join(root, "src/game/draw.ts"), "utf8");
    assert.match(engine, /enhanced:\s*gameStarted\s*&&\s*screen\s*!==\s*"start"/);
    assert.match(draw, /if\s*\(!s\.enhanced\)/);
    assert.match(draw, /if\s*\(b\.label\s*===\s*"GARAGE"\)/);
    assert.match(draw, /hash\(b\.x,\s*b\.y\)\s*>>>\s*0/);
    assert.match(draw, /bh\s*>>>\s*5/);
    assert.match(draw, /ctx\.lineJoin\s*=\s*"round"/);
  });
});

describe("craft upgrades: drift & boost feedback", () => {
  it("preserves core driving.ts invariants and shared boost constants", () => {
    assert.equal(DRIFT_READY, 0.45);
    assert.equal(BOOST_DURATION_NORMAL, 0.85);
    assert.equal(BOOST_DURATION_TURBO, 1.15);
    assert.equal(canChargeDrift(true, 125, 0.5), false);
    assert.equal(canChargeDrift(true, 126, 0.25), false);
    assert.equal(canChargeDrift(true, 126, 0.26), true);
    assert.deepEqual(stepDriftCharge(0.45, false, 180, 0, 0.01, false), {
      charge: 0,
      boostTriggered: true,
      boostDuration: BOOST_DURATION_NORMAL,
    });
    assert.deepEqual(stepDriftCharge(0.45, false, 180, 0, 0.01, true), {
      charge: 0,
      boostTriggered: true,
      boostDuration: BOOST_DURATION_TURBO,
    });
  });

  it("normalizes drift meter fill against DRIFT_READY and boost duration", () => {
    assert.equal(computeDriftMeterFill(0, 0, false), 0);
    assert.ok(Math.abs(computeDriftMeterFill(DRIFT_READY / 2, 0, false) - 0.5) < 1e-9);
    assert.equal(computeDriftMeterFill(DRIFT_READY, 0, false), 1);
    assert.equal(computeDriftMeterFill(1, 0, false), 1);
    assert.ok(Math.abs(computeDriftMeterFill(0, BOOST_DURATION_NORMAL / 2, false) - 0.5) < 1e-9);
    assert.ok(Math.abs(computeDriftMeterFill(0, BOOST_DURATION_TURBO / 2, true) - 0.5) < 1e-9);
    assert.equal(computeDriftMeterFill(0, 2, true), 1);

    assert.equal(computeDriftMeterState(0.2, 0), "DRIFT");
    assert.equal(computeDriftMeterState(DRIFT_READY, 0), "RELEASE!");
    assert.equal(computeDriftMeterState(0.9, 0), "RELEASE!");
    assert.equal(computeDriftMeterState(0, 0.2), "BOOST");
  });
});

describe("craft upgrades: police pursuit states & touch hold behavior", () => {
  it("computes clamped street escape progress from unseen time and heat timer", () => {
    assert.equal(computeEscapeProgress(4, 0, 0), 0);
    assert.equal(computeEscapeProgress(0, 12, 1), 0);
    assert.ok(Math.abs(computeEscapeProgress(3, 6, 1) - 0.5) < 1e-9);
    assert.equal(computeEscapeProgress(6, 0, 2), 1);
    assert.ok(Math.abs(computeEscapeProgress(6, 8, 2) - 0.5) < 1e-9);
    assert.equal(computeEscapeProgress(12, -3, 3), 1);
    assert.equal(computeEscapeProgress(-1, 20, 2), 0);
  });

  it("isolates multi-finger touch holds, releases on screen change, and handles missed capture", () => {
    const tracker = createHoldTracker();

    // Finger 1 holds Space; finger 2 cannot hijack or cancel Space
    assert.equal(tracker.press("Space", 1), true);
    assert.equal(tracker.press("Space", 2), false);
    assert.equal(tracker.release("Space", 2), false);
    assert.equal(tracker.isHeld("Space"), true);

    // Finger 2 holds ShiftLeft simultaneously; releasing finger 2 leaves Space held
    assert.equal(tracker.press("ShiftLeft", 2), true);
    assert.deepEqual(tracker.releaseByPointer(2), ["ShiftLeft"]);
    assert.equal(tracker.isHeld("ShiftLeft"), false);
    assert.equal(tracker.isHeld("Space"), true);

    // Screen change clears all held controls and returns them for key-up dispatch
    assert.deepEqual(tracker.clearAll(), ["Space"]);
    assert.equal(tracker.isHeld("Space"), false);

    // Stale release after clearAll is ignored, and fresh press succeeds cleanly
    assert.equal(tracker.release("Space", 1), false);
    assert.equal(tracker.press("Space", 3), true);
    assert.equal(tracker.release("Space", 3), true);
    assert.deepEqual(tracker.activeCodes(), []);
  });

  it("wires 3 pursuit states, Stick lost-capture, and window pointer cleanup", () => {
    const ui = readFileSync(join(root, "src/game/RidgeCity.tsx"), "utf8");
    const css = readFileSync(join(root, "src/styles.css"), "utf8");
    assert.match(ui, /"COOLING"/);
    assert.match(ui, /"SPOTTED"/);
    assert.match(ui, /"ESCAPING"/);
    assert.match(ui, /onLostPointerCapture=\{up\}/);
    assert.match(ui, /window\.addEventListener\("pointerup"/);
    assert.match(ui, /window\.addEventListener\("pointercancel"/);
    assert.match(css, /\.game-root button/);
    assert.match(css, /min-width:\s*96px;\s*min-height:\s*68px;/);
  });
});
