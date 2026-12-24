/** Canvas ground basis. Elevation is measured in projected pixels. */
export const ISO = [1, 0.5, -1, 0.5] as const;

/** World-unit size of one isometric grid tile (exact divisor of 4800x3600 and 96px roads). */
export const ISO_TILE = 48;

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

export interface CameraView {
  x: number;
  y: number;
  shakeX?: number;
  shakeY?: number;
}

/** Project a world point at elevation z into CSS screen pixels. */
export function worldToScreen(
  wx: number,
  wy: number,
  camera: CameraView,
  screenW: number,
  screenH: number,
  zoom: number,
  z = 0,
) {
  const sxOff = camera.shakeX ?? 0;
  const syOff = camera.shakeY ?? 0;
  const p = worldToIso(wx - camera.x + sxOff, wy - camera.y + syOff, z);
  return {
    sx: p.x * zoom + screenW / 2,
    sy: p.y * zoom + screenH / 2,
  };
}

/** Invert CSS screen pixels back into world ground coordinates at elevation z. */
export function screenToWorld(
  sx: number,
  sy: number,
  camera: CameraView,
  screenW: number,
  screenH: number,
  zoom: number,
  z = 0,
) {
  const safeZoom = zoom > 0 ? zoom : 1;
  const isoX = (sx - screenW / 2) / safeZoom;
  const isoY = (sy - screenH / 2) / safeZoom;
  const rel = isoToWorld(isoX, isoY, z);
  const sxOff = camera.shakeX ?? 0;
  const syOff = camera.shakeY ?? 0;
  return {
    x: rel.x + camera.x - sxOff,
    y: rel.y + camera.y - syOff,
  };
}

export interface IsoTilePick {
  tx: number;
  ty: number;
  x: number;
  y: number;
  cx: number;
  cy: number;
  wx: number;
  wy: number;
}

/** Snap a world coordinate to its isometric tile index and tile bounds. */
export function worldToIsoTile(
  wx: number,
  wy: number,
  tileSize = ISO_TILE,
  worldW = 4800,
  worldH = 3600,
): IsoTilePick {
  const maxTx = Math.max(0, Math.floor(worldW / tileSize) - 1);
  const maxTy = Math.max(0, Math.floor(worldH / tileSize) - 1);
  const tx = Math.max(0, Math.min(maxTx, Math.floor(wx / tileSize)));
  const ty = Math.max(0, Math.min(maxTy, Math.floor(wy / tileSize)));
  const x = tx * tileSize;
  const y = ty * tileSize;
  return { tx, ty, x, y, cx: x + tileSize / 2, cy: y + tileSize / 2, wx, wy };
}

/** Pick the isometric ground tile under CSS screen coordinates (sx, sy). */
export function screenToIsoTile(
  sx: number,
  sy: number,
  camera: CameraView,
  screenW: number,
  screenH: number,
  zoom: number,
  tileSize = ISO_TILE,
  worldW = 4800,
  worldH = 3600,
): IsoTilePick {
  const w = screenToWorld(sx, sy, camera, screenW, screenH, zoom, 0);
  return worldToIsoTile(w.x, w.y, tileSize, worldW, worldH);
}

export interface IsoPickCandidate<T = unknown> {
  x: number;
  y: number;
  z?: number;
  radius?: number;
  item: T;
}

/**
 * Pick the nearest elevated isometric target under screen coordinates (sx, sy).
 * Tests screen distance against each target's elevated visual center so taps on
 * car roofs, pedestrians, or shop fronts match what the player sees.
 */
export function pickIsoTarget<T>(
  sx: number,
  sy: number,
  camera: CameraView,
  screenW: number,
  screenH: number,
  zoom: number,
  candidates: readonly IsoPickCandidate<T>[],
  defaultRadius = 28,
): { item: T; screenDist: number } | null {
  let best: { item: T; screenDist: number } | null = null;
  for (const c of candidates) {
    const pt = worldToScreen(c.x, c.y, camera, screenW, screenH, zoom, c.z ?? 0);
    const d = Math.hypot(sx - pt.sx, sy - pt.sy);
    const lim = c.radius ?? defaultRadius;
    if (d <= lim && (!best || d < best.screenDist)) {
      best = { item: c.item, screenDist: d };
    }
  }
  return best;
}

/**
 * Exact 2:1 isometric ray-occlusion check: returns true when ground actor (px, py)
 * lies behind box (north/west) and projects underneath the box's extruded volume.
 */
export function isOccludedByIsoBox(px: number, py: number, box: IsoBox, boxHeight: number): boolean {
  if (!(px < box.minX || py < box.minY)) return false;
  const tMin = Math.max(0, box.minX - px, box.minY - py);
  const tMax = Math.min(boxHeight, box.maxX - px, box.maxY - py);
  return tMin <= tMax;
}

export function computeTargetZoom(
  inVehicle: boolean,
  speed: number,
  maxSpeed: number,
  boostLeft: number,
  userZoom = 1,
): number {
  const clampedUser = Math.max(0.75, Math.min(1.4, userZoom));
  if (!inVehicle) return Math.max(0.65, Math.min(1.85, 1.55 * clampedUser));
  const spdRatio = Math.min(1, Math.abs(speed) / Math.max(120, maxSpeed));
  const base = 1.0 - spdRatio * 0.1 - (boostLeft > 0 ? 0.08 : 0);
  return Math.max(0.65, Math.min(1.85, base * clampedUser));
}

export function computeLookahead(angle: number, slip: number, speed: number, boostLeft: number) {
  const head = angle - slip;
  const scale = boostLeft > 0 ? 0.42 : 0.3;
  const dist = Math.max(-90, Math.min(145, speed * scale));
  return { x: Math.cos(head) * dist, y: Math.sin(head) * dist };
}

export function stepCameraFollow(
  cam: { x: number; y: number; zoom: number },
  target: { x: number; y: number; zoom: number },
  dt: number,
  followRate = 5.6,
  zoomRate = 6.5,
) {
  const kf = 1 - Math.exp(-followRate * dt);
  const kz = 1 - Math.exp(-zoomRate * dt);
  cam.x += (target.x - cam.x) * kf;
  cam.y += (target.y - cam.y) * kf;
  cam.zoom += (target.zoom - cam.zoom) * kz;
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
  { name: "Harbor Docks", code: "HD-01", sector: "Pier & Slipways", x: 0, y: 2400, w: 4800, h: 1200, neon: "#47f5ef", crew: "Tide", hub: { x: 2448, y: 2848 } },
  { name: "Bricktown Pizzerias", code: "BP-02", sector: "Brick Oven Strip", x: 0, y: 0, w: 1600, h: 2400, neon: "#ff9954", crew: "Slice", hub: { x: 848, y: 1648 } },
  { name: "Neon Row", code: "NR-03", sector: "Arcade & Club Row", x: 1600, y: 0, w: 1600, h: 2400, neon: "#ff67ce", crew: "Pulse", hub: { x: 2448, y: 848 } },
  { name: "Foundry Yards", code: "FY-04", sector: "Smelter & Rail Yards", x: 3200, y: 0, w: 1600, h: 2400, neon: "#ffda59", crew: "Alloy", hub: { x: 3648, y: 1648 } },
] as const;

export function dispatchContract(index: number) {
  const kinds = ["Delivery", "Escape", "Turf run"] as const;
  const kind = kinds[index % kinds.length];
  const from = MAYHEM_DISTRICTS[index % MAYHEM_DISTRICTS.length];
  const to = MAYHEM_DISTRICTS[(index + 1) % MAYHEM_DISTRICTS.length];
  return { kind, from, to, pay: kind === "Delivery" ? 300 : 450 };
}

export function dispatchFlavor(contract: ReturnType<typeof dispatchContract>) {
  return `${contract.from.crew} (${contract.from.code}) → ${contract.to.crew} (${contract.to.code})`;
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

