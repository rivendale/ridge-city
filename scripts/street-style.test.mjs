import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeIntersectionCrosswalks,
  computeNightFactor,
  computeRoadBlockSegments,
  computeVehicleLightSpec,
} from "../src/game/streetStyle.ts";

describe("street contrast & vehicle lighting helpers", () => {
  it("computes 4-sided crosswalk stripes for interior intersections and clips boundary edges", () => {
    const interior = computeIntersectionCrosswalks(800, 800, 96, 4800, 3600);
    assert.equal(interior.length, 20);
    for (const r of interior) {
      const insideBox = r.x >= 800 && r.x + r.w <= 896 && r.y >= 800 && r.y + r.h <= 896;
      assert.equal(insideBox, false, "crosswalk stripes sit on approaches, not inside the center box");
    }

    const originCorner = computeIntersectionCrosswalks(0, 0, 96, 4800, 3600);
    assert.equal(originCorner.length, 10, "origin intersection skips negative north/west approaches");
    assert.ok(originCorner.every((r) => r.x >= 0 && r.y >= 0));

    const farCorner = computeIntersectionCrosswalks(4400, 3200, 96, 4496, 3296);
    assert.equal(farCorner.length, 10, "east/south world edge clips out-of-bounds approaches");
    assert.ok(farCorner.every((r) => r.x + r.w <= 4496 && r.y + r.h <= 3296));

    const negCorner = computeIntersectionCrosswalks(-20, -20, 96, 4800, 3600);
    assert.ok(negCorner.every((r) => r.x >= 0 && r.y >= 0));
  });

  it("breaks road spans cleanly between intersections and stops centerlines before crosswalks", () => {
    assert.deepEqual(computeRoadBlockSegments(1200, 0, 96, 0), []);
    assert.deepEqual(computeRoadBlockSegments(1200, -400, 96, 0), []);
    assert.deepEqual(computeRoadBlockSegments(0, 400, 96, 0), []);

    const curbSpans = computeRoadBlockSegments(1200, 400, 96, 0);
    assert.deepEqual(curbSpans, [
      [96, 400],
      [496, 800],
      [896, 1200],
    ]);

    const lineSpans = computeRoadBlockSegments(1200, 400, 96, 20);
    assert.deepEqual(lineSpans, [
      [116, 380],
      [516, 780],
      [916, 1180],
    ]);

    const crosswalks = computeIntersectionCrosswalks(400, 400, 96, 1200, 1200);
    for (const [s, e] of lineSpans) {
      for (const r of crosswalks) {
        if (r.y >= 400 && r.y + r.h <= 496) {
          assert.equal(e > r.x && s < r.x + r.w, false, "centerline must stay disjoint from crosswalks");
        }
      }
    }
  });

  it("keeps night beams distinct from traffic and clamps the fade at both ends", () => {
    const alpha = (isPlayer, night) =>
      computeVehicleLightSpec({ isPlayer, active: true, speed: 150, panic: 0, night }).headlightAlpha;
    for (const [player, day, night] of [[true, 0.24, 0.64], [false, 0.13, 0.4]]) {
      assert.equal(alpha(player, -1), day);
      assert.equal(alpha(player, computeNightFactor(16)), day);
      assert.ok(Math.abs(alpha(player, computeNightFactor(19)) - (day + night) / 2) < 1e-6);
      assert.equal(alpha(player, computeNightFactor(23)), night);
      assert.equal(alpha(player, 1), night);
    }
  });

  it("scales vehicle headlight and taillight specs by occupancy, braking, and time of day", () => {
    assert.equal(computeNightFactor(14), 0);
    assert.equal(computeNightFactor(22), 0.72);
    assert.ok(Math.abs(computeNightFactor(19) - 0.36) < 1e-6);

    const parked = computeVehicleLightSpec({ isPlayer: false, active: false, speed: 0, panic: 0, night: 0.72 });
    assert.equal(parked.headlightAlpha, 0);
    assert.equal(parked.taillightAlpha, 0);

    const dayPlayer = computeVehicleLightSpec({ isPlayer: true, active: true, speed: 180, panic: 0, night: 0 });
    const nightPlayer = computeVehicleLightSpec({ isPlayer: true, active: true, speed: 180, panic: 0, night: 0.72 });
    const reversingTraffic = computeVehicleLightSpec({ isPlayer: false, active: true, speed: -20, panic: 0, night: 0 });

    assert.ok(nightPlayer.headlightAlpha > dayPlayer.headlightAlpha);
    assert.ok(nightPlayer.beamLength > dayPlayer.beamLength);
    assert.equal(dayPlayer.braking, false);
    assert.equal(reversingTraffic.braking, true);
    assert.ok(reversingTraffic.taillightAlpha > dayPlayer.taillightAlpha);
  });
});
