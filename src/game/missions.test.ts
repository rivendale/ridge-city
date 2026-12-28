import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  computeCopMaxSpeed,
  computePaySprayOutcome,
  computeStreetEscapePayout,
  getHeatTierSpec,
  releaseHeldKey,
} from "./driving.ts";
import {
  COURIER_INTERCEPT_PAY,
  COURIER_MAX_ARMOR,
  COURIER_SPAWNS,
  STUNT_CHAIN_BASE_PAY,
  STUNT_CHAIN_TIME_LIMIT,
  STUNT_RAMPS,
  TIME_TRIAL_ROUTES,
  WORLD,
  buildStuntChainRoute,
  buildTimeTrialRoute,
  createCourierNavState,
  districtAt,
  evaluateTimeTrialTier,
  makeCar,
  makeWorld,
  onRoad,
  scoreStuntChainStep,
  stepCourierVan,
} from "./world.ts";
import {
  destroyAudio,
  installAudioUnlock,
  setMuted,
  sfx,
  tickSiren,
} from "./audio.ts";

describe("New Radio Dispatch missions & Heat-Tier Patrol Escalation", () => {
  it("places all 4 district stunt ramps on clear road segments and scores escalating stunt chains", () => {
    const { buildings } = makeWorld();
    assert.equal(STUNT_RAMPS.length, 4);
    assert.equal(new Set(STUNT_RAMPS.map((r) => r.district)).size, 4);

    for (const r of STUNT_RAMPS) {
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      assert.equal(districtAt(cx, cy), r.district);
      assert.equal(onRoad(cx, cy), true, `${r.id} ramp center must sit on road`);
      assert.equal(
        buildings.some(
          (b) =>
            r.x < b.x + b.w &&
            r.x + r.w > b.x &&
            r.y < b.y + b.h &&
            r.y + r.h > b.y,
        ),
        false,
        `${r.id} ramp must not overlap any building`,
      );
    }

    const route = buildStuntChainRoute(STUNT_RAMPS[1].x, STUNT_RAMPS[1].y);
    assert.equal(route.length, 3);
    assert.equal(route[0].id, STUNT_RAMPS[1].id);
    assert.equal(new Set(route.map((r) => r.id)).size, 3);
    assert.ok(STUNT_CHAIN_TIME_LIMIT >= 60);
    assert.ok(STUNT_CHAIN_BASE_PAY >= 300);

    // Must require speed > 155 and east-aligned heading
    assert.deepEqual(scoreStuntChainStep(0, 140, 0.9), { cleared: false, comboBonus: 0 });
    assert.deepEqual(scoreStuntChainStep(0, 220, 0.2), { cleared: false, comboBonus: 0 });
    const s0 = scoreStuntChainStep(0, 210, 0.9);
    const s1 = scoreStuntChainStep(1, 210, 0.9);
    const s2 = scoreStuntChainStep(2, 210, 0.9);
    assert.equal(s0.cleared, true);
    assert.ok(s1.comboBonus > s0.comboBonus && s2.comboBonus > s1.comboBonus);
  });

  it("defines multi-district Time Trial routes on roads with Gold/Silver/Expired payout tiers", () => {
    assert.ok(TIME_TRIAL_ROUTES.length >= 3);
    for (let i = 0; i < TIME_TRIAL_ROUTES.length; i++) {
      const r = buildTimeTrialRoute(i);
      assert.ok(r.checkpoints.length >= 4);
      assert.ok(r.goldPay > r.silverPay);
      for (const cp of r.checkpoints) {
        assert.equal(onRoad(cp.x, cp.y), true, `${r.id} checkpoint (${cp.x},${cp.y}) must be on road`);
        assert.equal(districtAt(cp.x, cp.y), cp.district);
      }
    }

    assert.deepEqual(evaluateTimeTrialTier(25, 22), { tier: "GOLD", payMultiplier: 1.5 });
    assert.deepEqual(evaluateTimeTrialTier(12, 22), { tier: "SILVER", payMultiplier: 1.0 });
    assert.deepEqual(evaluateTimeTrialTier(0, 22), { tier: "EXPIRED", payMultiplier: 0 });
  });

  it("simulates Armored Courier Intercept for 85s across all 4 spawns staying in-bounds and turning on roads", () => {
    assert.equal(COURIER_MAX_ARMOR, 3);
    assert.ok(COURIER_INTERCEPT_PAY >= 400);
    const { buildings, props } = makeWorld();
    const resolve = (ent: { x: number; y: number; speed?: number; angle?: number }, rad: number) => {
      let hit = false;
      for (const b of buildings) {
        const nx = Math.max(b.x, Math.min(b.x + b.w, ent.x));
        const ny = Math.max(b.y, Math.min(b.y + b.h, ent.y));
        if (Math.hypot(ent.x - nx, ent.y - ny) < rad) {
          ent.x = ent.x < b.x + b.w / 2 ? b.x - rad - 1 : b.x + b.w + rad + 1;
          hit = true;
        }
      }
      for (const p of props) {
        if (!p.block) continue;
        const d = Math.hypot(ent.x - p.x, ent.y - p.y);
        if (d < rad + p.r * 0.6) {
          ent.x += ((ent.x - p.x) / (d || 1)) * (rad + p.r * 0.6 - d);
          ent.y += ((ent.y - p.y) / (d || 1)) * (rad + p.r * 0.6 - d);
          hit = true;
        }
      }
      return hit ? { nx: 1, ny: 0 } : null;
    };

    for (const sp of COURIER_SPAWNS) {
      assert.equal(onRoad(sp.x, sp.y), true);
      const van = makeCar(sp.x, sp.y, "van", sp.angle, { courier: true, dir: sp.dir, speed: 135 });
      const nav = createCourierNavState(van);
      let minX = van.x;
      let maxX = van.x;
      let minY = van.y;
      let maxY = van.y;
      let seed = 1337;
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 0x100000000;
      };
      let totalDist = 0;
      let px = van.x;
      let py = van.y;
      for (let step = 0; step < 85 * 60; step++) {
        stepCourierVan(van, nav, 1 / 60, resolve, rand);
        assert.ok(van.x >= 160 && van.x <= WORLD.w - 160, `x=${van.x} out of bounds`);
        assert.ok(van.y >= 160 && van.y <= WORLD.h - 320, `y=${van.y} out of bounds`);
        minX = Math.min(minX, van.x);
        maxX = Math.max(maxX, van.x);
        minY = Math.min(minY, van.y);
        maxY = Math.max(maxY, van.y);
        totalDist += Math.hypot(van.x - px, van.y - py);
        px = van.x;
        py = van.y;
      }
      assert.ok(totalDist > 8000, `van stayed moving (${totalDist}px)`);
      assert.ok(maxX - minX > 400 && maxY - minY > 400, `van turned onto both H and V roads`);
    }

    // While pinned by player, stepCourierVan never snaps/teleports to a distant road
    const pinnedVan = makeCar(2120, 2120, "van", 0, { courier: true, dir: 1, speed: 0 });
    const pinnedNav = createCourierNavState(pinnedVan);
    const blockedResolve = (ent: { x: number; y: number }) => {
      ent.x = 2120;
      ent.y = 2120;
      return { nx: -1, ny: 0 };
    };
    for (let i = 0; i < 120; i++) {
      stepCourierVan(pinnedVan, pinnedNav, 1 / 60, blockedResolve, () => 0.9, true);
    }
    assert.ok(Math.hypot(pinnedVan.x - 2120, pinnedVan.y - 2120) < 10, "pinned van must not teleport away");
    assert.equal(pinnedNav.stuckStage, 0);

    // Unpinned first stall reverses dir on current axis without snapping to a different axis
    const stuckVan = makeCar(2120, 2120, "van", 0, { courier: true, dir: 1, speed: 0 });
    const stuckNav = createCourierNavState(stuckVan);
    for (let i = 0; i < 50; i++) {
      stepCourierVan(stuckVan, stuckNav, 1 / 60, blockedResolve, () => 0.9, false);
    }
    assert.equal(stuckVan.dir, -1);
    assert.equal(stuckNav.axis, "x");
    assert.equal(stuckVan.x, 2120);
  });

  it("releases held keys on keyup regardless of focused input target", () => {
    const held = new Set(["KeyW", "ArrowUp"]);
    releaseHeldKey(held, "KeyW", "w");
    assert.equal(held.has("KeyW"), false);
    releaseHeldKey(held, "ShiftLeft", "ArrowUp");
    assert.equal(held.has("ArrowUp"), false);

    const engineSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "engine.ts"), "utf8");
    const onKeyDownMatch = engineSrc.match(/function onKeyDown\([\s\S]*?\n  \}/);
    const onKeyUpMatch = engineSrc.match(/function onKeyUp\([\s\S]*?\n  \}/);
    assert.ok(onKeyDownMatch?.[0].includes("isEditableTarget"), "onKeyDown guards editable inputs");
    assert.equal(onKeyUpMatch?.[0].includes("isEditableTarget"), false, "onKeyUp must always release held keys");
  });

  it("escalates Heat-Tier patrols, roadblocks, interceptors, siren cadence, top speeds, and Pay-n-Spray/escape rewards", () => {
    // Assert final computed cop top speeds match or exceed main across Heat 1-5
    assert.equal(computeCopMaxSpeed(1, "experienced", false), 204);
    assert.ok(computeCopMaxSpeed(2, "experienced", true) >= 222);
    assert.ok(computeCopMaxSpeed(3, "experienced", false) >= 268);
    assert.ok(computeCopMaxSpeed(4, "experienced", false) >= 286);
    assert.ok(computeCopMaxSpeed(5, "experienced", false) >= 304);
    assert.ok(computeCopMaxSpeed(3, "experienced", true) > 268);
    assert.equal(computeCopMaxSpeed(1, "beginner", false), 138);
    assert.ok(computeCopMaxSpeed(3, "beginner", false) >= 186);
    assert.ok(computeCopMaxSpeed(4, "beginner", false) >= 196);
    assert.ok(computeCopMaxSpeed(5, "beginner", false) >= 206);
    const h0 = getHeatTierSpec(0, "experienced");
    const h1 = getHeatTierSpec(1, "experienced");
    const h2 = getHeatTierSpec(2, "experienced");
    const h3 = getHeatTierSpec(3, "experienced");
    const h5 = getHeatTierSpec(5, "experienced");

    assert.equal(h0.copsNeeded, 0);
    assert.equal(h1.copsNeeded, 1);
    assert.equal(h1.interceptors, 0);
    assert.equal(h1.roadblocks, 0);

    assert.equal(h2.copsNeeded, 2);
    assert.equal(h2.interceptors, 2);
    assert.ok(h2.sirenRateHz > h1.sirenRateHz);
    assert.ok(h2.speedBonus > h1.speedBonus);

    assert.ok(h3.roadblocks >= 1);
    assert.ok(h3.interceptors >= 1);
    assert.ok(h3.speedBonus > h2.speedBonus);
    assert.ok(h3.sirenRateHz > h2.sirenRateHz);
    assert.ok(h5.roadblocks >= h3.roadblocks);

    // Street escape rewards scale sharply at Heat 3+
    assert.equal(computeStreetEscapePayout(1), 0);
    assert.equal(computeStreetEscapePayout(2), 75);
    assert.ok(computeStreetEscapePayout(3) >= 180);
    assert.ok(computeStreetEscapePayout(5) > computeStreetEscapePayout(3));

    // Pay 'n' Spray yields net positive payout when shaking Heat 3+
    assert.equal(computePaySprayOutcome(3, 100).ok, false);
    const lowHeatSpray = computePaySprayOutcome(1, 500);
    assert.equal(lowHeatSpray.ok, true);
    assert.equal(lowHeatSpray.reward, 0);
    assert.equal(lowHeatSpray.net, -150);

    const highHeatSpray = computePaySprayOutcome(3, 500);
    assert.equal(highHeatSpray.ok, true);
    assert.ok(highHeatSpray.reward > 150);
    assert.ok(highHeatSpray.net > 0);
    assert.equal(highHeatSpray.respectGain, 1);
    assert.ok(computePaySprayOutcome(5, 500).net > highHeatSpray.net);
  });

  it("plays new WebAudio cues (stunt, checkpoint, heat, remote_horn) only when unmuted", (t) => {
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
    const winListeners = new Map<string, () => void>();
    let oscStarted = 0;

    class MockAudioCtx {
      currentTime = 0;
      state = "running";
      destination = {};
      createGain() {
        return {
          gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} },
          connect() {},
        };
      }
      createDynamicsCompressor() {
        return {
          threshold: { value: 0 },
          knee: { value: 0 },
          ratio: { value: 0 },
          attack: { value: 0 },
          release: { value: 0 },
          connect() {},
        };
      }
      createBuffer() {
        return {};
      }
      createBufferSource() {
        return { buffer: null, connect() {}, start() {} };
      }
      createOscillator() {
        return {
          type: "sine",
          frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} },
          connect() {},
          start() {
            oscStarted++;
          },
          stop() {},
        };
      }
      addEventListener() {}
      removeEventListener() {}
      resume() {
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
    }

    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        AudioContext: MockAudioCtx,
        addEventListener(type: string, fn: () => void) {
          winListeners.set(type, fn);
        },
        removeEventListener(type: string) {
          winListeners.delete(type);
        },
      },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { hidden: false, addEventListener() {}, removeEventListener() {} },
    });

    t.after(() => {
      destroyAudio();
      if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
      else delete (globalThis as Record<string, unknown>).window;
      if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
      else delete (globalThis as Record<string, unknown>).document;
    });

    setMuted(false);
    const uninstall = installAudioUnlock(() => true);
    winListeners.get("pointerup")?.();
    const baseline = oscStarted;

    sfx("stunt");
    sfx("checkpoint");
    sfx("heat");
    sfx("remote_horn");
    tickSiren(1000, 1.65);
    assert.ok(oscStarted > baseline + 6);

    const beforeMuted = oscStarted;
    setMuted(true);
    sfx("stunt");
    sfx("checkpoint");
    sfx("heat");
    sfx("remote_horn");
    assert.equal(oscStarted, beforeMuted);

    uninstall();
  });
});
