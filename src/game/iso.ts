/** Canvas ground basis. Elevation is measured in projected pixels. */
export const ISO = [1, 0.5, -1, 0.5] as const;

export function worldToIso(x: number, y: number, z = 0) {
  return { x: x - y, y: (x + y) / 2 - z };
}

export function isoToWorld(x: number, y: number, z = 0) {
  return { x: y + z + x / 2, y: y + z - x / 2 };
}

export function isoHeading(dx: number, dy: number) {
  const p = worldToIso(dx, dy);
  return Math.atan2(p.y, p.x);
}

/** Project a footprint clockwise from its north corner. */
export function isoDiamond(x: number, y: number, w: number, h = w, z = 0) {
  return [
    worldToIso(x, y, z), worldToIso(x + w, y, z),
    worldToIso(x + w, y + h, z), worldToIso(x, y + h, z),
  ] as const;
}

export function isoBoxFaces(x: number, y: number, w: number, h: number, z: number) {
  const base = isoDiamond(x, y, w, h);
  const roof = isoDiamond(x, y, w, h, z);
  return {
    roof,
    left: [roof[3], roof[2], base[2], base[3]],
    right: [roof[2], roof[1], base[1], base[2]],
  };
}

export const MAYHEM_DISTRICTS = [
  { name: "Harbor Docks", x: 0, y: 2400, w: 4800, h: 1200, neon: "#47f5ef", crew: "Tide", hub: { x: 2448, y: 2848 } },
  { name: "Bricktown Pizzerias", x: 0, y: 0, w: 1600, h: 2400, neon: "#ff9954", crew: "Slice", hub: { x: 848, y: 1648 } },
  { name: "Neon Row", x: 1600, y: 0, w: 1600, h: 2400, neon: "#ff67ce", crew: "Pulse", hub: { x: 2448, y: 848 } },
  { name: "Foundry Yards", x: 3200, y: 0, w: 1600, h: 2400, neon: "#ffda59", crew: "Alloy", hub: { x: 3648, y: 1648 } },
] as const;

export function dispatchContract(index: number) {
  const kinds = ["Delivery", "Escape", "Turf run"] as const;
  const kind = kinds[index % kinds.length];
  const from = MAYHEM_DISTRICTS[index % MAYHEM_DISTRICTS.length];
  const to = MAYHEM_DISTRICTS[(index + 1) % MAYHEM_DISTRICTS.length];
  return { kind, from, to, pay: kind === "Delivery" ? 300 : 450 };
}

export function dispatchStep(
  kind: ReturnType<typeof dispatchContract>["kind"], pickedUp: boolean,
  distance: number, driving: boolean, wanted: number, seconds: number,
) {
  if (pickedUp && kind === "Turf run" && seconds <= 0) return "expired";
  if (!driving || distance > 52) return "travel";
  if (!pickedUp) return "pickup";
  if (kind === "Escape" && wanted > 0) return "loseHeat";
  return "complete";
}

export interface IsoBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Exact 2:1 isometric painter's order for axis-aligned ground footprints.
 * Item A must draw before B whenever their screen-X spans overlap and A lies
 * strictly behind B along either world axis (A.maxX <= B.minX or A.maxY <= B.minY).
 */
export function sortIsoDepth<T extends IsoBox>(items: readonly T[]): T[] {
  const n = items.length;
  if (n <= 1) return items.slice();
  const centerDepth = items.map((it) => it.minX + it.maxX + it.minY + it.maxY);
  const sMin = items.map((it) => it.minX - it.maxY);
  const sMax = items.map((it) => it.maxX - it.minY);
  const adj: number[][] = Array.from({ length: n }, () => []);
  const indeg = new Int32Array(n);

  for (let i = 0; i < n; i++) {
    const a = items[i];
    for (let j = i + 1; j < n; j++) {
      if (sMax[i] <= sMin[j] || sMax[j] <= sMin[i]) continue;
      const b = items[j];
      const aBehindB = a.maxX <= b.minX || a.maxY <= b.minY;
      const bBehindA = b.maxX <= a.minX || b.maxY <= a.minY;
      if (aBehindB && !bBehindA) {
        adj[i].push(j);
        indeg[j]++;
      } else if (bBehindA && !aBehindB) {
        adj[j].push(i);
        indeg[i]++;
      }
    }
  }

  const done = new Uint8Array(n);
  const out: T[] = [];
  for (let step = 0; step < n; step++) {
    let pick = -1;
    let bestDepth = Infinity;
    for (let i = 0; i < n; i++) {
      if (done[i] || indeg[i] !== 0) continue;
      if (centerDepth[i] < bestDepth) {
        bestDepth = centerDepth[i];
        pick = i;
      }
    }
    // Break any penetrating-box cycle deterministically by lowest center depth.
    if (pick === -1) {
      for (let i = 0; i < n; i++) {
        if (done[i]) continue;
        if (centerDepth[i] < bestDepth) {
          bestDepth = centerDepth[i];
          pick = i;
        }
      }
    }
    done[pick] = 1;
    out.push(items[pick]);
    for (const next of adj[pick]) indeg[next]--;
  }
  return out;
}

