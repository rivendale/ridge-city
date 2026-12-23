import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSave, writeSave } from "../src/game/save.ts";
import { ISO, isoHeading, isoToWorld, worldToIso } from "../src/game/iso.ts";
import { DISTRICTS, WORLD, dispatchContract, dispatchStep, districtAt, makeWorld, onRoad } from "../src/game/world.ts";

test("2:1 canvas axes agree with point projection, height and navigation", () => {
  const [a, b, c, d] = ISO;
  assert.deepEqual(worldToIso(2, 0), { x: 2, y: 1 });
  assert.deepEqual(worldToIso(0, 2), { x: -2, y: 1 });
  assert.deepEqual(worldToIso(20, 20, 10), { x: 0, y: 10 });
  for (const [x, y] of [[0, 0], [4800, 3600], [-9.5, 24], [3, -17]]) {
    const p = worldToIso(x, y);
    assert.deepEqual(p, { x: a * x + c * y, y: b * x + d * y });
    assert.deepEqual(isoToWorld(p.x, p.y), { x, y });
    assert.equal(isoHeading(x, y), Math.atan2(p.y, p.x));
  }
  assert.deepEqual(isoToWorld(0, -1), { x: -1, y: -1 });
  assert.deepEqual(isoToWorld(1, 0), { x: 0.5, y: -0.5 });
});

test("four districts partition the city and have accessible road pickups", () => {
  const { buildings, props } = makeWorld();
  assert.deepEqual(DISTRICTS.map(d => d.name), ["Harbor Docks", "Bricktown Pizzerias", "Neon Row", "Foundry Yards"]);
  for (const x of [0, 1599, 1600, 3199, 3200, WORLD.w - 1]) {
    for (const y of [0, 2399, 2400, WORLD.h - 1]) {
      assert.equal(DISTRICTS.filter(d => x >= d.x && x < d.x + d.w && y >= d.y && y < d.y + d.h).length, 1);
    }
  }
  for (const { name, hub: { x, y } } of DISTRICTS) {
    assert.equal(districtAt(x, y), name);
    assert.ok(onRoad(x, y));
    assert.ok(!buildings.some(b => x >= b.x - 20 && x <= b.x + b.w + 20 && y >= b.y - 20 && y <= b.y + b.h + 20));
    assert.ok(!props.some(p => p.block && Math.hypot(p.x - x, p.y - y) < p.r + 20));
  }
});

test("Dispatch chains all four districts and cycles through three contract types", () => {
  const routes = Array.from({ length: 12 }, (_, i) => dispatchContract(i));
  assert.equal(new Set(routes.map(r => r.kind + r.from.name)).size, 12);
  for (const [i, route] of routes.entries()) {
    assert.notEqual(route.from, route.to);
    assert.equal(route.to, dispatchContract(i + 1).from);
    assert.ok(route.pay > 0);
    assert.equal(dispatchStep(route.kind, false, 0, false, 0, 0), "travel");
    assert.equal(dispatchStep(route.kind, false, 53, true, 0, 0), "travel");
    assert.equal(dispatchStep(route.kind, false, 52, true, 0, 0), "pickup");
    assert.equal(dispatchStep(route.kind, true, 52, true, 0, 1), "complete");
  }
  assert.equal(dispatchStep("Escape", true, 0, true, 1, 0), "loseHeat");
  assert.equal(dispatchStep("Turf run", true, 0, true, 0, 0), "expired");
  assert.equal(dispatchStep("Turf run", true, 200, false, 0, -1), "expired");
});

test("District Control saves restore the next dispatch and discard invalid progress", (t) => {
  let raw;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => raw, setItem: (_, value) => { raw = value; } },
  });

  const controlled = [dispatchContract(0).to.name, dispatchContract(1).to.name];
  writeSave({ controlled, dispatchIndex: 2 });
  const saved = loadSave();
  assert.deepEqual(saved.controlled, controlled);
  assert.equal(saved.dispatchIndex, 2);
  assert.equal(dispatchContract(saved.dispatchIndex).kind, "Turf run");
  assert.equal(dispatchContract(saved.dispatchIndex).from.name, controlled[1]);

  writeSave({ controlled: [...controlled, null, "DOCKS", controlled[0]], dispatchIndex: 2.8 });
  assert.deepEqual(loadSave().controlled, controlled);
  assert.equal(loadSave().dispatchIndex, 2);
  for (const dispatchIndex of [undefined, -1, "3", 1e30]) {
    writeSave({ dispatchIndex });
    assert.deepEqual(loadSave().controlled, []);
    assert.equal(loadSave().dispatchIndex, 0);
  }
});
