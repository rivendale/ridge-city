import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ISO, ISO_TILE, worldToIso, isoToWorld, isoBoxFaces, isoDiamond, sortIsoDepth,
  worldToScreen, screenToWorld, worldToIsoTile, screenToIsoTile, pickIsoTarget,
  isOccludedByIsoBox, computeTargetZoom, computeLookahead, stepCameraFollow,
  MAYHEM_DISTRICTS, dispatchContract, dispatchFlavor, dispatchStep,
} from "#iso";

test("2:1 projection matches the canvas basis and inverts at any elevation", () => {
  assert.deepEqual(ISO, [1, 0.5, -1, 0.5]);
  for (const [x, y, z] of [[0, 0, 0], [4800, 3600, 0], [-21.35, 83.7, 12.1], [0.03, -0.1, 97]]) {
    const p = worldToIso(x, y, z);
    assert.equal(p.x, ISO[0] * x + ISO[2] * y);
    assert.equal(p.y, ISO[1] * x + ISO[3] * y - z);
    const back = isoToWorld(p.x, p.y, z);
    assert.ok(Math.hypot(back.x - x, back.y - y) < 1e-10);
  }
});

test("box walls meet the diamond footprint and roof at the front edge", () => {
  const base = isoDiamond(0, 0, 20);
  assert.deepEqual(base.map(p => [p.x, p.y]), [[0,0], [20,10], [0,20], [-20,10]]);
  const { roof, left, right } = isoBoxFaces(0, 0, 20, 20, 8);
  assert.deepEqual(roof[2], { x: 0, y: 12 });
  assert.deepEqual(left.slice(1, 3), [roof[2], base[2]]);
  assert.deepEqual([right[0], right[3]], [roof[2], base[2]]);
});

test("dispatch chains four different destinations and returns to the harbor", () => {
  const routes = Array.from({ length: 4 }, (_, i) => dispatchContract(i));
  assert.deepEqual(routes.map(r => r.to.name), [
    "Bricktown Pizzerias", "Neon Row", "Foundry Yards", "Harbor Docks",
  ]);
  for (const [i, r] of routes.entries()) {
    assert.equal(r.from, MAYHEM_DISTRICTS[i]);
    assert.equal(r.to, dispatchContract(i + 1).from);
    assert.notEqual(r.from, r.to);
    assert.ok(r.pay > 0);
    assert.equal(dispatchStep(r.kind, false, 0, false, 0, 0), "travel");
    assert.equal(dispatchStep(r.kind, false, 53, true, 0, 0), "travel");
    assert.equal(dispatchStep(r.kind, false, 52, true, 0, 0), "pickup");
    assert.equal(dispatchStep(r.kind, true, 0, false, 0, 1), "travel");
    assert.equal(dispatchStep(r.kind, true, 0, true, 0, 1), "complete");
  }
});

test("escape requires losing heat and turf runs expire even at the drop", () => {
  assert.equal(dispatchStep("Escape", true, 10, true, 1, 0), "loseHeat");
  assert.equal(dispatchStep("Escape", true, 10, true, 0, 0), "complete");
  assert.equal(dispatchStep("Turf run", true, 0, true, 0, 0), "expired");
  assert.equal(dispatchStep("Turf run", true, 200, false, 0, -0.01), "expired");
});

test("sortIsoDepth draws actors in front of south/east walls after wide buildings and hides north/west actors behind them", () => {
  const bldg = { id: "bldg", minX: 0, maxX: 200, minY: 0, maxY: 100 };
  // Intentionally placed so naive center-depth (minX+maxX+minY+maxY) gets BOTH wrong:
  // southActor center-depth = 280 < bldg 300, northActor center-depth = 320 > bldg 300.
  const southActor = { id: "south", minX: 22, maxX: 38, minY: 102, maxY: 118 };
  const eastActor = { id: "east", minX: 202, maxX: 218, minY: 32, maxY: 48 };
  const northActor = { id: "north", minX: 162, maxX: 178, minY: -18, maxY: -2 };
  const westActor = { id: "west", minX: -18, maxX: -2, minY: 42, maxY: 58 };

  const ordered = sortIsoDepth([southActor, bldg, eastActor, northActor, westActor]).map((x) => x.id);
  const idx = (id) => ordered.indexOf(id);
  assert.ok(idx("north") < idx("bldg"), "actor behind north wall (depth 320 > 300) draws before building");
  assert.ok(idx("west") < idx("bldg"), "actor behind west wall draws before building");
  assert.ok(idx("bldg") < idx("south"), "actor in front of south wall (depth 280 < 300) draws after 200x100 building");
  assert.ok(idx("bldg") < idx("east"), "actor in front of east wall draws after building");
});

test("worldToScreen <-> screenToWorld round-trips across zoom, shake, and elevation", () => {
  const cam = { x: 2448, y: 2848, shakeX: 2.5, shakeY: -1.5 };
  for (const zoom of [0.75, 1, 1.55]) {
    for (const [wx, wy, z] of [[2448, 2848, 0], [2920, 2680, 10], [848, 1648, 24]]) {
      const { sx, sy } = worldToScreen(wx, wy, cam, 960, 540, zoom, z);
      const back = screenToWorld(sx, sy, cam, 960, 540, zoom, z);
      assert.ok(Math.hypot(back.x - wx, back.y - wy) < 1e-9);
    }
  }
});

test("screenToIsoTile snaps accurately to 48px isometric tiles and clamps to world bounds", () => {
  assert.equal(ISO_TILE, 48);
  const cam = { x: 2880, y: 2700, shakeX: 0, shakeY: 0 };
  const target = { x: 2920, y: 2680 };
  const { sx, sy } = worldToScreen(target.x, target.y, cam, 1280, 720, 1.55, 0);
  const tile = screenToIsoTile(sx, sy, cam, 1280, 720, 1.55);
  assert.deepEqual({ tx: tile.tx, ty: tile.ty, x: tile.x, y: tile.y }, {
    tx: Math.floor(target.x / 48),
    ty: Math.floor(target.y / 48),
    x: 60 * 48,
    y: 55 * 48,
  });
  const oob = worldToIsoTile(-200, 99999);
  assert.equal(oob.tx, 0);
  assert.equal(oob.ty, 74);
});

test("pickIsoTarget hits elevated visual centers and ignores distant misses", () => {
  const cam = { x: 2900, y: 2680, shakeX: 0, shakeY: 0 };
  const mack = { x: 2920, y: 2680, z: 10, radius: 30, item: "mack" };
  const car = { x: 2920, y: 2660, z: 6, radius: 28, item: "coupe" };
  const mackVisual = worldToScreen(mack.x, mack.y, cam, 960, 540, 1.55, mack.z);
  const hit = pickIsoTarget(mackVisual.sx, mackVisual.sy, cam, 960, 540, 1.55, [mack, car]);
  assert.equal(hit?.item, "mack");
  const miss = pickIsoTarget(mackVisual.sx + 200, mackVisual.sy + 200, cam, 960, 540, 1.55, [mack, car]);
  assert.equal(miss, null);
});

test("isOccludedByIsoBox detects actors behind north/west walls within building height", () => {
  const box = { minX: 100, maxX: 300, minY: 100, maxY: 200 };
  assert.equal(isOccludedByIsoBox(150, 80, box, 60), true, "just north of north wall");
  assert.equal(isOccludedByIsoBox(80, 150, box, 60), true, "just west of west wall");
  assert.equal(isOccludedByIsoBox(150, 20, box, 60), false, "far north clears roof height");
  assert.equal(isOccludedByIsoBox(150, 210, box, 60), false, "in front of south wall");
  assert.equal(isOccludedByIsoBox(310, 150, box, 60), false, "in front of east wall");
});

test("camera follow and zoom damping stay smooth and clamped", () => {
  const footZoom = computeTargetZoom(false, 0, 1, 0, 1);
  const slowCarZoom = computeTargetZoom(true, 40, 300, 0, 1);
  const fastBoostZoom = computeTargetZoom(true, 300, 300, 0.5, 1);
  assert.equal(footZoom, 1.55);
  assert.ok(slowCarZoom < footZoom && fastBoostZoom < slowCarZoom);
  assert.equal(computeTargetZoom(false, 0, 1, 0, 9), 1.85);
  assert.equal(computeTargetZoom(true, 300, 300, 1, 0.1), 0.65);

  const look = computeLookahead(0, 0, 300, 0.5);
  assert.ok(look.x > 100 && Math.abs(look.y) < 1e-9);

  const cam = { x: 0, y: 0, zoom: 1.55 };
  stepCameraFollow(cam, { x: 100, y: 50, zoom: 1.0 }, 1 / 60);
  assert.ok(cam.x > 0 && cam.x < 100);
  assert.ok(cam.y > 0 && cam.y < 50);
  assert.ok(cam.zoom < 1.55 && cam.zoom > 1.0);
});

test("Mayhem districts expose sector codes and dispatch flavor", () => {
  for (const d of MAYHEM_DISTRICTS) {
    assert.match(d.code, /^[A-Z]{2}-0[1-4]$/);
    assert.ok(d.sector.length > 0);
  }
  const c = dispatchContract(0);
  assert.equal(dispatchFlavor(c), "Tide (HD-01) → Slice (BP-02)");
});

test("engine and draw wire isometric tile picking, camera damping, occlusion sightline, and audio unlock", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const engineSrc = readFileSync(join(root, "src/game/engine.ts"), "utf8");
  const drawSrc = readFileSync(join(root, "src/game/draw.ts"), "utf8");
  assert.match(engineSrc, /stepCameraFollow\(/);
  assert.match(engineSrc, /screenToIsoTile\(/);
  assert.match(engineSrc, /pickIsoTarget\(/);
  assert.match(engineSrc, /installAudioUnlock\(/);
  assert.match(drawSrc, /isOccludedByIsoBox\(/);
  assert.match(drawSrc, /drawDistrictHubs\(/);
});
