import type { Rect } from "./types";

export const STREET_COLORS = {
  sidewalk: "#4a5058",
  sidewalkOuter: "#282c32",
  curbHighlight: "#7d8690",
  gutterShadow: "rgba(8, 10, 14, 0.55)",
  asphaltGlaze: "rgba(12, 16, 22, 0.22)",
  centerline: "rgba(220, 182, 58, 0.88)",
  crosswalkShadow: "rgba(8, 10, 14, 0.38)",
  crosswalkPaint: "#e3e8ee",
} as const;

export interface VehicleLightSpec {
  headlightAlpha: number;
  beamLength: number;
  beamSpread: number;
  taillightAlpha: number;
  taillightRadius: number;
  braking: boolean;
}

/** Normalize time-of-day hour into [0, 0.72] darkness factor. */
export function computeNightFactor(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  if (h > 20 || h < 6) return 0.72;
  if (h > 18) return ((h - 18) / 2) * 0.72;
  if (h < 8) return ((8 - h) / 2) * 0.72;
  return 0;
}

/** Build 4-way zebra crosswalk stripe rects around an intersection box. */
export function computeIntersectionCrosswalks(
  ix: number,
  iy: number,
  roadWidth = 96,
  worldW = 4800,
  worldH = 3600,
): Rect[] {
  if (roadWidth <= 0 || worldW <= 0 || worldH <= 0) return [];
  const rects: Rect[] = [];
  const barW = 8;
  const barLen = 13;
  const gapFromBox = 3;
  const margin = Math.min(8, Math.max(0, Math.floor((roadWidth - barW) / 2)));
  const span = Math.max(barW, roadWidth - margin * 2);
  const count = Math.max(1, Math.floor((span - barW) / 18) + 1);
  const stepPitch = count > 1 ? (span - barW) / (count - 1) : 0;
  const offsets: number[] = [];
  for (let i = 0; i < count; i++) {
    offsets.push(Math.round(margin + i * stepPitch));
  }

  const northY = iy - gapFromBox - barLen;
  if (northY >= 0 && northY + barLen <= worldH) {
    for (const off of offsets) {
      const sx = ix + off;
      if (sx >= 0 && sx + barW <= worldW) {
        rects.push({ x: sx, y: northY, w: barW, h: barLen });
      }
    }
  }

  const southY = iy + roadWidth + gapFromBox;
  if (southY >= 0 && southY + barLen <= worldH) {
    for (const off of offsets) {
      const sx = ix + off;
      if (sx >= 0 && sx + barW <= worldW) {
        rects.push({ x: sx, y: southY, w: barW, h: barLen });
      }
    }
  }

  const westX = ix - gapFromBox - barLen;
  if (westX >= 0 && westX + barLen <= worldW) {
    for (const off of offsets) {
      const sy = iy + off;
      if (sy >= 0 && sy + barW <= worldH) {
        rects.push({ x: westX, y: sy, w: barLen, h: barW });
      }
    }
  }

  const eastX = ix + roadWidth + gapFromBox;
  if (eastX >= 0 && eastX + barLen <= worldW) {
    for (const off of offsets) {
      const sy = iy + off;
      if (sy >= 0 && sy + barW <= worldH) {
        rects.push({ x: eastX, y: sy, w: barLen, h: barW });
      }
    }
  }

  return rects;
}

/** Return [start, end] road spans between intersections along an axis. */
export function computeRoadBlockSegments(
  totalLength: number,
  step = 400,
  roadWidth = 96,
  inset = 0,
): [number, number][] {
  if (step <= 0 || totalLength <= 0) return [];
  const spans: [number, number][] = [];
  for (let pos = 0; pos < totalLength; pos += step) {
    const start = pos + roadWidth + inset;
    const end = Math.min(totalLength, pos + step - inset);
    if (end > start) spans.push([start, end]);
  }
  return spans;
}

/** Compute grounded headlight & taillight parameters for a vehicle. */
export function computeVehicleLightSpec(opts: {
  isPlayer: boolean;
  active: boolean;
  speed: number;
  panic: number;
  night: number;
}): VehicleLightSpec {
  if (!opts.active) {
    return {
      headlightAlpha: 0,
      beamLength: 0,
      beamSpread: 0,
      taillightAlpha: 0,
      taillightRadius: 0,
      braking: false,
    };
  }
  const nightNorm = Math.max(0, Math.min(1, opts.night / 0.72));
  const braking = opts.panic > 0 || opts.speed < -8;
  const headlightAlpha = opts.isPlayer
    ? 0.24 + nightNorm * 0.34
    : 0.13 + nightNorm * 0.24;
  const beamLength = opts.isPlayer
    ? 78 + nightNorm * 36
    : 48 + nightNorm * 24;
  const beamSpread = opts.isPlayer
    ? 18 + nightNorm * 8
    : 12 + nightNorm * 5;
  const taillightAlpha = braking
    ? 0.56 + nightNorm * 0.24
    : opts.isPlayer
      ? 0.26 + nightNorm * 0.24
      : 0.18 + nightNorm * 0.2;
  const taillightRadius = braking ? 12 : opts.isPlayer ? 8.5 : 7;

  return {
    headlightAlpha,
    beamLength,
    beamSpread,
    taillightAlpha,
    taillightRadius,
    braking,
  };
}
