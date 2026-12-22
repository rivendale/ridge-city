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
import {
  STREET_COLORS,
  computeBuildingStyle,
  computeIntersectionCrosswalks,
  computeNightFactor,
  computeRoadBlockSegments,
  computeVehicleLightSpec,
} from "./streetStyle";
import { CHOP_SHOP, DISTRICTS, DOCK_RAMP, GARAGE_BAY, GARAGE_DROP, MOTEL, PAY_SPRAY, PIER_DROP, ROAD, STEP, WORLD, hash, inGaragePark } from "./world";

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
}

const PROP_SRC = [
  import.meta.env.BASE_URL + "game/props/prop-1.png",
  import.meta.env.BASE_URL + "game/props/prop-2.png",
  import.meta.env.BASE_URL + "game/props/prop-3.png",
  import.meta.env.BASE_URL + "game/props/prop-4.png",
  import.meta.env.BASE_URL + "game/props/prop-5.png",
  import.meta.env.BASE_URL + "game/props/prop-6.png",
  import.meta.env.BASE_URL + "game/props/prop-7.png",
  import.meta.env.BASE_URL + "game/props/prop-8.png",
  import.meta.env.BASE_URL + "game/props/prop-9.png",
];

export interface Assets {
  asphalt: CanvasPattern | null;
  grass: CanvasPattern | null;
  water: CanvasPattern | null;
  props: HTMLImageElement[];
  ready: boolean;
}

function loadImg(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export async function loadAssets(ctx: CanvasRenderingContext2D): Promise<Assets> {
  const assets: Assets = { asphalt: null, grass: null, water: null, props: [], ready: false };
  try {
    const [asphalt, grass, water, ...props] = await Promise.all([
      loadImg(import.meta.env.BASE_URL + "game/asphalt.jpg"),
      loadImg(import.meta.env.BASE_URL + "game/grass.jpg"),
      loadImg(import.meta.env.BASE_URL + "game/water.jpg"),
      ...PROP_SRC.map((s) => loadImg(s)),
    ]);
    assets.asphalt = ctx.createPattern(asphalt, "repeat");
    assets.grass = ctx.createPattern(grass, "repeat");
    assets.water = ctx.createPattern(water, "repeat");
    assets.props = props;
    assets.ready = true;
  } catch {
    assets.ready = false;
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
  active?: boolean;
  isPlayer?: boolean;
  night?: number;
  reducedMotion?: boolean;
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
    const redMix = lightOpts?.reducedMotion
      ? 0.5
      : 0.5 + 0.5 * Math.sin((now / 1000) * Math.PI * 2 * 1.5);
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
  ctx.fillStyle = "rgba(48, 68, 86, 0.92)";
  rr(ctx, cabinX - cabinW / 2, -h / 2 + 2.2, cabinW, h - 4.4, 1.8);
  ctx.fill();
  ctx.fillStyle = "rgba(210, 228, 240, 0.22)";
  ctx.fillRect(cabinX - cabinW / 2 + 1, -h / 2 + 2.2, Math.max(3, cabinW * 0.32), h - 4.4);
  ctx.fillStyle = lightSpec.headlightAlpha > 0 ? "#fff4cc" : "#d9cfa0";
  ctx.fillRect(w / 2 - 3.2, -h / 2 + 1.8, 3.2, 3.4);
  ctx.fillRect(w / 2 - 3.2, h / 2 - 5.2, 3.2, 3.4);
  ctx.fillStyle = lightSpec.braking ? "#ff5a4a" : lightSpec.taillightAlpha > 0 ? "#df443a" : "#9c322b";
  ctx.fillRect(-w / 2, -h / 2 + 1.8, 2.6, 3.4);
  ctx.fillRect(-w / 2, h / 2 - 5.2, 2.6, 3.4);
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
  }
  if (siren || type === "cop") {
    const on = lightOpts?.reducedMotion ? true : Math.sin(now / 85) > 0;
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
  ctx.translate(x, y);
  if (down > 0) ctx.rotate(1.15);
  else ctx.rotate(angle || 0);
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
    ctx.strokeText("MACK", x, y + 28);
    ctx.fillStyle = "#e8edf2";
    ctx.fillText("MACK", x, y + 28);
    return;
  }
  ctx.restore();
}

export function drawWorld(ctx: CanvasRenderingContext2D, s: DrawState, assets: Assets) {
  const { vs, camera } = s;
  const left = camera.x;
  const top = camera.y;
  const right = camera.x + vs.w;
  const bot = camera.y + vs.h;
  const inView = (x: number, y: number, w = 0, h = 0) =>
    x + w >= left - 40 && x <= right + 40 && y + h >= top - 40 && y <= bot + 40;

  if (assets.grass) {
    ctx.save();
    ctx.fillStyle = assets.grass;
    ctx.fillRect(left, top, vs.w, vs.h);
    ctx.restore();
  } else {
    ctx.fillStyle = "#1a261c";
    ctx.fillRect(left, top, vs.w, vs.h);
  }

  for (const p of s.parks) {
    ctx.fillStyle = "rgba(36, 72, 42, 0.55)";
    ctx.fillRect(p.x, p.y, p.w, p.h);
    ctx.strokeStyle = "rgba(180, 200, 140, 0.25)";
    ctx.strokeRect(p.x, p.y, p.w, p.h);
  }

  if (assets.water) {
    ctx.save();
    ctx.fillStyle = assets.water;
    ctx.fillRect(0, WORLD.h - 170, WORLD.w, 190);
    ctx.restore();
  } else {
    ctx.fillStyle = "#163038";
    ctx.fillRect(0, WORLD.h - 170, WORLD.w, 190);
  }
  ctx.fillStyle = "#1c3c44";
  ctx.fillRect(0, WORLD.h - 170, WORLD.w, 10);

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

  if (assets.asphalt) {
    ctx.save();
    ctx.fillStyle = assets.asphalt;
    for (let x = 0; x < WORLD.w; x += STEP) ctx.fillRect(x, 0, ROAD, WORLD.h);
    for (let y = 0; y < WORLD.h; y += STEP) ctx.fillRect(0, y, WORLD.w, ROAD);
    ctx.fillRect(0, WORLD.h - 250, WORLD.w, 88);
    ctx.restore();
  } else {
    ctx.fillStyle = "#323940";
    for (let x = 0; x < WORLD.w; x += STEP) ctx.fillRect(x, 0, ROAD, WORLD.h);
    for (let y = 0; y < WORLD.h; y += STEP) ctx.fillRect(0, y, WORLD.w, ROAD);
    ctx.fillRect(0, WORLD.h - 250, WORLD.w, 88);
  }

  ctx.fillStyle = STREET_COLORS.asphaltGlaze;
  for (let x = 0; x < WORLD.w; x += STEP) {
    if (x + ROAD < left || x > right) continue;
    ctx.fillRect(x, Math.max(0, top - 20), ROAD, Math.min(WORLD.h, bot + 20) - Math.max(0, top - 20));
  }
  for (let y = 0; y < WORLD.h; y += STEP) {
    if (y + ROAD < top || y > bot) continue;
    ctx.fillRect(Math.max(0, left - 20), y, Math.min(WORLD.w, right + 20) - Math.max(0, left - 20), ROAD);
  }

  const DISTRICT_WASH: Record<string, string> = {
    HEIGHTS: "rgba(52, 82, 42, 0.14)",
    WESTSIDE: "rgba(78, 58, 36, 0.1)",
    DOWNTOWN: "rgba(16, 24, 38, 0.18)",
    "EAST END": "rgba(48, 40, 56, 0.08)",
    DOCKS: "rgba(28, 50, 56, 0.16)",
  };
  for (const d of DISTRICTS) {
    if (d.x + d.w < left || d.x > right || d.y + d.h < top || d.y > bot) continue;
    ctx.fillStyle = DISTRICT_WASH[d.name] ?? "transparent";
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

  ctx.fillStyle = "#c9a24a";
  ctx.fillRect(DOCK_RAMP.x, DOCK_RAMP.y, DOCK_RAMP.w, DOCK_RAMP.h);
  ctx.fillStyle = "#f2e2a0";
  for (let i = 0; i < 5; i++) ctx.fillRect(DOCK_RAMP.x + 8 + i * 16, DOCK_RAMP.y + 6, 8, DOCK_RAMP.h - 12);
  ctx.fillStyle = "#1a1c20";
  ctx.beginPath();
  ctx.moveTo(DOCK_RAMP.x + DOCK_RAMP.w - 6, DOCK_RAMP.y + 4);
  ctx.lineTo(DOCK_RAMP.x + DOCK_RAMP.w + 16, DOCK_RAMP.y + DOCK_RAMP.h / 2);
  ctx.lineTo(DOCK_RAMP.x + DOCK_RAMP.w - 6, DOCK_RAMP.y + DOCK_RAMP.h - 4);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#d97a32";
  ctx.font = "700 11px Barlow Condensed, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("RAMP", DOCK_RAMP.x + DOCK_RAMP.w / 2, DOCK_RAMP.y + 16);

  for (const b of s.buildings) {
    if (!inView(b.x, b.y, b.w, b.h)) continue;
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
    const dname = DISTRICTS.find((d) => b.x >= d.x && b.x < d.x + d.w && b.y >= d.y && b.y < d.y + d.h)?.name;
    const overlay: Record<string, string> = {
      HEIGHTS: "rgba(96, 52, 28, 0.2)",
      WESTSIDE: "rgba(72, 54, 32, 0.16)",
      DOWNTOWN: "rgba(10, 18, 32, 0.26)",
      "EAST END": "rgba(42, 36, 54, 0.14)",
      DOCKS: "rgba(90, 44, 28, 0.22)",
    };
    const lit = night > 0.3;

    if (!s.enhanced) {
      ctx.fillStyle = "rgba(0,0,0,0.32)";
      ctx.fillRect(b.x + 8, b.y + 10, b.w, b.h);
      ctx.fillStyle = b.color;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      if (dname && overlay[dname]) {
        ctx.fillStyle = overlay[dname];
        ctx.fillRect(b.x, b.y, b.w, b.h);
      }
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.fillRect(b.x + b.w - 10, b.y, 10, b.h);
      ctx.fillRect(b.x, b.y + b.h - 8, b.w, 8);
      ctx.fillStyle = "rgba(0,0,0,0.4)";
      ctx.fillRect(b.x, b.y, b.w, 8);
      const cols = Math.max(2, Math.floor(b.w / 44));
      const rows = Math.max(1, Math.floor((b.h - 28) / 32));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const on = ((b.x + c * 13 + r) % 3) !== 0;
          ctx.fillStyle = on
            ? lit
              ? "rgba(232,196,110,0.7)"
              : "rgba(232,196,110,0.35)"
            : "rgba(20,24,28,0.45)";
          ctx.fillRect(b.x + 12 + c * 40, b.y + 22 + r * 30, 12, 12);
        }
      }
      ctx.fillStyle = "rgba(40,44,48,0.8)";
      ctx.fillRect(b.x + b.w * 0.55, b.y + 4, 16, 10);
      if (b.shop) {
        ctx.fillStyle = "#c45a2a";
        ctx.fillRect(b.x + 16, b.y + b.h - 8, b.w - 32, 4);
        ctx.fillStyle = "#1a1410";
        ctx.fillRect(b.x + b.w / 2 - 8, b.y + b.h - 18, 16, 16);
      }
      if (b.label) {
        ctx.fillStyle = "#d5dde4";
        ctx.font = "700 11px IBM Plex Sans, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h - 10);
      }
      continue;
    }

    const style = computeBuildingStyle(b);
    const facadeH = Math.min(style.height, Math.floor(b.h * 0.3));
    const roofX = b.x + style.roofInset;
    const roofY = b.y + style.roofInset;
    const roofW = Math.max(8, b.w - style.roofInset * 2);
    const roofH = Math.max(8, b.h - style.roofInset - facadeH);

    // 1. Cast shadow
    ctx.fillStyle = "rgba(5,10,20,0.34)";
    ctx.fillRect(b.x + style.shadowX, b.y + style.shadowY, b.w, b.h);

    // 2. South-facing facade & parapet body using b.roof
    ctx.fillStyle = b.roof;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(b.x, b.y + b.h - facadeH, b.w, facadeH);

    // 3. Roof surface using b.color + district overlay
    ctx.fillStyle = b.color;
    ctx.fillRect(roofX, roofY, roofW, roofH);
    if (dname && overlay[dname]) {
      ctx.fillStyle = overlay[dname];
      ctx.fillRect(roofX, roofY, roofW, roofH);
    }

    // 4. North & west warm rim highlights + subtle south/east bevel
    ctx.fillStyle = "rgba(255,235,195,0.22)";
    ctx.fillRect(roofX, roofY, roofW, style.roofHighlight);
    ctx.fillRect(roofX, roofY + style.roofHighlight, style.roofHighlight, Math.max(0, roofH - style.roofHighlight));
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(roofX + roofW - 2, roofY, 2, roofH);
    ctx.fillRect(roofX, roofY + roofH - 2, roofW, 2);

    // 5. Rooftop vents, skylights, windows & signage
    const bh = hash(b.x, b.y) >>> 0;
    const ventW = style.kind === "civic" ? 20 : 14;
    const ventH = style.kind === "civic" ? 12 : 9;
    const vx = roofX + 12 + (bh % Math.max(12, Math.floor(roofW * 0.45)));
    const vy = roofY + 8 + ((bh >>> 5) % Math.max(8, Math.floor(roofH * 0.3)));
    ctx.fillStyle = "rgba(0,0,0,0.26)";
    ctx.fillRect(vx + 2, vy + 2, ventW, ventH);
    ctx.fillStyle = "rgba(44,50,58,0.9)";
    ctx.fillRect(vx, vy, ventW, ventH);
    ctx.fillStyle = "rgba(255,255,255,0.14)";
    ctx.fillRect(vx, vy, ventW, 1.5);
    if (roofW >= 150) {
      const sx = roofX + roofW - 34 - ((bh >>> 9) % 18);
      const sy = roofY + 10 + ((bh >>> 13) % Math.max(8, Math.floor(roofH * 0.25)));
      ctx.fillStyle = "rgba(22,34,46,0.75)";
      ctx.fillRect(sx, sy, 18, 10);
      ctx.fillStyle = lit ? "rgba(232,196,110,0.22)" : "rgba(180,210,235,0.18)";
      ctx.fillRect(sx + 2, sy + 2, 14, 6);
    }

    const cols = Math.max(2, Math.floor((b.w - 24) / 40));
    const winY = b.y + b.h - Math.max(8, Math.floor(facadeH * 0.72));
    const winH = Math.min(8, Math.max(5, Math.floor(facadeH * 0.45)));
    const rows = style.kind === "house" ? 1 : Math.max(1, Math.floor((roofH - 26) / 34));
    for (let c = 0; c < cols; c++) {
      const wx = b.x + 14 + c * 38;
      if (wx + 10 > b.x + b.w - 10) continue;
      if (b.shop && Math.abs(wx + 5 - (b.x + b.w / 2)) < 14) continue;
      const on = ((b.x + b.y + c * 13) % 3) !== 0;
      if (on && lit) {
        ctx.fillStyle = "rgba(255,196,88,0.12)";
        ctx.beginPath();
        ctx.arc(wx + 5, winY + winH / 2, 7 + 5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = on
        ? lit
          ? "rgba(242,202,116,0.82)"
          : "rgba(232,196,110,0.38)"
        : "rgba(16,20,26,0.55)";
      ctx.fillRect(wx, winY, 10, winH);
    }
    const rWinMaxY = b.label ? roofY + roofH - 20 : roofY + roofH - 8;
    if (rows >= 1 && roofH >= 48) {
      const rCols = Math.max(2, Math.floor((roofW - 20) / 42));
      for (let r = 0; r < Math.min(2, rows); r++) {
        for (let c = 0; c < rCols; c++) {
          const rwx = roofX + 12 + c * 40;
          const rwy = roofY + 24 + r * 30;
          if (rwx + 10 > roofX + roofW - 8 || rwy + 10 > rWinMaxY) continue;
          const on = ((b.x + b.y + c * 17 + r * 7) % 3) !== 0;
          if (on && lit) {
            ctx.fillStyle = "rgba(255,196,88,0.12)";
            ctx.beginPath();
            ctx.arc(rwx + 5, rwy + 5, 7 + 5, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = on
            ? lit
              ? "rgba(232,196,110,0.68)"
              : "rgba(232,196,110,0.28)"
            : "rgba(18,22,28,0.4)";
          ctx.fillRect(rwx, rwy, 10, 10);
        }
      }
    }

    if (b.shop) {
      const doorH = Math.min(14, facadeH);
      ctx.fillStyle = "#c45a2a";
      ctx.fillRect(b.x + 16, b.y + b.h - facadeH, b.w - 32, 3);
      ctx.fillStyle = "#1a1410";
      ctx.fillRect(b.x + b.w / 2 - 8, b.y + b.h - doorH, 16, doorH);
    }
    if (b.label) {
      ctx.save();
      ctx.font = "700 11px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;
      ctx.strokeStyle = "rgba(6,8,12,0.82)";
      ctx.lineWidth = 3;
      const labelY = roofY + roofH - 7;
      ctx.strokeText(b.label, b.x + b.w / 2, labelY);
      ctx.fillStyle = "#e6edf4";
      ctx.fillText(b.label, b.x + b.w / 2, labelY);
      ctx.restore();
    }
  }

  for (const pr of s.props) {
    if (!inView(pr.x - 20, pr.y - 20, 40, 40)) continue;
    const img = assets.props[pr.frame];
    if (img && img.complete) {
      const sz = pr.kind === "tree" ? 36 : 22;
      ctx.drawImage(img, pr.x - sz / 2, pr.y - sz / 2, sz, sz);
    } else {
      ctx.fillStyle =
        pr.kind === "tree" ? "#2f5a3a" : pr.kind === "hydrant" ? "#b83a32" : "#3a4148";
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, pr.r * 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export function drawActors(ctx: CanvasRenderingContext2D, s: DrawState, now: number) {
  const pulse = 0.45 + 0.55 * Math.sin(now / 220);
  for (const m of s.markers) {
    ctx.beginPath();
    ctx.fillStyle = `rgba(217,122,50,${0.2 + pulse * 0.25})`;
    ctx.arc(m.x, m.y, 28 + pulse * 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = "#d97a32";
    ctx.arc(m.x, m.y, 8, 0, Math.PI * 2);
    ctx.fill();
  }
  drawWorldNav(ctx, s, now);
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
  const left = s.camera.x - 140;
  const top = s.camera.y - 140;
  const right = s.camera.x + s.vs.w + 140;
  const bot = s.camera.y + s.vs.h + 140;
  const inView = (x: number, y: number) => x >= left && x <= right && y >= top && y <= bot;
  const night = computeNightFactor(s.hour);
  for (const v of s.parked) if (!v.taken && inView(v.x, v.y)) drawCar(ctx, v, false, now, false, { active: false, night, reducedMotion: s.reducedMotion });
  for (const t of s.traffic) if (t.alive && inView(t.x, t.y)) drawCar(ctx, t, false, now, false, { active: true, night, reducedMotion: s.reducedMotion });
  for (const c of s.cops) if (c.alive && inView(c.x, c.y)) drawCar(ctx, c, s.player.wanted > 0, now, false, { active: true, night, reducedMotion: s.reducedMotion });
  for (const p of s.peds) drawPerson(ctx, p.x, p.y, p.wander, p.color, p.kind, p.down);
  const player = s.player;
  if (player.vehicle) {
    const v = player.vehicle;
    const playerLights = { active: true, isPlayer: true, night, reducedMotion: s.reducedMotion };
    if (s.lift > 0) {
      ctx.save();
      ctx.translate(-10, -16);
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
  for (const p of s.particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    if (p.text) {
      ctx.fillStyle = p.color;
      ctx.font = "700 13px Barlow Condensed, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(p.text, p.x, p.y);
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
  const ang = Math.atan2(dy, dx);
  const meters = Math.max(1, Math.round(d / 8));
  const radar = Math.max(118, Math.min(172, Math.min(vs.w, vs.h) * 0.22));
  const padL = 22;
  const padR = radar + 26;
  const padT = 22;
  const padB = 110;
  const sx = t.x - s.camera.x + s.camera.shakeX;
  const sy = t.y - s.camera.y + s.camera.shakeY;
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
  const zoom = s.vs.zoom ?? 1;
  const inset = 28;
  const radar = Math.max(118, Math.min(172, Math.min(vs.w, vs.h) * 0.22));
  const isTouchLayout = s.isTouchLayout ?? vs.w <= 820;

  const candidates: { d: number; sx: number; sy: number }[] = [];
  for (const c of s.cops) {
    if (!c.alive || (c.distracted ?? 0) > 0) continue;
    const d = Math.hypot(c.x - s.player.x, c.y - s.player.y);
    if (d > 560) continue;
    const sx = (c.x - s.camera.x + s.camera.shakeX) * zoom;
    const sy = (c.y - s.camera.y + s.camera.shakeY) * zoom;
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
    const radarLeft = vs.w - radar - 24;
    const radarBottom = radar + 24;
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
  const cx = vs.w - rad - 12;
  const cy = rad + 12;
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
