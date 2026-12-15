import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const engine = readFileSync(join(root, "src/game/engine.ts"), "utf8");
const types = readFileSync(join(root, "src/game/types.ts"), "utf8");
const world = readFileSync(join(root, "src/game/world.ts"), "utf8");

describe("wanted-star cooldown", () => {
  it("tracks per police car when it last added a wanted star", () => {
    assert.match(types, /wantedStarAt: number;/);
    assert.match(world, /wantedStarAt: -1,/);
  });

  it("lets a police car add at most one wanted star per 1000 ms", () => {
    assert.match(engine, /const WANTED_STAR_COOLDOWN_SEC = 1;/);
    assert.match(
      engine,
      /if \(simTime - c\.wantedStarAt >= WANTED_STAR_COOLDOWN_SEC\) \{[\s\S]*?c\.wantedStarAt = simTime;[\s\S]*?bumpWanted\(Math\.min\(5, player\.wanted \+ 1\)\);/,
    );
  });
});
