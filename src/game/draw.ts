import { worldToIso, isoHeading, isoBoxFaces, isOccludedByIsoBox, sortIsoDepth, type IsoBox } from "#iso";
import type {
  Building,
  Envelope,
  Marker,
  Particle,
  Ped,
  Prop,
  Skid,
  Vehicle,
} from "./types";
import { computeRadarCenter, readSafeAreaInsets } from "./safeArea";
import {
  STREET_COLORS,
  computeIntersectionCrosswalks,
  computeNightFactor,
  computeRoadBlockSegments,
  computeVehicleLightSpec,
} from "./streetStyle";
import { CHOP_SHOP, DISTRICTS, GARAGE_BAY, GARAGE_DROP, ISO_TILE, MOTEL, PAY_SPRAY, PIER_DROP, ROAD, STEP, STUNT_RAMPS, WORLD, carStats, hash, inGaragePark } from "./world";
import { colorIdxToCarColor, vehicleKindToCarType, type InterpolatedRemotePlayer } from "./worldMp";

export interface DrawState {
  buildings: Building[];
  parks: { x: number; y: number; w: number; h: number }[];
  parked: Vehicle[];
  cops: Vehicle[];
  traffic: Vehicle[];
  peds: Ped[];
  markers: Marker[];
  envelopes: Envelope[];
  props: Prop[];
  skids: Skid[];
  particles: Particle[];
  braking: boolean;
  boostLeft: number;
  player: { x: number; y: number; angle: number; vehicle: Vehicle | null; wanted: number };
  camera: { x: number; y: number; shakeX: number; shakeY: number };
  hour: number;
  vs: { w: number; h: number; zoom?: number };
  nav: { x: number; y: number } | null;
  lift: number;
  fare: boolean;
  enhanced?: boolean;
  reducedMotion?: boolean;
  isTouchLayout?: boolean;
  controlled?: string[];
  dispatchRoute?: {
    from: { x: number; y: number; neon: string; crew: string };
    to: { x: number; y: number; neon: string; crew: string };
    kind: string;
  } | null;
  hoverTile?: { x: number; y: number; size: number } | null;
  tapPing?: { x: number; y: number; size: number; alpha: number } | null;
  remotePlayers?: InterpolatedRemotePlayer[];
  courierVan?: { vehicle: Vehicle; armor: number; maxArmor: number } | null;
  briefcase?: { x: number; y: number } | null;
  trialCheckpoints?: { points: readonly { x: number; y: number }[]; index: number } | null;
  activeRampId?: string | null;
  sirenRate?: number;
}

// Match the JPEG averages so individual decodes don't flash the whole street.
const surfaceColors = { asphalt: "#545554", grass: "#484129", water: "#182829" };
type Surface = keyof typeof surfaceColors;
type Assets = Record<Surface, CanvasPattern | string> & {
  props: (HTMLImageElement | undefined)[];
};

function fallbackSurface(ctx: CanvasRenderingContext2D, surface: Surface) {
  const tile = document.createElement("canvas");
  tile.width = tile.height = 32;
  const brush = tile.getContext("2d");
  const color = surfaceColors[surface];
  if (!brush) return color;
  brush.fillStyle = color;
  brush.fillRect(0, 0, 32, 32);
  // Short ripples, grass blades or grit. Build once, anchored in world space.
  const width = surface === "water" ? 7 : 1;
  const height = surface === "grass" ? 3 : 1;
  for (let i = 0; i < (surface === "water" ? 6 : 48); i++) {
    brush.fillStyle = i % 2 ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.14)";
    const seed = hash(i, 17);
    brush.fillRect(seed % (33 - width), (seed >>> 8) % (33 - height), width, height);
  }
  return ctx.createPattern(tile, "repeat") ?? color;
}

function loadImage(file: string, install: (img: HTMLImageElement) => void) {
  const img = new Image();
  img.src = import.meta.env.BASE_URL + "game/" + file;
  // A missing or corrupt file leaves only its own fallback in place.
  void img.decode().then(() => install(img), () => {});
}

export function loadAssets(ctx: CanvasRenderingContext2D): Assets {
  const assets: Assets = {
    asphalt: fallbackSurface(ctx, "asphalt"),
    grass: fallbackSurface(ctx, "grass"),
    water: fallbackSurface(ctx, "water"),
    props: [],
  };
  for (const surface of ["asphalt", "grass", "water"] as const) {
    loadImage(`${surface}.jpg`, (img) => {
      assets[surface] = ctx.createPattern(img, "repeat") ?? assets[surface];
    });
  }
  for (let frame = 0; frame < 9; frame++) {
    loadImage(`props/prop-${frame + 1}.png`, (img) => {
      assets.props[frame] = img;
    });
  }
  return assets;
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export interface CarLightOptions {
  braking?: boolean;
  active?: boolean;
  isPlayer?: boolean;
  night?: number;
  reducedMotion?: boolean;
  sirenRate?: number;
}

export function drawCar(
  ctx: CanvasRenderingContext2D,
  c: Vehicle,
  siren: boolean,
  now: number,
  boosting = false,
  lightOpts?: CarLightOptions,
) {
  const w = c.w;
  const h = c.h;
  const type = c.type;
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(c.angle);
  const lightSpec = computeVehicleLightSpec({
    isPlayer: !!lightOpts?.isPlayer,
    active: !!lightOpts?.active,
    speed: c.speed,
    panic: c.panic,
    night: lightOpts?.night ?? 0,
  });
  if (lightSpec.headlightAlpha > 0) {
    const offsets = [-h * 0.28, h * 0.28];
    for (const ly of offsets) {
      const beam = ctx.createLinearGradient(w / 2 - 1, ly, w / 2 + lightSpec.beamLength, ly);
      beam.addColorStop(0, `rgba(255, 238, 184, ${lightSpec.headlightAlpha.toFixed(3)})`);
      beam.addColorStop(0.55, `rgba(255, 232, 168, ${(lightSpec.headlightAlpha * 0.34).toFixed(3)})`);
      beam.addColorStop(1, "rgba(255, 232, 168, 0)");
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(w / 2 - 1, ly - 2.2);
      ctx.lineTo(w / 2 + lightSpec.beamLength, ly - lightSpec.beamSpread);
      ctx.lineTo(w / 2 + lightSpec.beamLength, ly + lightSpec.beamSpread);
      ctx.lineTo(w / 2 - 1, ly + 2.2);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = `rgba(255, 246, 210, ${(lightSpec.headlightAlpha * 0.45).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(w / 2 + 1, ly, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255, 248, 224, ${Math.min(0.85, lightSpec.headlightAlpha * 1.1).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(w / 2 + 1, ly, 2.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = `rgba(255, 62, 48, ${(lightSpec.taillightAlpha * 0.35).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(-w / 2 - 1, ly, lightSpec.taillightRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255, 76, 58, ${(lightSpec.taillightAlpha * 0.72).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(-w / 2 - 1, ly, lightSpec.taillightRadius * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (siren && !c.block && (c.distracted ?? 0) <= 0) {
    const nightNorm = Math.max(0, Math.min(1, (lightOpts?.night ?? 0) / 0.72));
    const baseAlpha = 0.14 + nightNorm * (0.28 - 0.14);
    const sirenRate = lightOpts?.sirenRate ?? 1;
    const redMix = lightOpts?.reducedMotion
      ? 0.5
      : 0.5 + 0.5 * Math.sin(((now * sirenRate) / 1000) * Math.PI * 2 * 1.5);
    const redAlpha = baseAlpha * redMix;
    const blueAlpha = baseAlpha * (1 - redMix);
    if (redAlpha > 0.005) {
      const rg = ctx.createRadialGradient(-4, 0, 2, -4, 0, 34);
      rg.addColorStop(0, `rgba(255, 56, 76, ${redAlpha.toFixed(3)})`);
      rg.addColorStop(1, "rgba(255, 56, 76, 0)");
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(-4, 0, 34, 0, Math.PI * 2);
      ctx.fill();
    }
    if (blueAlpha > 0.005) {
      const bg = ctx.createRadialGradient(4, 0, 2, 4, 0, 34);
      bg.addColorStop(0, `rgba(64, 148, 255, ${blueAlpha.toFixed(3)})`);
      bg.addColorStop(1, "rgba(64, 148, 255, 0)");
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(4, 0, 34, 0, Math.PI * 2);
      ctx.fill();
    }

    const beam = ctx.createLinearGradient(w / 2, 0, 150, 0);
    const beamColor = lightOpts?.reducedMotion
      ? "rgba(180,120,255,.22)"
      : Math.sin(now / 180) > 0
        ? "rgba(255,68,85,.26)"
        : "rgba(80,162,255,.28)";
    beam.addColorStop(0, beamColor);
    beam.addColorStop(1, "transparent");
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(w / 2, -6);
    ctx.lineTo(150, -52);
    ctx.lineTo(150, 52);
    ctx.lineTo(w / 2, 6);
    ctx.fill();
  }
  if (boosting) {
    ctx.save();
    for (const y of [-h * 0.28, h * 0.28]) {
      const rear = -w / 2;
      const length = 26;
      const grad = ctx.createLinearGradient(rear, y, rear - length, y);
      grad.addColorStop(0, "rgba(82, 250, 255, 0.96)");
      grad.addColorStop(0.4, "rgba(40, 220, 255, 0.55)");
      grad.addColorStop(1, "rgba(40, 220, 255, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(rear, y - 3);
      ctx.lineTo(rear - length, y);
      ctx.lineTo(rear, y + 3);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "rgba(239, 255, 255, 0.9)";
      ctx.fillRect(rear - 7, y - 1, 7, 2);
    }
    ctx.restore();
  }
  ctx.fillStyle = "rgba(0,0,0,0.46)";
  ctx.beginPath();
  ctx.ellipse(1.5, 2.5, w * 0.49, h * 0.47, 0, 0, Math.PI * 2);
  ctx.fill();
  const rad = type === "sport" ? 4.2 : type === "van" ? 2.2 : 3;
  const ww = Math.max(5.5, w * 0.2);
  const wh = 3.4;
  ctx.fillStyle = "#141618";
  ctx.fillRect(-w * 0.34, -h / 2 - 1.4, ww, wh);
  ctx.fillRect(w * 0.12, -h / 2 - 1.4, ww, wh);
  ctx.fillRect(-w * 0.34, h / 2 - 2, ww, wh);
  ctx.fillRect(w * 0.12, h / 2 - 2, ww, wh);
  // Stack the chassis vertically, independent of vehicle heading.
  const riseX = -Math.cos(c.angle) - Math.sin(c.angle);
  const riseY = Math.sin(c.angle) - Math.cos(c.angle);
  for (let z = 0; z < (type === "van" ? 8 : 5); z++) {
    ctx.fillStyle = z < 2 ? "#101425" : c.color;
    rr(ctx, -w / 2, -h / 2, w, h, rad);
    ctx.fill();
    ctx.fillStyle = "#09112777";
    ctx.fill();
    ctx.translate(riseX, riseY);
  }
  ctx.fillStyle = c.color;
  rr(ctx, -w / 2, -h / 2, w, h, rad);
  ctx.fill();
  ctx.fillStyle = "rgba(0,0,0,0.22)";
  ctx.fillRect(-w / 2, 0.4, w, h / 2 - 0.4);
  ctx.strokeStyle = "rgba(0,0,0,0.5)";
  ctx.lineWidth = 1;
  rr(ctx, -w / 2, -h / 2, w, h, rad);
  ctx.stroke();
  const cabinW = type === "van" ? w * 0.46 : type === "sport" ? w * 0.34 : type === "compact" ? w * 0.32 : w * 0.36;
  const cabinX = type === "van" ? -w * 0.04 : type === "sport" ? w * 0.02 : -w * 0.04;
  ctx.save();
  for (let z = 0; z < 3; z++) {
    ctx.fillStyle = z === 0 ? "#17283f" : "#517798";
    rr(ctx, cabinX - cabinW / 2 - 2, -h / 2 + 1.6, cabinW + 4, h - 3.2, 2);
    ctx.fill();
    ctx.translate(riseX, riseY);
  }
  ctx.fillStyle = c.color;
  rr(ctx, cabinX - cabinW / 2, -h / 2 + 2.2, cabinW, h - 4.4, 1.8);
  ctx.fill();
  ctx.fillStyle = "rgba(210, 228, 240, 0.22)";
  ctx.fillRect(cabinX - cabinW / 2 + 1, -h / 2 + 2.2, Math.max(3, cabinW * 0.32), h - 4.4);
  ctx.restore();
  ctx.fillStyle = lightSpec.headlightAlpha > 0 ? "#fff4cc" : "#d9cfa0";
  ctx.fillRect(w / 2 - 3.2, -h / 2 + 1.8, 3.2, 3.4);
  ctx.fillRect(w / 2 - 3.2, h / 2 - 5.2, 3.2, 3.4);
  if (lightOpts?.braking) {
    ctx.shadowColor = "#ff1731";
    ctx.shadowBlur = 9;
  }
  ctx.fillStyle = lightOpts?.braking || lightSpec.braking ? "#ff5a4a" : lightSpec.taillightAlpha > 0 ? "#df443a" : "#9c322b";
  ctx.fillRect(-w / 2, -h / 2 + 1.8, 2.6, 3.4);
  ctx.fillRect(-w / 2, h / 2 - 5.2, 2.6, 3.4);
  ctx.shadowBlur = 0;
  if (c.panic > 0 && c.traffic) {
    ctx.fillStyle = "#ff4a3a";
    ctx.fillRect(-w / 2 - 1.2, -h / 2 + 1.4, 4, 4.2);
    ctx.fillRect(-w / 2 - 1.2, h / 2 - 5.6, 4, 4.2);
  }
  if (type === "taxi") {
    ctx.fillStyle = "#161616";
    ctx.fillRect(-5, -h / 2 - 3.8, 10, 4);
    ctx.fillStyle = "#e8c547";
    ctx.fillRect(-4, -h / 2 - 3.2, 8, 2.6);
  }
  if (type === "sport") {
    ctx.fillStyle = "rgba(255,255,255,0.14)";
    ctx.fillRect(-w / 2 + 3, -1, w - 8, 2);
  }
  if (type === "van") {
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(-w / 2 + 3, -h / 2 + 3, 6, h - 6);
    if (c.courier) {
      ctx.fillStyle = "#ffda59";
      ctx.fillRect(-w / 2 + 2, -2, w - 4, 4);
    }
  }
  if (c.interceptor) {
    ctx.fillStyle = "#161d29";
    ctx.fillRect(-w / 2 + 2, -h / 2 + 2, w * 0.44, h - 4);
    ctx.fillStyle = "#47f5ef";
    ctx.fillRect(-w / 2 + 3, -1.2, w - 6, 2.4);
  }
  if (siren || type === "cop") {
    const sirenRate = lightOpts?.sirenRate ?? 1;
    const on = lightOpts?.reducedMotion ? true : Math.sin((now * sirenRate) / 85) > 0;
    ctx.fillStyle = "#1a2026";
    ctx.fillRect(-7, -h / 2 - 4.4, 14, 4.4);
    ctx.fillStyle = on ? "#e23d3d" : "#2c4fd6";
    ctx.fillRect(-6.4, -h / 2 - 3.8, 6, 3.2);
    ctx.fillStyle = on ? "#2c4fd6" : "#e23d3d";
    ctx.fillRect(0.4, -h / 2 - 3.8, 6, 3.2);
  }
  ctx.restore();
}

function drawPerson(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  color: string,
  kind: string,
  down: number,
) {
  ctx.save();
  upright(ctx, x, y);
  if (down > 0) ctx.rotate(1.15);
  else ctx.rotate(Math.sin(angle) * 0.12);
  ctx.fillStyle = "rgba(0,0,0,0.32)";
  ctx.beginPath();
  ctx.ellipse(2, 6, 7, 3.4, 0, 0, Math.PI * 2);
  ctx.fill();
  if (kind === "player") {
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.fillRect(-8, -5, 16, 14);
    ctx.fillStyle = "#d97a32";
    ctx.fillRect(-7, -4, 14, 12);
    ctx.fillStyle = "#d9c39a";
    ctx.beginPath();
    ctx.arc(0, -8, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.fillStyle = color;
  ctx.fillRect(-5, -3, 10, 9);
  ctx.fillStyle = kind === "mack" ? "#d9c39a" : "#d7c4a6";
  ctx.beginPath();
  ctx.arc(0, -6, 4.2, 0, Math.PI * 2);
  ctx.fill();
  if (kind === "mack") {
    ctx.fillStyle = "#1e2a28";
    ctx.fillRect(-6, -9, 12, 3);
    ctx.fillStyle = "#d97a32";
    ctx.fillRect(-5, -2, 10, 6);
    ctx.restore();
    // Bright ground ring so Mack reads at a glance on dark streets.
    ctx.beginPath();
    ctx.strokeStyle = "rgba(217,122,50,0.95)";
    ctx.lineWidth = 3;
    ctx.arc(x, y, 22, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.fillStyle = "rgba(217,122,50,0.22)";
    ctx.arc(x, y, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = "700 12px IBM Plex Sans, sans-serif";
    ctx.textAlign = "center";
    ctx.strokeStyle = "rgba(7,9,12,0.85)";
    ctx.lineWidth = 3;
    ctx.save();
    upright(ctx, x, y);
    ctx.lineJoin = "round";
    ctx.strokeText("MACK", 0, 30);
    ctx.fillStyle = "#e8edf2";
    ctx.fillText("MACK", 0, 30);
    ctx.restore();
    return;
  }
  ctx.restore();
}

// Undo the ground projection locally for upright sprites and lettering.
function upright(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.transform(0.5, -0.5, 1, 1, x, y);
}

function viewBounds({ camera, vs }: DrawState) {
  const radius = vs.w / 4 + vs.h / 2 + 140;
  return { left: camera.x - radius, right: camera.x + radius,
    top: camera.y - radius, bot: camera.y + radius };
}

function screenPoint(s: DrawState, x: number, y: number) {
  const { camera, vs } = s;
  const p = worldToIso(x - camera.x + camera.shakeX, y - camera.y + camera.shakeY);
  return { sx: (p.x + vs.w / 2) * (vs.zoom ?? 1), sy: (p.y + vs.h / 2) * (vs.zoom ?? 1) };
}

function buildingHeight(b: Building) {
  const bh = hash(b.x, b.y) >>> 0;
  const floors = b.label === "CITY HALL" ? 5 : b.shop ? 2 : 1 + ((bh >>> 5) % 3);
  return { bh, floors, z: 12 + floors * 17 };
}

function drawBlock(ctx: CanvasRenderingContext2D, b: Building, s: DrawState, night: number) {
  const { bh, floors, z } = buildingHeight(b);
  const district = DISTRICTS.find(d => b.x >= d.x && b.x < d.x + d.w && b.y >= d.y && b.y < d.y + d.h)!;
  const neon = district.neon;
  // In the ground basis, (1,1) points straight down the screen.
  for (const east of [true, false]) {
    ctx.save();
    const span = east ? b.h : b.w;
    ctx.transform(east ? 0 : 1, east ? 1 : 0, 1, 1,
      b.x + (east ? b.w : 0) - z, b.y + (east ? 0 : b.h) - z);
    ctx.fillStyle = east ? "#121b30" : "#263249";
    ctx.fillRect(0, 0, span, z);
    ctx.fillStyle = neon;
    ctx.fillRect(0, 3, span, b.label ? 3 : 1);
    for (let row = 0; row < floors; row++) {
      const y = 10 + row * 17;
      for (let x = 7; x < span - 13; x += 18) {
        const lit = (hash(x + b.x, y + b.y) >>> 0) % 5 > 1;
        ctx.fillStyle = "#080f21";
        ctx.fillRect(x, y, 13, 10);
        if (!lit) continue;
        ctx.fillStyle = neon;
        ctx.globalAlpha = 0.48 + night * 0.5;
        ctx.fillRect(x + 1, y + 1, 11, 7);
        ctx.globalAlpha *= 0.22;
        ctx.fillRect(x - 3, y - 3, 19, 15);
        ctx.globalAlpha = 1;
      }
    }
    if (b.shop && !east) {
      ctx.fillStyle = neon;
      ctx.fillRect(span / 2 - 13, z - 23, 26, 23);
      ctx.fillStyle = "#111729";
      ctx.fillRect(span / 2 - 10, z - 20, 20, 20);
    }
    ctx.restore();
  }
  ctx.save();
  ctx.translate(b.x - z, b.y - z);
  ctx.fillStyle = "#75859a";
  ctx.fillRect(0, 0, b.w, b.h);
  ctx.fillStyle = b.color;
  ctx.fillRect(3, 3, b.w - 6, b.h - 6);
  ctx.fillStyle = neon + "22";
  ctx.fillRect(7, 7, b.w - 14, b.h - 14);
  if (!s.enhanced) {
    ctx.restore();
    return;
  }
  // Draw rooftop equipment in projected coordinates relative to the roof.
  ctx.save();
  upright(ctx, 0, 0);
  const units = b.label === "WAREHOUSE" ? 5 : 1 + bh % 3;
  for (let i = 0; i < units; i++) {
    const faces = isoBoxFaces(16 + i * 24, 16, 18, 18, 7);
    for (const face of ["left", "right", "roof"] as const) {
      const points = faces[face];
      ctx.fillStyle = face === "left" ? "#465973" : face === "right" ? "#151e32" : "#94a7be";
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let j = 1; j < points.length; j++) ctx.lineTo(points[j].x, points[j].y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = "#263249";
    ctx.beginPath();
    ctx.ellipse(faces.roof[0].x, faces.roof[0].y + 9, 10, 5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  if (b.label) {
    upright(ctx, b.w / 2, b.h / 2);
    ctx.font = "900 13px sans-serif";
    ctx.textAlign = "center";
    const width = ctx.measureText(b.label).width + 20;
    ctx.fillStyle = "#0b1222";
    ctx.fillRect(-width / 2, -12, width, 24);
    ctx.fillStyle = neon;
    ctx.fillRect(-width / 2, 10, width, 2);
    ctx.shadowColor = neon;
    ctx.shadowBlur = 7;
    ctx.fillText(b.label, 0, 5);
  }
  ctx.restore();
}

export function drawWorld(ctx: CanvasRenderingContext2D, s: DrawState, assets: Assets, now: number) {
  const { left, right, top, bot } = viewBounds(s);
  const inView = (x: number, y: number, w = 0, h = 0) =>
    x + w >= left - 40 && x <= right + 40 && y + h >= top - 40 && y <= bot + 40;

  ctx.fillStyle = "#102637";
  ctx.fillRect(left, top, right - left, bot - top);
  ctx.fillStyle = assets.grass;
  ctx.fillRect(0, 0, WORLD.w, WORLD.h);
  ctx.fillStyle = "#18253ace";
  ctx.fillRect(0, 0, WORLD.w, WORLD.h);

  for (const p of s.parks) {
    ctx.fillStyle = "rgba(36, 72, 42, 0.55)";
    ctx.fillRect(p.x, p.y, p.w, p.h);
    ctx.strokeStyle = "rgba(180, 200, 140, 0.25)";
    ctx.strokeRect(p.x, p.y, p.w, p.h);
  }

  ctx.fillStyle = assets.water;
  ctx.fillRect(left, WORLD.h - 170, right - left, WORLD.h);
  ctx.fillStyle = "#08789b70";
  ctx.fillRect(left, WORLD.h - 170, right - left, WORLD.h);
  ctx.fillStyle = "#081a2e";
  ctx.fillRect(0, WORLD.h - 170, WORLD.w, 12);
  for (let x = 0; x < WORLD.w; x += 40) {
    if (x < left || x > right) continue;
    ctx.fillStyle = "#40576a";
    ctx.fillRect(x, WORLD.h - 174, 6, 18);
    ctx.fillStyle = "#ffcc63";
    ctx.fillRect(x, WORLD.h - 176, 6, 5);
  }
  ctx.fillStyle = "#59eee5";
  ctx.fillRect(0, WORLD.h - 172, WORLD.w, 4);
  for (let x = Math.floor(left / 60) * 60; x < right; x += 60) {
    for (let y = WORLD.h - 154; y < bot; y += 32) {
      const seed = hash(x, y) >>> 0;
      ctx.fillStyle = seed % 3 ? "#75fff954" : "#ffe19388";
      ctx.fillRect(x + seed % 33, y + seed % 17, 5 + seed % 28, 2);
    }
  }

  // Sidewalk aprons under roads so intersections stay free of cross-curb lines.
  ctx.fillStyle = STREET_COLORS.sidewalkOuter;
  for (let x = 0; x < WORLD.w; x += STEP) {
    if (x + ROAD + 12 < left || x - 12 > right) continue;
    ctx.fillRect(x - 11, 0, ROAD + 22, WORLD.h);
  }
  for (let y = 0; y < WORLD.h; y += STEP) {
    if (y + ROAD + 12 < top || y - 12 > bot) continue;
    ctx.fillRect(0, y - 11, WORLD.w, ROAD + 22);
  }
  ctx.fillStyle = STREET_COLORS.sidewalk;
  for (let x = 0; x < WORLD.w; x += STEP) {
    if (x + ROAD + 10 < left || x - 10 > right) continue;
    ctx.fillRect(x - 9, 0, ROAD + 18, WORLD.h);
  }
  for (let y = 0; y < WORLD.h; y += STEP) {
    if (y + ROAD + 10 < top || y - 10 > bot) continue;
    ctx.fillRect(0, y - 9, WORLD.w, ROAD + 18);
  }
  ctx.fillRect(0, WORLD.h - 258, WORLD.w, 96);

  ctx.fillStyle = assets.asphalt;
  for (let x = 0; x < WORLD.w; x += STEP) ctx.fillRect(x, 0, ROAD, WORLD.h);
  for (let y = 0; y < WORLD.h; y += STEP) ctx.fillRect(0, y, WORLD.w, ROAD);
  ctx.fillRect(0, WORLD.h - 250, WORLD.w, 88);

  ctx.fillStyle = STREET_COLORS.asphaltGlaze;
  for (let x = 0; x < WORLD.w; x += STEP) {
    if (x + ROAD < left || x > right) continue;
    ctx.fillRect(x, Math.max(0, top - 20), ROAD, Math.min(WORLD.h, bot + 20) - Math.max(0, top - 20));
  }
  for (let y = 0; y < WORLD.h; y += STEP) {
    if (y + ROAD < top || y > bot) continue;
    ctx.fillRect(Math.max(0, left - 20), y, Math.min(WORLD.w, right + 20) - Math.max(0, left - 20), ROAD);
  }

  for (const d of DISTRICTS) {
    if (d.x + d.w < left || d.x > right || d.y + d.h < top || d.y > bot) continue;
    ctx.fillStyle = d.neon + "10";
    ctx.fillRect(d.x, d.y, d.w, d.h);
  }

  const vCurbSpans = computeRoadBlockSegments(WORLD.h, STEP, ROAD, 0);
  const hCurbSpans = computeRoadBlockSegments(WORLD.w, STEP, ROAD, 0);
  for (let x = 0; x < WORLD.w; x += STEP) {
    if (x + ROAD + 4 < left || x - 4 > right) continue;
    for (const [y0, y1] of vCurbSpans) {
      if (y1 < top - 20 || y0 > bot + 20) continue;
      ctx.fillStyle = STREET_COLORS.curbHighlight;
      ctx.fillRect(x - 2, y0, 2, y1 - y0);
      ctx.fillRect(x + ROAD, y0, 2, y1 - y0);
      ctx.fillStyle = STREET_COLORS.gutterShadow;
      ctx.fillRect(x, y0, 2, y1 - y0);
      ctx.fillRect(x + ROAD - 2, y0, 2, y1 - y0);
    }
  }
  for (let y = 0; y < WORLD.h; y += STEP) {
    if (y + ROAD + 4 < top || y - 4 > bot) continue;
    for (const [x0, x1] of hCurbSpans) {
      if (x1 < left - 20 || x0 > right + 20) continue;
      ctx.fillStyle = STREET_COLORS.curbHighlight;
      ctx.fillRect(x0, y - 2, x1 - x0, 2);
      ctx.fillRect(x0, y + ROAD, x1 - x0, 2);
      ctx.fillStyle = STREET_COLORS.gutterShadow;
      ctx.fillRect(x0, y, x1 - x0, 2);
      ctx.fillRect(x0, y + ROAD - 2, x1 - x0, 2);
    }
  }

  const vLineSpans = computeRoadBlockSegments(WORLD.h, STEP, ROAD, 20);
  const hLineSpans = computeRoadBlockSegments(WORLD.w, STEP, ROAD, 20);
  ctx.strokeStyle = STREET_COLORS.centerline;
  ctx.lineWidth = 2;
  ctx.setLineDash([14, 14]);
  for (let x = 0; x < WORLD.w; x += STEP) {
    if (x + 48 < left - 20 || x > right + 20) continue;
    for (const [y0, y1] of vLineSpans) {
      if (y1 < top - 20 || y0 > bot + 20) continue;
      ctx.beginPath();
      ctx.moveTo(x + 48, Math.max(y0, top - 20));
      ctx.lineTo(x + 48, Math.min(y1, bot + 20));
      ctx.stroke();
    }
  }
  for (let y = 0; y < WORLD.h; y += STEP) {
    if (y + 48 < top - 20 || y > bot + 20) continue;
    for (const [x0, x1] of hLineSpans) {
      if (x1 < left - 20 || x0 > right + 20) continue;
      ctx.beginPath();
      ctx.moveTo(Math.max(x0, left - 20), y + 48);
      ctx.lineTo(Math.min(x1, right + 20), y + 48);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);

  for (let x = 0; x < WORLD.w; x += STEP) {
    for (let y = 0; y < WORLD.h; y += STEP) {
      if (!inView(x - 20, y - 20, ROAD + 40, ROAD + 40)) continue;
      const stripes = computeIntersectionCrosswalks(x, y, ROAD, WORLD.w, WORLD.h);
      ctx.fillStyle = STREET_COLORS.crosswalkShadow;
      for (const r of stripes) ctx.fillRect(r.x + 1, r.y + 1, r.w, r.h);
      ctx.fillStyle = STREET_COLORS.crosswalkPaint;
      for (const r of stripes) ctx.fillRect(r.x, r.y, r.w, r.h);
    }
  }

  // Paired, crew-colored studs mark shared borders on both sides of the line.
  for (const d of DISTRICTS) {
    ctx.fillStyle = d.neon;
    for (const x of [d.x, d.x + d.w]) {
      if (x === 0 || x === WORLD.w || x < left || x > right) continue;
      const offset = x === d.x ? 2 : -5;
      for (let y = d.y + 8; y < d.y + d.h; y += 32) {
        if (y >= top && y <= bot) ctx.fillRect(x + offset, y, 3, 12);
      }
    }
    for (const y of [d.y, d.y + d.h]) {
      if (y === 0 || y === WORLD.h || y < top || y > bot) continue;
      const offset = y === d.y ? 2 : -5;
      for (let x = d.x + 8; x < d.x + d.w; x += 32) {
        if (x >= left && x <= right) ctx.fillRect(x, y + offset, 12, 3);
      }
    }
  }

  for (let i = 0; i < s.skids.length; i++) {
    const sk = s.skids[i];
    const maxLife = sk.maxLife ?? 2.4;
    const ratio = Math.max(0, Math.min(1, sk.life / maxLife));
    const alpha = ratio * ratio * 0.44;
    const track = sk.track ?? 5.5;
    const prev = sk.cont && i > 0 ? s.skids[i - 1] : null;
    if (prev && Math.hypot(sk.x - prev.x, sk.y - prev.y) < 40) {
      if (!inView(Math.min(prev.x, sk.x) - 16, Math.min(prev.y, sk.y) - 16, Math.abs(sk.x - prev.x) + 32, Math.abs(sk.y - prev.y) + 32)) continue;
      const pTrack = prev.track ?? track;
      const pnx = -Math.sin(prev.a) * pTrack;
      const pny = Math.cos(prev.a) * pTrack;
      const nx = -Math.sin(sk.a) * track;
      const ny = Math.cos(sk.a) * track;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = "#14161a";
      ctx.lineWidth = 2.5;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(prev.x - pnx, prev.y - pny);
      ctx.lineTo(sk.x - nx, sk.y - ny);
      ctx.moveTo(prev.x + pnx, prev.y + pny);
      ctx.lineTo(sk.x + nx, sk.y + ny);
      ctx.stroke();
      ctx.restore();
    } else if (inView(sk.x - 16, sk.y - 16, 32, 32)) {
      ctx.save();
      ctx.translate(sk.x, sk.y);
      ctx.rotate(sk.a);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = "#14161a";
      ctx.fillRect(-3.5, -track - 1.25, 7, 2.5);
      ctx.fillRect(-3.5, track - 1.25, 7, 2.5);
      ctx.restore();
    }
  }

  const night = computeNightFactor(s.hour);
  for (let x = 0; x < WORLD.w; x += STEP) {
    for (let y = 0; y < WORLD.h; y += STEP) {
      if (x < 10 || y < 10) continue;
      if (!inView(x - 20, y - 20, ROAD + 40, ROAD + 40)) continue;
      const poolX = x + 30;
      const poolY = y + 30;
      const g = ctx.createRadialGradient(poolX, poolY, 4, poolX, poolY, 76);
      g.addColorStop(0, `rgba(232,196,110,${0.14 + night * 0.34})`);
      g.addColorStop(1, "rgba(232,196,110,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(poolX, poolY, 76, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#22262c";
      ctx.fillRect(x - 7, y - 16, 4, 14);
      ctx.fillStyle = "#f0cf7b";
      ctx.beginPath();
      ctx.arc(x - 5, y - 16, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = "#2e343a";
  ctx.fillRect(GARAGE_DROP.x, GARAGE_DROP.y, GARAGE_DROP.w, GARAGE_DROP.h);
  ctx.strokeStyle = "#c9c4a8";
  ctx.lineWidth = 1;
  const stallW = (GARAGE_DROP.w - 16) / 5;
  for (let i = 0; i < 5; i++) ctx.strokeRect(GARAGE_DROP.x + 8 + i * stallW, GARAGE_DROP.y + 10, stallW - 6, GARAGE_DROP.h - 28);
  ctx.fillStyle = "#d97a32";
  ctx.font = "700 13px Barlow Condensed, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("GARAGE  ·  HIDE", GARAGE_DROP.x + GARAGE_DROP.w / 2, GARAGE_DROP.y + 14);

  ctx.fillStyle = "#5a4a32";
  ctx.fillRect(PIER_DROP.x, PIER_DROP.y, PIER_DROP.w, PIER_DROP.h);
  ctx.fillStyle = "#6a5640";
  for (let i = 0; i < 8; i++) {
    ctx.fillRect(PIER_DROP.x, PIER_DROP.y + 6 + i * 15, PIER_DROP.w, 4);
  }
  ctx.strokeStyle = "#c9a227";
  ctx.lineWidth = 2;
  ctx.strokeRect(PIER_DROP.x + 10, PIER_DROP.y + 18, 80, 88);
  ctx.strokeRect(PIER_DROP.x + 102, PIER_DROP.y + 18, 80, 88);
  ctx.fillStyle = "#d97a32";
  ctx.font = "700 13px Barlow Condensed, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("DROP", PIER_DROP.x + PIER_DROP.w / 2, PIER_DROP.y + 14);
  ctx.fillText("DROP", PIER_DROP.x + 50, PIER_DROP.y + 70);
  ctx.fillText("DROP", PIER_DROP.x + 142, PIER_DROP.y + 70);

  for (const ramp of STUNT_RAMPS) {
    if (!inView(ramp.x - 20, ramp.y - 20, ramp.w + 40, ramp.h + 40)) continue;
    const active = s.activeRampId === ramp.id;
    ctx.fillStyle = active ? "#e8c04d" : "#c9a24a";
    ctx.fillRect(ramp.x, ramp.y, ramp.w, ramp.h);
    ctx.fillStyle = active ? "#fff2a8" : "#f2e2a0";
    for (let i = 0; i < 5; i++) ctx.fillRect(ramp.x + 8 + i * 16, ramp.y + 6, 8, ramp.h - 12);
    ctx.fillStyle = "#1a1c20";
    ctx.beginPath();
    ctx.moveTo(ramp.x + ramp.w - 6, ramp.y + 4);
    ctx.lineTo(ramp.x + ramp.w + 16, ramp.y + ramp.h / 2);
    ctx.lineTo(ramp.x + ramp.w - 6, ramp.y + ramp.h - 4);
    ctx.closePath();
    ctx.fill();
    if (active) {
      const pulse = 0.55 + 0.45 * Math.sin(now / 150);
      ctx.save();
      ctx.strokeStyle = "#47f5ef";
      ctx.lineWidth = 2.5;
      ctx.globalAlpha = pulse;
      ctx.strokeRect(ramp.x - 4, ramp.y - 4, ramp.w + 8, ramp.h + 8);
      ctx.restore();
    }
    ctx.fillStyle = active ? "#0b1222" : "#d97a32";
    ctx.font = "700 11px Barlow Condensed, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("RAMP", ramp.x + ramp.w / 2, ramp.y + 16);
  }

  const scene: (IsoBox & { draw: () => void })[] = [];
  for (const b of s.buildings) {
    if (!inView(b.x, b.y, b.w, b.h)) continue;
    // The open garage floor must stay underneath cars parked inside it.
    if (b.label === "GARAGE") {
      const doorX = b.x + (b.w - GARAGE_BAY.door) / 2;
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.fillRect(b.x + 6, b.y + 8, b.w, b.h);
      ctx.fillStyle = "#2a2422";
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.fillStyle = "#16181c";
      ctx.fillRect(b.x + 16, b.y + 16, b.w - 32, b.h - 16);
      ctx.strokeStyle = "#c9c4a8";
      ctx.lineWidth = 1;
      ctx.strokeRect(b.x + 28, b.y + 28, (b.w - 64) / 2 - 6, b.h - 70);
      ctx.strokeRect(b.x + b.w / 2 + 6, b.y + 28, (b.w - 64) / 2 - 6, b.h - 70);
      ctx.fillStyle = b.color;
      ctx.fillRect(b.x, b.y, b.w, 16);
      ctx.fillRect(b.x, b.y, 16, b.h);
      ctx.fillRect(b.x + b.w - 16, b.y, 16, b.h);
      ctx.fillRect(b.x, b.y + b.h - 16, doorX - b.x, 16);
      ctx.fillRect(doorX + GARAGE_BAY.door, b.y + b.h - 16, b.x + b.w - doorX - GARAGE_BAY.door, 16);
      ctx.fillStyle = "#d97a32";
      ctx.font = "700 12px Barlow Condensed, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("GARAGE BAY", b.x + b.w / 2, b.y + 28);
      continue;
    }
    const { z } = buildingHeight(b);
    ctx.fillStyle = "#080e205c";
    ctx.fillRect(b.x + z * 0.45, b.y + 10, b.w, b.h);
    scene.push({
      minX: b.x, maxX: b.x + b.w, minY: b.y, maxY: b.y + b.h,
      draw: () => drawBlock(ctx, b, s, night),
    });
  }
  for (const pr of s.props) {
    if (!inView(pr.x - 20, pr.y - 20, 40, 40)) continue;
    scene.push({
      minX: pr.x - 1, maxX: pr.x + 1, minY: pr.y - 1, maxY: pr.y + 1,
      draw: () => drawProp(ctx, assets, pr, !!s.enhanced),
    });
  }
  function queueCar(v: Vehicle, active: boolean, siren = false) {
    if (!inView(v.x, v.y)) return;
    scene.push({
      minX: v.x - 1, maxX: v.x + 1, minY: v.y - 1, maxY: v.y + 1,
      draw: () => drawCar(ctx, v, siren, now, false, { active, night, reducedMotion: s.reducedMotion }),
    });
  }
  for (const v of s.parked) if (!v.taken) queueCar(v, false);
  for (const v of s.traffic) if (v.alive) queueCar(v, true);
  for (const v of s.cops) {
    if (!v.alive || !inView(v.x, v.y)) continue;
    scene.push({
      minX: v.x - 1, maxX: v.x + 1, minY: v.y - 1, maxY: v.y + 1,
      draw: () =>
        drawCar(ctx, v, s.player.wanted > 0, now, false, {
          active: true,
          night,
          reducedMotion: s.reducedMotion,
          sirenRate: s.sirenRate ?? 1,
        }),
    });
  }
  if (s.courierVan && s.courierVan.vehicle.alive && inView(s.courierVan.vehicle.x, s.courierVan.vehicle.y)) {
    const cv = s.courierVan.vehicle;
    const armor = s.courierVan.armor;
    const maxArmor = s.courierVan.maxArmor;
    scene.push({
      minX: cv.x - 1, maxX: cv.x + 1, minY: cv.y - 1, maxY: cv.y + 1,
      draw: () => {
        drawCar(ctx, cv, false, now, false, { active: true, night, reducedMotion: s.reducedMotion });
        ctx.save();
        upright(ctx, cv.x, cv.y);
        ctx.fillStyle = "#0b1222e0";
        ctx.fillRect(-30, -34, 60, 15);
        ctx.strokeStyle = "#ffda59";
        ctx.lineWidth = 1;
        ctx.strokeRect(-30, -34, 60, 15);
        ctx.fillStyle = "#ffda59";
        ctx.font = "700 9px Barlow Condensed, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("ARMORED", 0, -24);
        for (let i = 0; i < maxArmor; i++) {
          ctx.fillStyle = i < armor ? "#ffda59" : "#2d3748";
          ctx.fillRect(-18 + i * 13, -18, 10, 3);
        }
        ctx.restore();
      },
    });
  }
  if (s.remotePlayers) {
    for (const rp of s.remotePlayers) {
      if (!inView(rp.x, rp.z)) continue;
      scene.push({
        minX: rp.x - 1,
        maxX: rp.x + 1,
        minY: rp.z - 1,
        maxY: rp.z + 1,
        draw: () => drawRemotePlayer(ctx, rp, now, night, !!s.reducedMotion),
      });
    }
  }
  for (const p of s.peds) {
    if (!inView(p.x, p.y)) continue;
    scene.push({
      minX: p.x - 1, maxX: p.x + 1, minY: p.y - 1, maxY: p.y + 1,
      draw: () => drawPerson(ctx, p.x, p.y, p.wander, p.color, p.kind, p.down),
    });
  }
  const actor = s.player.vehicle ?? s.player;
  scene.push({
    minX: actor.x - 1, maxX: actor.x + 1, minY: actor.y - 1, maxY: actor.y + 1,
    draw: () => drawPlayer(ctx, s, now, night),
  });
  if (s.enhanced) {
    drawDistrictHubs(ctx, s, now, inView);
    drawTileReticle(ctx, s);
  }
  drawGroundMarkers(ctx, s, now);
  for (const item of sortIsoDepth(scene)) item.draw();

  if (s.enhanced) {
    const occluded = s.buildings.some((b) => {
      if (b.label === "GARAGE" || !inView(b.x, b.y, b.w, b.h)) return false;
      const { z } = buildingHeight(b);
      return isOccludedByIsoBox(actor.x, actor.y, { minX: b.x, maxX: b.x + b.w, minY: b.y, maxY: b.y + b.h }, z);
    });
    if (occluded) drawPlayerSilhouette(ctx, s);
  }

  for (const p of s.particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    if (p.text) {
      ctx.fillStyle = p.color;
      ctx.font = "700 13px Barlow Condensed, sans-serif";
      ctx.textAlign = "center";
      ctx.save();
      upright(ctx, p.x, p.y);
      ctx.fillText(p.text, 0, 0);
      ctx.restore();
    } else if (p.streak) {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + p.vx * 0.08, p.y + p.vy * 0.08);
      ctx.stroke();
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

function drawDistrictHubs(
  ctx: CanvasRenderingContext2D,
  s: DrawState,
  now: number,
  inView: (x: number, y: number, w?: number, h?: number) => boolean,
) {
  const pulse = 0.5 + 0.5 * Math.sin(now / 320);
  const ownedSet = new Set(s.controlled ?? []);
  for (const d of DISTRICTS) {
    const hx = d.hub.x;
    const hy = d.hub.y;
    if (!inView(hx - 60, hy - 60, 120, 120)) continue;
    const owned = ownedSet.has(d.name);
    const pad = ISO_TILE;
    const px = Math.floor(hx / pad) * pad;
    const py = Math.floor(hy / pad) * pad;
    ctx.save();
    ctx.fillStyle = d.neon + (owned ? "2e" : "18");
    ctx.fillRect(px, py, pad, pad);
    ctx.strokeStyle = d.neon;
    ctx.lineWidth = owned ? 2.5 : 1.5;
    ctx.globalAlpha = 0.65 + pulse * 0.25;
    ctx.strokeRect(px + 2, py + 2, pad - 4, pad - 4);
    ctx.globalAlpha = 1;
    upright(ctx, hx, hy);
    ctx.font = "700 10px Barlow Condensed, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "#0b1222";
    ctx.fillRect(-36, -26, 72, 14);
    ctx.strokeStyle = d.neon;
    ctx.lineWidth = 1;
    ctx.strokeRect(-36, -26, 72, 14);
    ctx.fillStyle = owned ? "#c6f06a" : d.neon;
    ctx.fillText(`${d.crew.toUpperCase()} · ${d.code}${owned ? " ★" : ""}`, 0, -16);
    ctx.restore();
  }
}

function drawTileReticle(ctx: CanvasRenderingContext2D, s: DrawState) {
  if (s.hoverTile) {
    const { x, y, size } = s.hoverTile;
    ctx.save();
    ctx.fillStyle = "rgba(71, 245, 239, 0.10)";
    ctx.fillRect(x, y, size, size);
    ctx.strokeStyle = "rgba(71, 245, 239, 0.55)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 1, y + 1, size - 2, size - 2);
    ctx.restore();
  }
  if (s.tapPing && s.tapPing.alpha > 0.02) {
    const { x, y, size, alpha } = s.tapPing;
    const inset = (1 - alpha) * 10;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "rgba(217, 122, 50, 0.24)";
    ctx.fillRect(x + inset, y + inset, size - inset * 2, size - inset * 2);
    ctx.strokeStyle = "#47f5ef";
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, size - 2, size - 2);
    ctx.restore();
  }
}

function drawPlayerSilhouette(ctx: CanvasRenderingContext2D, s: DrawState) {
  ctx.save();
  ctx.globalAlpha = 0.62;
  if (s.player.vehicle) {
    const v = s.player.vehicle;
    ctx.translate(v.x, v.y);
    ctx.rotate(v.angle);
    ctx.strokeStyle = "#47f5ef";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    rr(ctx, -v.w / 2 - 2, -v.h / 2 - 2, v.w + 4, v.h + 4, 4);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    upright(ctx, s.player.x, s.player.y);
    ctx.strokeStyle = "#47f5ef";
    ctx.lineWidth = 2;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(0, -3, 11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

function drawProp(ctx: CanvasRenderingContext2D, assets: Assets, pr: Prop, enhanced = false) {
  const img = assets.props[pr.frame];
  if (img && img.complete && img.naturalWidth > 0) {
    const sz = pr.kind === "tree" ? 36 : 22;
    if (enhanced) {
      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,0.3)";
      ctx.beginPath();
      ctx.ellipse(pr.x + 2, pr.y + 2, sz * 0.28, sz * 0.18, 0, 0, Math.PI * 2);
      ctx.fill();
      upright(ctx, pr.x, pr.y);
      ctx.drawImage(img, -sz / 2, -sz * 0.78, sz, sz);
      ctx.restore();
    } else {
      ctx.drawImage(img, pr.x - sz / 2, pr.y - sz / 2, sz, sz);
    }
  } else {
    ctx.fillStyle =
      pr.kind === "tree"
        ? "#2f5a3a"
        : pr.kind === "hydrant"
          ? "#b83a32"
          : pr.kind === "cone"
            ? "#ff7a2e"
            : pr.kind === "barrier"
              ? "#d8dde2"
              : "#3a4148";
    ctx.beginPath();
    ctx.arc(pr.x, pr.y, pr.r * 0.7, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawRemotePlayer(
  ctx: CanvasRenderingContext2D,
  rp: InterpolatedRemotePlayer,
  now: number,
  night: number,
  reducedMotion: boolean,
) {
  const color = colorIdxToCarColor(rp.colorIdx);
  const hornActive = (rp.flags & 1) !== 0;
  const boosting = (rp.flags & 2) !== 0;
  const away = (rp.flags & 4) !== 0;

  if (hornActive) {
    const pulse = reducedMotion ? 0.6 : 0.35 + 0.65 * Math.abs(Math.sin(now / 110));
    ctx.save();
    ctx.strokeStyle = "#47f5ef";
    ctx.lineWidth = 2;
    ctx.globalAlpha = pulse;
    ctx.beginPath();
    ctx.arc(rp.x, rp.z, 26 + (1 - pulse) * 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  if (rp.mode === 0) {
    drawPerson(ctx, rp.x, rp.z, rp.yaw, color, "civ", 0);
  } else {
    const type = vehicleKindToCarType(rp.vehicleKind);
    const stats = carStats(type);
    const v: Vehicle = {
      x: rp.x,
      y: rp.z,
      angle: rp.yaw,
      type,
      color,
      ...stats,
      vx: 0,
      vy: 0,
      speed: rp.speed,
      taken: true,
      cop: type === "cop",
      traffic: false,
      alive: true,
      dir: 0,
      pin: 0,
      owned: false,
      block: false,
      panic: 0,
      hot: false,
      slip: 0,
      wantedStarAt: -1,
    };
    const lift = rp.y > 0.5 ? Math.min(24, rp.y) : 0;
    if (lift > 0) {
      ctx.save();
      ctx.translate(-lift, -lift);
      drawCar(ctx, v, hornActive && type === "cop", now, boosting, { active: true, night, reducedMotion });
      ctx.restore();
    } else {
      drawCar(ctx, v, hornActive && type === "cop", now, boosting, { active: true, night, reducedMotion });
    }
  }

  ctx.save();
  upright(ctx, rp.x, rp.z);
  ctx.globalAlpha = away ? 0.55 : 0.94;
  const tag = `${hornActive ? "♪ " : ""}★ ${rp.name}`;
  ctx.font = "700 10px Barlow Condensed, sans-serif";
  const tw = Math.max(46, ctx.measureText(tag).width + 14);
  ctx.fillStyle = "rgba(8, 12, 18, 0.86)";
  ctx.fillRect(-tw / 2, -36, tw, 15);
  ctx.strokeStyle = hornActive ? "#ffda59" : "#47f5ef";
  ctx.lineWidth = 1;
  ctx.strokeRect(-tw / 2, -36, tw, 15);
  ctx.fillStyle = hornActive ? "#ffda59" : "#e8edf2";
  ctx.textAlign = "center";
  ctx.fillText(tag, 0, -25);
  ctx.restore();
}

function drawGroundMarkers(ctx: CanvasRenderingContext2D, s: DrawState, now: number) {
  const pulse = 0.45 + 0.55 * Math.sin(now / 220);
  for (const m of s.markers) {
    if (s.enhanced) {
      const col = m.kind === "drop" ? "#47f5ef" : m.kind === "car" ? "#ffda59" : m.kind === "shop" ? "#ff67ce" : "#d97a32";
      const half = 22 + pulse * 6;
      ctx.save();
      ctx.fillStyle = col + "28";
      ctx.fillRect(m.x - half, m.y - half, half * 2, half * 2);
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.strokeRect(m.x - half, m.y - half, half * 2, half * 2);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 7, 0, Math.PI * 2);
      ctx.fill();
      upright(ctx, m.x, m.y);
      const beam = ctx.createLinearGradient(0, 0, 0, -48);
      beam.addColorStop(0, col + "aa");
      beam.addColorStop(1, col + "00");
      ctx.fillStyle = beam;
      ctx.fillRect(-5, -48, 10, 48);
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.fillStyle = `rgba(217,122,50,${0.2 + pulse * 0.25})`;
      ctx.arc(m.x, m.y, 28 + pulse * 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.fillStyle = "#d97a32";
      ctx.arc(m.x, m.y, 8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  drawWorldNav(ctx, s, now);
  if (s.trialCheckpoints && s.trialCheckpoints.index < s.trialCheckpoints.points.length) {
    const pts = s.trialCheckpoints.points;
    const idx = s.trialCheckpoints.index;
    const cur = pts[idx];
    const nxt = pts[idx + 1];
    if (nxt) {
      ctx.save();
      ctx.strokeStyle = "rgba(84, 238, 226, 0.45)";
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      ctx.moveTo(cur.x, cur.y);
      ctx.lineTo(nxt.x, nxt.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(84, 238, 226, 0.35)";
      ctx.beginPath();
      ctx.arc(nxt.x, nxt.y, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  if (s.briefcase) {
    const bx = s.briefcase.x;
    const by = s.briefcase.y;
    const p = 0.55 + 0.45 * Math.sin(now / 140);
    ctx.save();
    ctx.strokeStyle = "#ffda59";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(bx, by, 20 + p * 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#c9a227";
    ctx.fillRect(bx - 8, by - 5, 16, 10);
    ctx.strokeStyle = "#1a1408";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx - 8, by - 5, 16, 10);
    upright(ctx, bx, by);
    ctx.fillStyle = "#ffda59";
    ctx.font = "700 10px Barlow Condensed, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("BRIEFCASE", 0, -18);
    ctx.restore();
  }
  for (const e of s.envelopes) {
    if (e.taken) continue;
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.fillStyle = "#e8c547";
    ctx.fillRect(-6, -4, 12, 8);
    ctx.strokeStyle = "#3a3220";
    ctx.strokeRect(-6, -4, 12, 8);
    ctx.restore();
  }
}

function drawPlayer(ctx: CanvasRenderingContext2D, s: DrawState, now: number, night: number) {
  const player = s.player;
  if (player.vehicle) {
    const v = player.vehicle;
    const playerLights = { braking: s.braking, active: true, isPlayer: true, night, reducedMotion: s.reducedMotion };
    if (s.lift > 0) {
      ctx.save();
      ctx.translate(-s.lift, -s.lift);
      drawCar(ctx, v, false, now, s.boostLeft > 0, playerLights);
      ctx.restore();
    } else drawCar(ctx, v, false, now, s.boostLeft > 0, playerLights);
    if (s.fare) {
      drawPerson(
        ctx,
        v.x - Math.cos(v.angle) * 6,
        v.y - Math.sin(v.angle) * 6,
        v.angle,
        "#e8c547",
        "civ",
        0,
      );
    }
  } else {
    drawPerson(ctx, player.x, player.y, player.angle, "#2a3a38", "player", 0);
  }
}

function drawWorldNav(ctx: CanvasRenderingContext2D, s: DrawState, now: number) {
  const t = s.nav;
  if (!t) return;
  const dx = t.x - s.player.x;
  const dy = t.y - s.player.y;
  const d = Math.hypot(dx, dy);
  if (d < 52) return;
  const ang = Math.atan2(dy, dx);
  const reach = (s.player.vehicle ? 54 : 36) + Math.min(18, d * 0.02);
  const ax = s.player.x + Math.cos(ang) * reach;
  const ay = s.player.y + Math.sin(ang) * reach;
  const pulse = 1 + 0.1 * Math.sin(now / 140);
  ctx.save();
  ctx.translate(ax, ay);
  ctx.rotate(ang);
  ctx.scale(pulse, pulse);
  ctx.fillStyle = "rgba(217,122,50,0.95)";
  ctx.strokeStyle = "rgba(18, 12, 8, 0.75)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(24, 0);
  ctx.lineTo(-14, 15);
  ctx.lineTo(-5, 0);
  ctx.lineTo(-14, -15);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function drawHudNav(
  ctx: CanvasRenderingContext2D,
  s: DrawState,
  vs: { w: number; h: number },
  now: number,
) {
  const t = s.nav;
  if (!t) return;
  const dx = t.x - s.player.x;
  const dy = t.y - s.player.y;
  const d = Math.hypot(dx, dy);
  if (d < 90) return;
  const ang = isoHeading(dx, dy);
  const meters = Math.max(1, Math.round(d / 8));
  const { top: safeTop, right: safeRight } = readSafeAreaInsets();
  const radar = Math.max(118, Math.min(172, Math.min(vs.w, vs.h) * 0.22));
  const padL = 22;
  const padR = radar + 14 + Math.max(12, safeRight);
  const padT = Math.max(22, safeTop + 12);
  const padB = 110;
  const { sx, sy } = screenPoint(s, t.x, t.y);
  const onScreen = sx > padL && sx < vs.w - padR && sy > padT && sy < vs.h - padB;
  if (onScreen) return;

  const cx = vs.w / 2;
  const cy = vs.h / 2;
  const vx = sx - cx;
  const vy = sy - cy;
  const k = Math.min(
    (vs.w / 2 - padR) / Math.max(1, Math.abs(vx)),
    (vs.h / 2 - padB) / Math.max(1, Math.abs(vy)),
  );
  const ex = Math.max(padL + 24, Math.min(vs.w - padR, cx + vx * k));
  const ey = Math.max(padT + 36, Math.min(vs.h - padB, cy + vy * k));
  const pulse = 1 + 0.08 * Math.sin(now / 120);
  ctx.save();
  ctx.translate(ex, ey);
  ctx.rotate(ang);
  ctx.scale(pulse, pulse);
  ctx.fillStyle = "#d97a32";
  ctx.strokeStyle = "rgba(7,9,12,0.85)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(22, 0);
  ctx.lineTo(-14, 14);
  ctx.lineTo(-4, 0);
  ctx.lineTo(-14, -14);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = "#e8edf2";
  ctx.font = "700 14px Barlow Condensed, sans-serif";
  ctx.textAlign = "center";
  ctx.strokeStyle = "rgba(7,9,12,0.8)";
  ctx.lineWidth = 4;
  ctx.strokeText(meters + " m", ex, ey + 26);
  ctx.fillText(meters + " m", ex, ey + 26);
}

/** Draw up to 3 off-screen 12px chevrons for nearest active, undistracted police cars within 560 world px. */
export function drawPoliceChevrons(
  ctx: CanvasRenderingContext2D,
  s: DrawState,
  vs: { w: number; h: number },
  now: number,
) {
  if (s.player.wanted <= 0) return;

  const inset = 28;
  const radar = Math.max(118, Math.min(172, Math.min(vs.w, vs.h) * 0.22));
  const isTouchLayout = s.isTouchLayout ?? vs.w <= 820;

  const candidates: { d: number; sx: number; sy: number }[] = [];
  for (const c of s.cops) {
    if (!c.alive || (c.distracted ?? 0) > 0) continue;
    const d = Math.hypot(c.x - s.player.x, c.y - s.player.y);
    if (d > 560) continue;
    const { sx, sy } = screenPoint(s, c.x, c.y);
    if (sx >= 16 && sx <= vs.w - 16 && sy >= 16 && sy <= vs.h - 16) continue;
    candidates.push({ d, sx, sy });
  }
  if (candidates.length === 0) return;
  candidates.sort((a, b) => a.d - b.d);

  const cx = vs.w / 2;
  const cy = vs.h / 2;
  const redPhase = s.reducedMotion ? true : Math.sin((now / 1000) * Math.PI * 2 * 1.5) >= 0;

  for (const item of candidates.slice(0, 3)) {
    const vx = item.sx - cx;
    const vy = item.sy - cy;
    const ang = Math.atan2(vy, vx);
    const halfW = Math.max(1, vs.w / 2 - inset);
    const halfH = Math.max(1, vs.h / 2 - inset);
    const k = Math.min(halfW / Math.max(1, Math.abs(vx)), halfH / Math.max(1, Math.abs(vy)));
    let ex = Math.max(inset, Math.min(vs.w - inset, cx + vx * k));
    let ey = Math.max(inset, Math.min(vs.h - inset, cy + vy * k));

    // Keep clear of mobile touch controls at the bottom on touch viewports
    const touchTop = vs.h - 208;
    if (isTouchLayout && ey > touchTop && (ex < vs.w * 0.48 || ex > vs.w - 220)) {
      ey = Math.max(inset, touchTop);
    }

    // Keep clear of top-right radar and icon tools; on short landscape phones
    // where radarBottom overlaps touchTop, push left of the radar.
    const { top: safeTop, right: safeRight } = readSafeAreaInsets();
    const radarLeft = vs.w - radar - Math.max(12, safeRight) - 12;
    const radarBottom = radar + Math.max(12, safeTop) + 12;
    if (ex > radarLeft && ey < radarBottom) {
      if (isTouchLayout && radarBottom > touchTop) ex = radarLeft;
      else if (Math.abs(ex - radarLeft) < Math.abs(ey - radarBottom)) ex = radarLeft;
      else ey = radarBottom;
    }

    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(ang);
    ctx.fillStyle = redPhase ? "#ff5268" : "#4ea0ff";
    ctx.strokeStyle = "rgba(7,9,12,0.9)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(7, 0);
    ctx.lineTo(-5, 6);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-5, -6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

export function drawMinimap(
  ctx: CanvasRenderingContext2D,
  s: DrawState,
  vs: { w: number; h: number },
  now = 0,
) {
  const size = Math.max(118, Math.min(172, Math.min(vs.w, vs.h) * 0.22));
  const rad = size / 2;
  const { cx, cy } = computeRadarCenter(vs, rad);
  const range = 900;
  const scale = rad / range;
  const px = s.player.x;
  const py = s.player.y;
  const toX = (x: number) => cx + (x - px) * scale;
  const toY = (y: number) => cy + (y - py) * scale;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, rad + 1.5, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(7, 10, 14, 0.55)";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = s.player.wanted > 0 ? "rgba(226, 61, 61, 0.7)" : "rgba(232, 237, 242, 0.22)";
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "rgba(10, 16, 20, 0.92)";
  ctx.fill();

  ctx.fillStyle = "#2c353c";
  for (let x = 0; x < WORLD.w; x += STEP) ctx.fillRect(toX(x), toY(0), Math.max(3, ROAD * scale), WORLD.h * scale);
  for (let y = 0; y < WORLD.h; y += STEP) ctx.fillRect(toX(0), toY(y), WORLD.w * scale, Math.max(3, ROAD * scale));

  ctx.fillStyle = "#1a261c";
  for (const p of s.parks) ctx.fillRect(toX(p.x), toY(p.y), p.w * scale, p.h * scale);

  ctx.fillStyle = "#394249";
  for (const b of s.buildings) {
    if (Math.abs(b.x + b.w / 2 - px) > range + 80 || Math.abs(b.y + b.h / 2 - py) > range + 80) continue;
    ctx.fillRect(toX(b.x), toY(b.y), Math.max(2, b.w * scale), Math.max(2, b.h * scale));
  }

  const pois: { x: number; y: number; color: string }[] = [
    { x: GARAGE_DROP.x + GARAGE_DROP.w / 2, y: GARAGE_DROP.y + GARAGE_DROP.h / 2, color: "#c6f06a" },
    { x: PAY_SPRAY.x + PAY_SPRAY.w / 2, y: PAY_SPRAY.y + PAY_SPRAY.h / 2, color: "#7ec8e3" },
    { x: CHOP_SHOP.x + CHOP_SHOP.w / 2, y: CHOP_SHOP.y + CHOP_SHOP.h / 2, color: "#c6a06a" },
    { x: MOTEL.x + MOTEL.w / 2, y: MOTEL.y + MOTEL.h / 2, color: "#9aa7b2" },
  ];
  for (const p of pois) {
    if (Math.hypot(p.x - px, p.y - py) > range) continue;
    ctx.fillStyle = p.color;
    ctx.fillRect(toX(p.x) - 2, toY(p.y) - 2, 4, 4);
  }

  for (const v of s.parked) {
    if (v.cop || v === s.player.vehicle) continue;
    if (!v.owned && !(v.hot && inGaragePark(v.x, v.y))) continue;
    const dx = v.x - px;
    const dy = v.y - py;
    const d = Math.hypot(dx, dy) || 1;
    const on = d <= range * 0.92;
    const bx = on ? toX(v.x) : cx + (dx / d) * rad * 0.84;
    const by = on ? toY(v.y) : cy + (dy / d) * rad * 0.84;
    ctx.fillStyle = v.owned ? "#e8c547" : "#c6f06a";
    ctx.fillRect(bx - 2.5, by - 2.5, 5, 5);
  }

  ctx.fillStyle = "#e23d3d";
  for (const c of s.cops) {
    if (!c.alive || Math.hypot(c.x - px, c.y - py) > range) continue;
    ctx.fillRect(toX(c.x) - 2, toY(c.y) - 2, 4, 4);
  }

  if (s.courierVan && s.courierVan.vehicle.alive) {
    const cv = s.courierVan.vehicle;
    const dx = cv.x - px;
    const dy = cv.y - py;
    const d = Math.hypot(dx, dy) || 1;
    const on = d <= range * 0.92;
    const vx = on ? toX(cv.x) : cx + (dx / d) * rad * 0.86;
    const vy = on ? toY(cv.y) : cy + (dy / d) * rad * 0.86;
    ctx.fillStyle = "#ffda59";
    ctx.fillRect(vx - 3, vy - 3, 6, 6);
  }

  if (s.remotePlayers) {
    for (const rp of s.remotePlayers) {
      const dx = rp.x - px;
      const dy = rp.z - py;
      const d = Math.hypot(dx, dy) || 1;
      const on = d <= range * 0.92;
      const rx = on ? toX(rp.x) : cx + (dx / d) * rad * 0.88;
      const ry = on ? toY(rp.z) : cy + (dy / d) * rad * 0.88;
      ctx.fillStyle = (rp.flags & 1) !== 0 ? "#ffda59" : "#47f5ef";
      ctx.strokeStyle = "#07090c";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(rx, ry, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  const pulse = 3.4 + Math.sin(now / 160) * 1.6;
  const pings = s.nav ? [s.nav, ...s.markers.filter((m) => Math.hypot(m.x - s.nav!.x, m.y - s.nav!.y) > 24)] : s.markers;
  pings.forEach((m, i) => {
    const dx = m.x - px;
    const dy = m.y - py;
    const d = Math.hypot(dx, dy) || 1;
    const on = d <= range * 0.92;
    const sx = on ? toX(m.x) : cx + (dx / d) * rad * 0.88;
    const sy = on ? toY(m.y) : cy + (dy / d) * rad * 0.88;
    ctx.fillStyle = "#d97a32";
    ctx.beginPath();
    ctx.arc(sx, sy, i === 0 ? (on ? pulse : 4) : 2.5, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.restore();

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(s.player.angle);
  ctx.fillStyle = "#e8edf2";
  ctx.beginPath();
  ctx.moveTo(8, 0);
  ctx.lineTo(-6, 5.5);
  ctx.lineTo(-2.5, 0);
  ctx.lineTo(-6, -5.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = "#d97a32";
  ctx.font = "700 11px Barlow Condensed, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("N", cx, cy - rad + 13);
}

export function drawMapOverlay(ctx: CanvasRenderingContext2D, s: DrawState, vs: { w: number; h: number }) {
  const pad = 28;
  const mw = vs.w - pad * 2;
  const mh = vs.h - pad * 2;
  const mx = pad;
  const my = pad;
  ctx.fillStyle = "rgba(7,9,12,0.82)";
  ctx.fillRect(0, 0, vs.w, vs.h);
  ctx.fillStyle = "#0e141a";
  ctx.fillRect(mx, my, mw, mh);
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.strokeRect(mx, my, mw, mh);
  const sx = mw / WORLD.w;
  const sy = mh / WORLD.h;
  ctx.fillStyle = "#1a261c";
  ctx.fillRect(mx, my, mw, mh);
  const ownedSet = new Set(s.controlled ?? []);
  for (const d of DISTRICTS) {
    const owned = ownedSet.has(d.name);
    ctx.fillStyle = d.neon + (owned ? "40" : "24");
    ctx.fillRect(mx + d.x * sx, my + d.y * sy, d.w * sx, d.h * sy);
    ctx.strokeStyle = d.neon + (owned ? "aa" : "44");
    ctx.lineWidth = owned ? 2 : 1;
    ctx.strokeRect(mx + d.x * sx, my + d.y * sy, d.w * sx, d.h * sy);
    ctx.fillStyle = d.neon;
    ctx.font = "bold 13px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(
      `${d.name} · ${d.crew.toUpperCase()}${owned ? " ★" : ""}`,
      mx + d.x * sx + 8,
      my + d.y * sy + 44,
      d.w * sx - 16,
    );
  }
  ctx.fillStyle = "#3a4148";
  for (let x = 0; x < WORLD.w; x += STEP) ctx.fillRect(mx + x * sx, my, ROAD * sx, mh);
  for (let y = 0; y < WORLD.h; y += STEP) ctx.fillRect(mx, my + y * sy, mw, ROAD * sy);
  ctx.fillStyle = "#2a333a";
  for (const b of s.buildings) {
    ctx.fillRect(mx + b.x * sx, my + b.y * sy, Math.max(3, b.w * sx), Math.max(3, b.h * sy));
    if (b.label) {
      ctx.fillStyle = "#d5dde4";
      ctx.font = "600 10px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(b.label, mx + (b.x + b.w / 2) * sx, my + (b.y + b.h / 2) * sy);
      ctx.fillStyle = "#2a333a";
    }
  }
  if (s.dispatchRoute) {
    ctx.save();
    ctx.strokeStyle = s.dispatchRoute.to.neon;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(mx + s.dispatchRoute.from.x * sx, my + s.dispatchRoute.from.y * sy);
    ctx.lineTo(mx + s.dispatchRoute.to.x * sx, my + s.dispatchRoute.to.y * sy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }
  for (const d of DISTRICTS) {
    const hx = mx + d.hub.x * sx;
    const hy = my + d.hub.y * sy;
    ctx.fillStyle = "#0b1222";
    ctx.strokeStyle = d.neon;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(hx, hy - 5);
    ctx.lineTo(hx + 5, hy);
    ctx.lineTo(hx, hy + 5);
    ctx.lineTo(hx - 5, hy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = "#d97a32";
  for (const m of s.markers) {
    ctx.beginPath();
    ctx.arc(mx + m.x * sx, my + m.y * sy, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#e8c547";
  for (const e of s.envelopes) {
    if (!e.taken) ctx.fillRect(mx + e.x * sx - 2, my + e.y * sy - 2, 4, 4);
  }
  ctx.fillStyle = "#e23d3d";
  for (const c of s.cops) {
    if (c.alive) ctx.fillRect(mx + c.x * sx - 2, my + c.y * sy - 2, 4, 4);
  }
  if (s.courierVan && s.courierVan.vehicle.alive) {
    const cv = s.courierVan.vehicle;
    ctx.fillStyle = "#ffda59";
    ctx.fillRect(mx + cv.x * sx - 4, my + cv.y * sy - 4, 8, 8);
  }
  if (s.remotePlayers) {
    for (const rp of s.remotePlayers) {
      const rx = mx + rp.x * sx;
      const ry = my + rp.z * sy;
      ctx.fillStyle = (rp.flags & 1) !== 0 ? "#ffda59" : "#47f5ef";
      ctx.beginPath();
      ctx.arc(rx, ry, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#e8edf2";
      ctx.font = "700 10px Barlow Condensed, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`★ ${rp.name}`, rx, ry - 7);
    }
  }
  ctx.fillStyle = "#e8c547";
  for (const v of s.parked) {
    if (v.owned || (v.hot && inGaragePark(v.x, v.y))) ctx.fillRect(mx + v.x * sx - 3, my + v.y * sy - 3, 6, 6);
  }
  ctx.fillStyle = "#c6f06a";
  ctx.fillRect(mx + (GARAGE_DROP.x + GARAGE_DROP.w / 2) * sx - 3, my + (GARAGE_DROP.y + GARAGE_DROP.h / 2) * sy - 3, 6, 6);
  ctx.fillStyle = "#e8edf2";
  ctx.beginPath();
  ctx.arc(mx + s.player.x * sx, my + s.player.y * sy, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#e8edf2";
  ctx.font = "700 18px Barlow Condensed, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("RIDGE CITY", mx + 12, my + 24);
}

export { hash };
