import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CHEAT_SEQUENCES, isCheatAllowedForJob, matchCheatSequence, MAX_SPORTS_USES, MAX_STASH_USES } from "../src/game/cheats.ts";
import { computeNearMissBonus, DRIFT_READY, shouldAwardEscape, stepDriftCharge } from "../src/game/driving.ts";
import {
  dedupeOwnedCars,
  findNonOverlappingSpot,
  loadSave,
  MAX_SAVED_OWNED_CARS,
  normalizeSavedJob,
  sanitizeOwnedCars,
  STORY_JOB_ORDER,
  writeSave,
} from "../src/game/save.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const engineSrc = readFileSync(join(root, "src/game/engine.ts"), "utf8");
const keys = word => Array.from(word, letter => "Key" + letter);

describe("gameplay codes", () => {
  const words = [
    ["turbo", "BOOST"],
    ["cooloff", "COOLOFF"],
    ["stash", "STASH"],
    ["sports", "BOLT"],
    ["silly", "SILLY"],
  ];
  for (const [id, word] of words) {
    it("matches " + word + " (" + id + ") only at the end of the buffer", () => {
      const codes = keys(word);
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
  it("contains zero KeyP (pause) or KeyR (radio) conflicts in any cheat sequence", () => {
    for (const [id, seq] of CHEAT_SEQUENCES) {
      assert.equal(seq.includes("KeyP"), false, id + " must not contain KeyP");
      assert.equal(seq.includes("KeyR"), false, id + " must not contain KeyR");
    }
  });
  it("blocks cheats during guided tutorial jobs and allows them after", () => {
    for (const guided of ["meet", "boost1", "shop1"]) {
      assert.equal(isCheatAllowedForJob(guided), false, guided + " must block cheats");
    }
    for (const postGuided of ["boost2", "shop2", "evade", "taxi", "finale", "radio", "done"]) {
      assert.equal(isCheatAllowedForJob(postGuided), true, postGuided + " should allow cheats");
    }
  });
});

describe("arcade driving (fixed-step accumulation & escape rules)", () => {
  it("accumulates smoothly across 1/60s fixed steps and scales strictly faster in turbo", () => {
    const dt = 1 / 60;
    let normal = 0;
    let turbo = 0;
    // Single 1/60s step must NOT hit boost threshold (catches assignment-instead-of-accumulation).
    normal = stepDriftCharge(normal, true, 160, 1, dt, false).charge;
    turbo = stepDriftCharge(turbo, true, 160, 1, dt, true).charge;
    assert.ok(normal > 0 && normal < DRIFT_READY, "single 1/60s step stays below threshold");
    assert.ok(turbo > normal, "turbo accumulates strictly faster per 1/60s step");
    // Accumulate 27 more 1/60s steps (~0.467s total): normal crosses DRIFT_READY, turbo is strictly higher.
    for (let i = 0; i < 27; i++) {
      normal = stepDriftCharge(normal, true, 160, 1, dt, false).charge;
      turbo = stepDriftCharge(turbo, true, 160, 1, dt, true).charge;
    }
    assert.ok(normal >= DRIFT_READY && normal < 0.7, "normal crosses threshold across multi-frame accumulation");
    assert.ok(turbo > normal + 0.25, "turbo reaches significantly higher charge than normal");
    // Minimum speed / steer / reverse guards still hold.
    assert.equal(stepDriftCharge(0, true, 125, 1, 0.45, false).charge, 0);
    assert.equal(stepDriftCharge(0, true, 200, 0.25, 0.45, false).charge, 0);
    assert.equal(stepDriftCharge(0, true, -150, 1, 0.45, false).charge, 0);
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
  it("awards ESCAPED bonus only on street escape from >=2 stars, never in the garage", () => {
    assert.equal(shouldAwardEscape(1, 2, false), true);
    assert.equal(shouldAwardEscape(1, 3, false), true);
    assert.equal(shouldAwardEscape(1, 1, false), false);
    assert.equal(shouldAwardEscape(2, 2, false), false);
    assert.equal(shouldAwardEscape(1, 3, true), false, "garage cooling must not award street escape bonus");
  });
});

describe("save persistence & engine integration wiring", () => {
  it("persists peakWanted, stashUses, and sportsUses across writeSave/loadSave", () => {
    const mem = new Map();
    globalThis.localStorage = {
      getItem: k => mem.get(k) ?? null,
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: k => mem.delete(k),
    };
    writeSave({
      version: 2, cash: 1500, jobId: "boost2", jobProg: 0, wanted: 1,
      x: 100, y: 200, respect: 2, envelopes: [], owned: [], difficulty: "beginner", hour: 12,
      peakWanted: 3, stashUses: MAX_STASH_USES, sportsUses: MAX_SPORTS_USES,
    });
    const loaded = loadSave();
    assert.equal(loaded?.peakWanted, 3);
    assert.equal(loaded?.stashUses, MAX_STASH_USES);
    assert.equal(loaded?.sportsUses, MAX_SPORTS_USES);
  });
  it("validates field types in loadSave and falls back to defaults on damaged saves", () => {
    const mem = new Map();
    globalThis.localStorage = {
      getItem: k => mem.get(k) ?? null,
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: k => mem.delete(k),
    };
    mem.set("ridgecity-save-v1", "null");
    assert.equal(loadSave(), null);
    mem.set("ridgecity-save-v1", "[1,2,3]");
    assert.equal(loadSave(), null);
    mem.set("ridgecity-save-v1", JSON.stringify({
      version: 2,
      cash: "oops",
      jobId: 123,
      jobProg: null,
      wanted: "three",
      x: null,
      y: "here",
      respect: {},
      envelopes: null,
      owned: "none",
      difficulty: "extreme",
      hour: null,
      onClock: "yes",
      savedAt: "now",
      heldJob: 99,
      ride: "coupe",
      peakWanted: "max",
      stashUses: null,
      sportsUses: [],
    }));
    const safe = loadSave();
    assert.ok(safe);
    assert.equal(safe.cash, 0);
    assert.equal(safe.jobId, "meet");
    assert.equal(safe.jobProg, 0);
    assert.equal(safe.wanted, 0);
    assert.equal(safe.x, 2780);
    assert.equal(safe.y, 2720);
    assert.equal(safe.respect, 0);
    assert.deepEqual(safe.envelopes, []);
    assert.deepEqual(safe.owned, []);
    assert.equal(safe.difficulty, "beginner");
    assert.equal(safe.hour, 16);
    assert.equal(safe.onClock, true);
    assert.equal(safe.savedAt, undefined);
    assert.equal(safe.heldJob, null);
    assert.equal(safe.ride, null);
    assert.equal(safe.peakWanted, undefined);
    assert.equal(safe.stashUses, undefined);
    assert.equal(safe.sportsUses, undefined);
    mem.set("ridgecity-save-v1", JSON.stringify({ envelopes: [true, "false", {}, [], 1, false] }));
    assert.deepEqual(loadSave()?.envelopes, [true, false, false, false, false, false]);
  });
  it("sanitizes restored owned cars (validates type, strict 3/6-hex color, finite clamped coords, fenced drops, dedupe before cap)", () => {
    const restored = sanitizeOwnedCars(
      [
        { type: "sport", color: "#d44b3e", x: 1200, y: 900 },
        { type: "cop", color: "#ffffff", x: 100, y: 100 },
        { type: "badtype", color: "#ffffff", x: 100, y: 100 },
        { type: "coupe", color: "javascript:alert(1)", x: -50, y: 99999 },
        { type: "compact", color: "#12345", x: 500, y: 600 },
        { type: "van", color: "#1234567", x: 600, y: 700 },
        { type: "taxi", color: "#abc", x: 700, y: 800 },
        { type: "sedan", color: "#123456", x: Number.NaN, y: 400 },
        { type: "sport", color: "#d44b3e", x: -400, y: -400 },
      ],
      4800,
      3600,
    );
    assert.deepEqual(restored, [
      { type: "sport", color: "#d44b3e", x: 1200, y: 900, rawX: 1200, rawY: 900 },
      { type: "coupe", color: undefined, x: 22, y: 3420, rawX: -50, rawY: 99999 },
      { type: "compact", color: undefined, x: 500, y: 600, rawX: 500, rawY: 600 },
      { type: "van", color: undefined, x: 600, y: 700, rawX: 600, rawY: 700 },
      { type: "taxi", color: "#abc", x: 700, y: 800, rawX: 700, rawY: 800 },
    ]);

    // Duplicates before the cap must be deduped first so distinct cars up to MAX_SAVED_OWNED_CARS are preserved.
    const dupesThenDistinct = [
      ...Array.from({ length: MAX_SAVED_OWNED_CARS }, () => ({
        type: "sport",
        color: "#d44b3e",
        x: 400,
        y: 800,
      })),
      ...Array.from({ length: MAX_SAVED_OWNED_CARS + 4 }, (_, i) => ({
        type: "compact",
        color: "#8a2d2d",
        x: 500 + i * 60,
        y: 800,
      })),
    ];
    const capped = sanitizeOwnedCars(dupesThenDistinct, 4800, 3600);
    assert.equal(capped.length, MAX_SAVED_OWNED_CARS);
    assert.equal(capped[0].type, "sport");
    assert.equal(capped[1].type, "compact");
  });
  it("deduplicates only near-exact (<0.5px) owned car records while preserving nearby cars", () => {
    const deduped = dedupeOwnedCars([
      { type: "sport", color: "#d44b3e", x: 1200, y: 900, rawX: 1200, rawY: 900 },
      { type: "sport", color: "#d44b3e", x: 1200, y: 900, rawX: 1200, rawY: 900 },
      { type: "sport", color: "#d44b3e", x: 1200.2, y: 900.1, rawX: 1200.2, rawY: 900.1 },
      { type: "sport", color: "#d44b3e", x: 1202, y: 901, rawX: 1202, rawY: 901 },
      { type: "sedan", color: "#2c4a7a", x: 1200, y: 900, rawX: 1200, rawY: 900 },
    ]);
    assert.equal(deduped.length, 3);
    assert.equal(deduped[0].x, 1200);
    assert.equal(deduped[1].x, 1202);
    assert.equal(deduped[2].type, "sedan");
  });
  it("places overlapping restored owned cars and garage fallbacks at non-overlapping spots", () => {
    const bounds = { minX: 22, maxX: 4778, minY: 22, maxY: 3420 };
    const garageLot = { x: 2848, y: 2664, w: 262, h: 96 };
    const occupied = [{ x: 1200, y: 900 }];
    const isSolid = (x, y) => x >= 1150 && x <= 1250 && y >= 850 && y <= 950;
    const spot1 = findNonOverlappingSpot(1200, 900, bounds, garageLot, occupied, isSolid);
    assert.equal(isSolid(spot1.x, spot1.y), false);
    assert.ok(Math.hypot(spot1.x - 1200, spot1.y - 900) >= 42);
    occupied.push(spot1);
    const spot2 = findNonOverlappingSpot(1200, 900, bounds, garageLot, occupied, isSolid);
    assert.equal(isSolid(spot2.x, spot2.y), false);
    for (const prev of occupied) {
      assert.ok(Math.hypot(spot2.x - prev.x, spot2.y - prev.y) >= 42);
    }
    // Check garage fallback separates multiple cars when local rings are blocked
    const allBlocked = (x, y) => x < 2800;
    const gOccupied = [];
    const g1 = findNonOverlappingSpot(400, 400, bounds, garageLot, gOccupied, allBlocked);
    gOccupied.push(g1);
    const g2 = findNonOverlappingSpot(400, 400, bounds, garageLot, gOccupied, allBlocked);
    assert.ok(Math.hypot(g1.x - g2.x, g1.y - g2.y) >= 42);
  });
  it("keeps STORY_JOB_ORDER aligned with world.ts JOB_ORDER", () => {
    const worldSrc = readFileSync(join(root, "src/game/world.ts"), "utf8");
    const m = worldSrc.match(/export const JOB_ORDER: JobId\[] = \[([\s\S]*?)\];/);
    assert.ok(m);
    const parsed = Array.from(m[1].matchAll(/"([^"]+)"/g), (x) => x[1]);
    assert.deepEqual([...STORY_JOB_ORDER], parsed);
  });
  it("drops transient radio jobs on save/load and recovers story job for old saves without heldJob", () => {
    assert.deepEqual(normalizeSavedJob("radio", true, 1, "shop2"), {
      jobId: "shop2",
      onClock: false,
      jobProg: 0,
      heldJob: null,
    });
    assert.deepEqual(normalizeSavedJob("radio", true, 0, null, 2), {
      jobId: "boost2",
      onClock: false,
      jobProg: 0,
      heldJob: null,
    });
    assert.deepEqual(normalizeSavedJob("radio", true, 0, null, 0), {
      jobId: "boost1",
      onClock: false,
      jobProg: 0,
      heldJob: null,
    });
    assert.deepEqual(normalizeSavedJob("radio", true, 0, null, 6), {
      jobId: "finale",
      onClock: false,
      jobProg: 0,
      heldJob: null,
    });
    assert.deepEqual(normalizeSavedJob("radio", false, 0, null, 8), {
      jobId: "done",
      onClock: false,
      jobProg: 0,
      heldJob: null,
    });
    assert.deepEqual(normalizeSavedJob("radio", false, 0, null, 7), {
      jobId: "done",
      onClock: false,
      jobProg: 0,
      heldJob: null,
    });
    assert.deepEqual(normalizeSavedJob("radio", true, 0, null), {
      jobId: "done",
      onClock: false,
      jobProg: 0,
      heldJob: null,
    });
    assert.deepEqual(normalizeSavedJob("boost2", true, 1, null), {
      jobId: "boost2",
      onClock: true,
      jobProg: 1,
      heldJob: null,
    });
  });
  it("wires cheat gating, garage boost block, escape guard, and persistence inside engine.ts", () => {
    assert.match(engineSrc, /if \(!isCheatAllowedForJob\(currentJob\)\)/);
    assert.match(engineSrc, /const inLot = inGaragePark\(player\.x, player\.y\);[\s\S]{0,120}boostLeft = 0;/);
    assert.match(engineSrc, /shouldAwardEscape\(player\.wanted, peakWanted, fromGarage\)/);
    assert.match(engineSrc, /coolStar\(true\)/);
    assert.match(engineSrc, /peakWanted,\s*stashUses,\s*sportsUses,/);
    assert.doesNotMatch(engineSrc, /continuesCheat/);
  });
});
