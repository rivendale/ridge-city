import test from "node:test";
import assert from "node:assert/strict";
import {
  ISO, worldToIso, isoToWorld, isoBoxFaces, isoDiamond, sortIsoDepth,
  MAYHEM_DISTRICTS, dispatchContract, dispatchStep,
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
