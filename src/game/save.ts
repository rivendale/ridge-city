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

export function loadSave(): SaveBlob | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SaveBlob>;
    return { ...defaults, ...parsed, version: SAVE_VERSION };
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
const VALID_JOB_IDS = new Set<JobId>(["meet", "boost1", "shop1", "boost2", "shop2", "evade", "taxi", "finale", "radio", "done"]);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;

export interface RestoredOwnedCar {
  type: CarType;
  color?: string;
  x: number;
  y: number;
  rawX: number;
  rawY: number;
}

export function sanitizeOwnedCars(
  raw: unknown,
  worldW: number,
  worldH: number,
): RestoredOwnedCar[] {
  if (!Array.isArray(raw)) return [];
  const out: RestoredOwnedCar[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.type !== "string" || !VALID_OWNED_CAR_TYPES.has(rec.type as CarType)) continue;
    if (typeof rec.x !== "number" || !Number.isFinite(rec.x)) continue;
    if (typeof rec.y !== "number" || !Number.isFinite(rec.y)) continue;
    const x = Math.max(22, Math.min(worldW - 22, rec.x));
    const y = Math.max(22, Math.min(worldH - 180, rec.y));
    const color = typeof rec.color === "string" && HEX_COLOR_RE.test(rec.color) ? rec.color : undefined;
    out.push({ type: rec.type as CarType, color, x, y, rawX: rec.x, rawY: rec.y });
  }
  return out;
}

export function normalizeSavedJob(
  jobId: unknown,
  onClock: boolean | undefined,
  jobProg: unknown,
  heldJob: unknown,
): { jobId: JobId; onClock: boolean; jobProg: number; heldJob: JobId | null } {
  const validJob: JobId = typeof jobId === "string" && VALID_JOB_IDS.has(jobId as JobId) ? (jobId as JobId) : "meet";
  const validHeld: JobId | null =
    typeof heldJob === "string" && VALID_JOB_IDS.has(heldJob as JobId) && heldJob !== "radio"
      ? (heldJob as JobId)
      : null;
  if (validJob === "radio") {
    return { jobId: validHeld ?? "done", onClock: false, jobProg: 0, heldJob: null };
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
