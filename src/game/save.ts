import { MAYHEM_DISTRICTS } from "#iso";
import type { CarType, Difficulty, JobId } from "./types";

const KEY = "ridgecity-save-v1";
const SAVE_VERSION = 2;

export interface SaveBlob {
  version: number;
  cash: number;
  jobId: JobId;
  jobProg: number;
  wanted: number;
  x: number;
  y: number;
  respect: number;
  envelopes: boolean[];
  owned: { type: string; color: string; x: number; y: number }[];
  difficulty: Difficulty;
  hour: number;
  onClock?: boolean;
  savedAt?: number;
  heldJob?: JobId | null;
  ride?: { type: CarType; color: string; angle: number; owned?: boolean } | null;
  peakWanted?: number;
  stashUses?: number;
  sportsUses?: number;
  controlled: string[];
  dispatchIndex: number;
}

const defaults: SaveBlob = {
  version: SAVE_VERSION,
  cash: 0,
  jobId: "meet",
  jobProg: 0,
  wanted: 0,
  x: 2780,
  y: 2720,
  respect: 0,
  envelopes: [],
  owned: [],
  difficulty: "beginner",
  hour: 16,
  onClock: true,
  controlled: [],
  dispatchIndex: 0,
};

export function saveStamp() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return "";
    const t = (JSON.parse(raw) as { savedAt?: number }).savedAt;
    if (!t) return "";
    return new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}
export function hasSave() {
  try {
    return !!localStorage.getItem(KEY);
  } catch {
    return false;
  }
}

function finiteNum(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function optionalNonNegInt(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : undefined;
}

export function loadSave(): SaveBlob | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const p = parsed as Record<string, unknown>;
    const jobId: JobId =
      typeof p.jobId === "string" && VALID_JOB_IDS.has(p.jobId as JobId)
        ? (p.jobId as JobId)
        : defaults.jobId;
    const difficulty: Difficulty =
      p.difficulty === "beginner" || p.difficulty === "experienced"
        ? p.difficulty
        : defaults.difficulty;
    const heldJob: JobId | null =
      typeof p.heldJob === "string" && VALID_JOB_IDS.has(p.heldJob as JobId)
        ? (p.heldJob as JobId)
        : null;
    let ride: SaveBlob["ride"] = null;
    if (p.ride && typeof p.ride === "object" && !Array.isArray(p.ride)) {
      const r = p.ride as Record<string, unknown>;
      if (typeof r.type === "string" && VALID_CAR_TYPES.has(r.type as CarType)) {
        ride = {
          type: r.type as CarType,
          color: typeof r.color === "string" ? r.color : "",
          angle: finiteNum(r.angle, 0),
          ...(typeof r.owned === "boolean" ? { owned: r.owned } : {}),
        };
      }
    }
    const controlled = new Set<string>();
    if (Array.isArray(p.controlled)) {
      for (const id of p.controlled) {
        if (MAYHEM_DISTRICTS.some(d => d.name === id)) controlled.add(id);
      }
    }
    const index = optionalNonNegInt(p.dispatchIndex) ?? 0;
    return {
      version: SAVE_VERSION,
      controlled: [...controlled],
      dispatchIndex: Number.isSafeInteger(index) ? index : 0,
      cash: Math.max(0, finiteNum(p.cash, defaults.cash)),
      jobId,
      jobProg: Math.max(0, Math.floor(finiteNum(p.jobProg, defaults.jobProg))),
      wanted: Math.max(0, Math.min(5, Math.floor(finiteNum(p.wanted, defaults.wanted)))),
      x: finiteNum(p.x, defaults.x),
      y: finiteNum(p.y, defaults.y),
      respect: Math.max(0, Math.floor(finiteNum(p.respect, defaults.respect))),
      envelopes: Array.isArray(p.envelopes) ? p.envelopes.map((v) => v === true) : [],
      owned: Array.isArray(p.owned) ? (p.owned as SaveBlob["owned"]) : [],
      difficulty,
      hour: finiteNum(p.hour, defaults.hour),
      onClock: typeof p.onClock === "boolean" ? p.onClock : defaults.onClock,
      savedAt: typeof p.savedAt === "number" && Number.isFinite(p.savedAt) ? p.savedAt : undefined,
      heldJob,
      ride,
      peakWanted: optionalNonNegInt(p.peakWanted),
      stashUses: optionalNonNegInt(p.stashUses),
      sportsUses: optionalNonNegInt(p.sportsUses),
    };
  } catch {
    return null;
  }
}

export function writeSave(blob: SaveBlob) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...blob, version: SAVE_VERSION }));
  } catch {
    /* private mode */
  }
}

export const VALID_OWNED_CAR_TYPES = new Set<CarType>(["compact", "coupe", "sedan", "van", "sport", "taxi"]);
export const VALID_CAR_TYPES = new Set<CarType>(["compact", "coupe", "sedan", "van", "sport", "taxi", "cop"]);
export const MAX_SAVED_OWNED_CARS = 24;
export const STORY_JOB_ORDER: readonly JobId[] = [
  "meet",
  "boost1",
  "shop1",
  "boost2",
  "shop2",
  "evade",
  "taxi",
  "finale",
];
const VALID_JOB_IDS = new Set<JobId>(["meet", "boost1", "shop1", "boost2", "shop2", "evade", "taxi", "finale", "radio", "done"]);
export const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
/** Sentinel off-map threshold: fenced cars are parked at (-400, -400) and must not be clamped back onto the map. */
const FENCED_OFFMAP_COORD = -200;

export interface RestoredOwnedCar {
  type: CarType;
  color?: string;
  x: number;
  y: number;
  rawX: number;
  rawY: number;
}

export function dedupeOwnedCars(cars: readonly RestoredOwnedCar[]): RestoredOwnedCar[] {
  const out: RestoredOwnedCar[] = [];
  for (const car of cars) {
    const colorKey = (car.color ?? "").toLowerCase();
    // Near-exact tolerance (< 0.5px) deduplicates repeat save records without
    // collapsing distinct cars spawned side-by-side in the garage lot.
    const isDup = out.some(
      (prev) =>
        prev.type === car.type &&
        (prev.color ?? "").toLowerCase() === colorKey &&
        Math.hypot(prev.x - car.x, prev.y - car.y) < 0.5,
    );
    if (!isDup) out.push(car);
  }
  return out;
}

export function sanitizeOwnedCars(
  raw: unknown,
  worldW: number,
  worldH: number,
): RestoredOwnedCar[] {
  if (!Array.isArray(raw)) return [];
  const valid: RestoredOwnedCar[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.type !== "string" || !VALID_OWNED_CAR_TYPES.has(rec.type as CarType)) continue;
    if (typeof rec.x !== "number" || !Number.isFinite(rec.x)) continue;
    if (typeof rec.y !== "number" || !Number.isFinite(rec.y)) continue;
    if (rec.x <= FENCED_OFFMAP_COORD || rec.y <= FENCED_OFFMAP_COORD) continue;
    const x = Math.max(22, Math.min(worldW - 22, rec.x));
    const y = Math.max(22, Math.min(worldH - 180, rec.y));
    const color = typeof rec.color === "string" && HEX_COLOR_RE.test(rec.color) ? rec.color : undefined;
    valid.push({ type: rec.type as CarType, color, x, y, rawX: rec.x, rawY: rec.y });
  }
  // Dedupe before enforcing the cap so duplicate records do not crowd out distinct cars.
  return dedupeOwnedCars(valid).slice(0, MAX_SAVED_OWNED_CARS);
}

export function findNonOverlappingSpot(
  prefX: number,
  prefY: number,
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
  garageLot: { x: number; y: number; w: number; h: number },
  occupied: readonly { x: number; y: number }[],
  isSolid: (x: number, y: number) => boolean,
  minSpacing = 42,
): { x: number; y: number } {
  const cx = Math.max(bounds.minX, Math.min(bounds.maxX, prefX));
  const cy = Math.max(bounds.minY, Math.min(bounds.maxY, prefY));
  const isClear = (x: number, y: number) =>
    x >= bounds.minX &&
    x <= bounds.maxX &&
    y >= bounds.minY &&
    y <= bounds.maxY &&
    !isSolid(x, y) &&
    occupied.every((o) => Math.hypot(x - o.x, y - o.y) >= minSpacing);

  if (isClear(cx, cy)) return { x: cx, y: cy };

  for (const radius of [48, 96, 144, 192]) {
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8;
      const rx = cx + Math.cos(a) * radius;
      const ry = cy + Math.sin(a) * radius;
      if (isClear(rx, ry)) return { x: rx, y: ry };
    }
  }

  for (let gy = garageLot.y + 28; gy <= garageLot.y + garageLot.h + 220; gy += 48) {
    for (let gx = garageLot.x + 28; gx <= garageLot.x + garageLot.w + 260; gx += 48) {
      if (isClear(gx, gy)) return { x: gx, y: gy };
    }
  }
  for (let gy = garageLot.y - 48; gy >= garageLot.y - 240; gy -= 48) {
    for (let gx = garageLot.x + 28; gx <= garageLot.x + garageLot.w + 260; gx += 48) {
      if (isClear(gx, gy)) return { x: gx, y: gy };
    }
  }

  return { x: cx, y: cy };
}

export function normalizeSavedJob(
  jobId: unknown,
  onClock: boolean | undefined,
  jobProg: unknown,
  heldJob: unknown,
  respect?: unknown,
): { jobId: JobId; onClock: boolean; jobProg: number; heldJob: JobId | null } {
  const validJob: JobId = typeof jobId === "string" && VALID_JOB_IDS.has(jobId as JobId) ? (jobId as JobId) : "meet";
  const validHeld: JobId | null =
    typeof heldJob === "string" && VALID_JOB_IDS.has(heldJob as JobId) && heldJob !== "radio"
      ? (heldJob as JobId)
      : null;
  if (validJob === "radio") {
    if (validHeld) {
      return { jobId: validHeld, onClock: false, jobProg: 0, heldJob: null };
    }
    // Legacy radio saves without `heldJob` carry no separate story-progress field
    // (`respect` also increases from radio gigs and 2+ star street escapes).
    // When `respect` is still below the 7 paid story jobs, clamp cleanly to a valid
    // story job so Mack remains reachable; at >= 7, "done" is unavoidable without a
    // dedicated story field because post-finale free-roam saves use the exact same shape.
    if (
      typeof respect === "number" &&
      Number.isFinite(respect) &&
      respect >= 0 &&
      Math.floor(respect) < STORY_JOB_ORDER.length - 1
    ) {
      const idx = Math.max(1, Math.floor(respect) + 1);
      return { jobId: STORY_JOB_ORDER[idx], onClock: false, jobProg: 0, heldJob: null };
    }
    return { jobId: "done", onClock: false, jobProg: 0, heldJob: null };
  }
  const prog = typeof jobProg === "number" && Number.isFinite(jobProg) ? Math.max(0, Math.floor(jobProg)) : 0;
  return { jobId: validJob, onClock: onClock ?? validJob === "meet", jobProg: prog, heldJob: validHeld };
}

export function clearSave() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ok */
  }
}

// v3: sound and radio default ON. A v2 blob only says muted/music=off because
// that was the old default, so v2 keeps its shake choice and moves to sound on.
const SETTINGS_KEY = "ridgecity-settings-v3";

export function loadSettings() {
  const fallback = { shake: true, muted: false, music: true };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      const old = localStorage.getItem("ridgecity-settings-v2");
      if (!old) return fallback;
      const p2 = JSON.parse(old) as Partial<{ shake: boolean }>;
      return { ...fallback, shake: p2.shake ?? true };
    }
    const parsed = JSON.parse(raw) as Partial<{ shake: boolean; muted: boolean; music: boolean }>;
    return {
      shake: parsed.shake ?? true,
      muted: parsed.muted ?? false,
      music: parsed.music ?? true,
    };
  } catch {
    return fallback;
  }
}

export function writeSettings(s: { shake: boolean; muted: boolean; music: boolean }) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* ok */
  }
}
