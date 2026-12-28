import { MAYHEM_DISTRICTS as DISTRICTS } from "#iso";
import type {
  Building,
  CarType,
  Envelope,
  JobDef,
  JobId,
  Ped,
  Prop,
  PropKind,
  Rect,
  Shop,
  Vehicle,
} from "./types";

export const WORLD = { w: 4800, h: 3600 };
export const ROAD = 96;
export const STEP = 400;
export const LOCKUP = { x: 490, y: 2760 };
export const GARAGE_DROP = { x: 2848, y: 2664, w: 262, h: 96 };
export const GARAGE_BAY = { x: 2860, y: 2480, w: 240, h: 170, door: 112 };
export const PIER_DROP = { x: 3696, y: 2888, w: 196, h: 124 };
export const MACK_POS = { x: 2920, y: 2680 };
export const PAY_SPRAY = { x: 1760, y: 2480, w: 200, h: 140 };
export const CHOP_SHOP = { x: 4020, y: 1080, w: 200, h: 150 };
export const MOTEL = { x: 180, y: 2520, w: 160, h: 120 };

export { DISTRICTS };
export { ISO_TILE, dispatchContract, dispatchFlavor, dispatchStep } from "#iso";

export const JOBS: Record<JobId, JobDef> = {
  meet: { text: "Find Mack behind the garage on the south side.", short: "Find Mack", pay: 0 },
  boost1: { text: "Jack any car and park it in the garage lot.", short: "Jack a car, dump it at the garage", pay: 180 },
  shop1: { text: "Hit SLICE CO. Grab the bag. Bank it in the garage lot.", short: "Hit SLICE CO., bank the bag", pay: 240 },
  boost2: { text: "Boost a SPORT car. Park it in the garage lot.", short: "Boost a SPORT, garage drop", pay: 320 },
  shop2: { text: "Hit the MART, then the POST. Bank both bags in the garage lot.", short: "Hit MART and POST, then garage", pay: 400 },
  evade: {
    text: "Get 2 wanted stars (ram a cruiser or trip an alarm), then go cold before returning to Mack.",
    short: "Get 2 stars, go cold, see Mack",
    pay: 280,
  },
  taxi: { text: "Jack a TAXI and park it on the PIER drop stall.", short: "Taxi to the PIER drop", pay: 260 },
  finale: { text: "One more shop run: ARCADE, then lose the tail and see Mack.", short: "Hit ARCADE, lose heat, Mack", pay: 500 },
  radio: { text: "Stay on the radio. Jobs keep coming.", short: "Radio gigs", pay: 0 },
  done: { text: "Mack's quiet. City's still open. Keep boosting.", short: "Off the clock", pay: 0 },
};

/** First three story jobs get guided toasts and cash pop-ups. */
export const GUIDED_STORY_JOBS: JobId[] = ["meet", "boost1", "shop1"];

export const JOB_ORDER: JobId[] = [
  "meet",
  "boost1",
  "shop1",
  "boost2",
  "shop2",
  "evade",
  "taxi",
  "finale",
];

export const CAR_COLORS = [
  "#8a2d2d",
  "#2c4a7a",
  "#2f5a3a",
  "#c4b48a",
  "#1f1f22",
  "#6a3a1e",
  "#3a3a48",
  "#b84a2a",
  "#4a6280",
  "#5a3a48",
];

export const DOCK_RAMP = { x: 1648, y: 2830, w: 92, h: 40 };

export interface StuntRamp {
  id: string;
  district: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const STUNT_RAMPS: readonly StuntRamp[] = [
  { id: "dock", district: "Harbor Docks", name: "Dock Ramp", ...DOCK_RAMP },
  { id: "bricktown", district: "Bricktown Pizzerias", name: "Oven Alley Ramp", x: 880, y: 828, w: 92, h: 40 },
  { id: "neon", district: "Neon Row", name: "Neon Strip Ramp", x: 2500, y: 1628, w: 92, h: 40 },
  { id: "foundry", district: "Foundry Yards", name: "Foundry Spur Ramp", x: 3680, y: 1228, w: 92, h: 40 },
];

export const STUNT_CHAIN_TIME_LIMIT = 75;
export const STUNT_CHAIN_BASE_PAY = 360;

/** Select 3 distinct district ramps starting near (startX, startY). */
export function buildStuntChainRoute(startX: number, startY: number): StuntRamp[] {
  let nearestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < STUNT_RAMPS.length; i++) {
    const r = STUNT_RAMPS[i];
    const d = Math.hypot(r.x + r.w / 2 - startX, r.y + r.h / 2 - startY);
    if (d < bestDist) {
      bestDist = d;
      nearestIdx = i;
    }
  }
  return [
    STUNT_RAMPS[nearestIdx],
    STUNT_RAMPS[(nearestIdx + 1) % STUNT_RAMPS.length],
    STUNT_RAMPS[(nearestIdx + 2) % STUNT_RAMPS.length],
  ];
}

/** Validate ramp launch speed/heading and compute escalating style combo bonus. */
export function scoreStuntChainStep(
  stepIndex: number,
  speed: number,
  cosHeading: number,
): { cleared: boolean; comboBonus: number } {
  if (speed <= 155 || cosHeading <= 0.45) {
    return { cleared: false, comboBonus: 0 };
  }
  const idx = Math.max(0, Math.floor(stepIndex));
  return { cleared: true, comboBonus: 60 + idx * 50 };
}

export interface TimeTrialCheckpoint {
  x: number;
  y: number;
  district: string;
}

export interface TimeTrialRoute {
  id: string;
  name: string;
  timeLimit: number;
  goldRemaining: number;
  silverPay: number;
  goldPay: number;
  checkpoints: readonly TimeTrialCheckpoint[];
}

export const TIME_TRIAL_ROUTES: readonly TimeTrialRoute[] = [
  {
    id: "harbor-brick-dash",
    name: "Harbor to Bricktown Dash",
    timeLimit: 60,
    goldRemaining: 22,
    silverPay: 300,
    goldPay: 450,
    checkpoints: [
      { x: 2448, y: 2448, district: "Harbor Docks" },
      { x: 1648, y: 2448, district: "Harbor Docks" },
      { x: 848, y: 2048, district: "Bricktown Pizzerias" },
      { x: 848, y: 1248, district: "Bricktown Pizzerias" },
    ],
  },
  {
    id: "neon-loop",
    name: "Neon Row Circuit",
    timeLimit: 58,
    goldRemaining: 20,
    silverPay: 320,
    goldPay: 480,
    checkpoints: [
      { x: 2048, y: 1648, district: "Neon Row" },
      { x: 2048, y: 848, district: "Neon Row" },
      { x: 2848, y: 848, district: "Neon Row" },
      { x: 2848, y: 1648, district: "Neon Row" },
    ],
  },
  {
    id: "foundry-express",
    name: "Foundry Express",
    timeLimit: 62,
    goldRemaining: 22,
    silverPay: 340,
    goldPay: 510,
    checkpoints: [
      { x: 2848, y: 2048, district: "Neon Row" },
      { x: 3648, y: 2048, district: "Foundry Yards" },
      { x: 3648, y: 1248, district: "Foundry Yards" },
      { x: 4048, y: 848, district: "Foundry Yards" },
    ],
  },
];

export function buildTimeTrialRoute(index: number): TimeTrialRoute {
  const safe = ((Math.floor(index) % TIME_TRIAL_ROUTES.length) + TIME_TRIAL_ROUTES.length) % TIME_TRIAL_ROUTES.length;
  return TIME_TRIAL_ROUTES[safe];
}

export function evaluateTimeTrialTier(
  remainingSec: number,
  goldRemaining: number,
): { tier: "GOLD" | "SILVER" | "EXPIRED"; payMultiplier: number } {
  if (remainingSec <= 0) return { tier: "EXPIRED", payMultiplier: 0 };
  if (remainingSec >= goldRemaining) return { tier: "GOLD", payMultiplier: 1.5 };
  return { tier: "SILVER", payMultiplier: 1.0 };
}

export const COURIER_MAX_ARMOR = 3;
export const COURIER_INTERCEPT_PAY = 420;
export const COURIER_SPAWNS: readonly { x: number; y: number; angle: number; dir: number }[] = [
  { x: 2048, y: 2048, angle: 0, dir: 1 },
  { x: 1248, y: 1648, angle: Math.PI / 2, dir: 1 },
  { x: 2848, y: 1248, angle: Math.PI, dir: -1 },
  { x: 3648, y: 2048, angle: -Math.PI / 2, dir: -1 },
];

export interface CourierNavState {
  axis: "x" | "y";
  turnCd: number;
  stuckT: number;
  stuckStage: number;
  anchorX: number;
  anchorY: number;
}

export function createCourierNavState(van: { x: number; y: number; angle: number }): CourierNavState {
  return {
    axis: Math.abs(Math.cos(van.angle)) >= Math.abs(Math.sin(van.angle)) ? "x" : "y",
    turnCd: 0.6,
    stuckT: 0,
    stuckStage: 0,
    anchorX: van.x,
    anchorY: van.y,
  };
}

/**
 * Step the Armored Courier Van along the road grid:
 * - Turns onto both horizontal and vertical roads at intersections
 * - Reverses before reaching world/water bounds [160, WORLD.w - 160] x [160, WORLD.h - 320]
 * - Recovers cleanly if blocked (reversing direction first before snapping, and never teleporting while pinned)
 */
export function stepCourierVan(
  van: Vehicle,
  nav: CourierNavState,
  dt: number,
  resolveSolidFn: (ent: { x: number; y: number; speed?: number; angle?: number }, rad: number) => unknown,
  rand: () => number = Math.random,
  pinned = false,
) {
  const minX = 160;
  const maxX = WORLD.w - 160;
  const minY = 160;
  const maxY = WORLD.h - 320;

  nav.turnCd = Math.max(0, nav.turnCd - dt);

  if (nav.axis === "x") {
    if (van.x <= minX + 20) van.dir = 1;
    else if (van.x >= maxX - 20) van.dir = -1;
  } else {
    if (van.y <= minY + 20) van.dir = 1;
    else if (van.y >= maxY - 20) van.dir = -1;
  }

  const atIntersection = onVertRoad(van.x) && onHorzRoad(van.y);
  if (atIntersection && nav.turnCd <= 0 && rand() < 0.48) {
    nav.axis = nav.axis === "x" ? "y" : "x";
    if (nav.axis === "x") {
      if (van.x <= minX + 180) van.dir = 1;
      else if (van.x >= maxX - 180) van.dir = -1;
      else van.dir = rand() < 0.5 ? 1 : -1;
    } else {
      if (van.y <= minY + 180) van.dir = 1;
      else if (van.y >= maxY - 180) van.dir = -1;
      else van.dir = rand() < 0.5 ? 1 : -1;
    }
    nav.turnCd = 1.6;
  }

  const targetAngle =
    nav.axis === "x" ? (van.dir >= 0 ? 0 : Math.PI) : van.dir >= 0 ? Math.PI / 2 : -Math.PI / 2;
  const diff = Math.atan2(Math.sin(targetAngle - van.angle), Math.cos(targetAngle - van.angle));
  van.angle += diff * Math.min(1, 6 * dt);

  if (nav.axis === "x") {
    van.y += (snapRoadY(van.y) - van.y) * Math.min(1, 2.5 * dt);
  } else {
    van.x += (snapRoadX(van.x) - van.x) * Math.min(1, 2.5 * dt);
  }

  const wantSpeed = 148;
  van.speed += (wantSpeed - van.speed) * Math.min(1, 2 * dt);
  van.x += Math.cos(van.angle) * van.speed * dt;
  van.y += Math.sin(van.angle) * van.speed * dt;

  const hit = resolveSolidFn(van, 16);

  if (van.x < minX) {
    van.x = minX;
    if (nav.axis === "x") van.dir = 1;
  } else if (van.x > maxX) {
    van.x = maxX;
    if (nav.axis === "x") van.dir = -1;
  }
  if (van.y < minY) {
    van.y = minY;
    if (nav.axis === "y") van.dir = 1;
  } else if (van.y > maxY) {
    van.y = maxY;
    if (nav.axis === "y") van.dir = -1;
  }

  if (pinned) {
    nav.stuckT = 0;
    nav.stuckStage = 0;
    nav.anchorX = van.x;
    nav.anchorY = van.y;
    return;
  }

  nav.stuckT += dt;
  if (nav.stuckT >= 0.75) {
    const moved = Math.hypot(van.x - nav.anchorX, van.y - nav.anchorY);
    nav.stuckT = 0;
    nav.anchorX = van.x;
    nav.anchorY = van.y;
    if (moved < 12 || (hit && moved < 24)) {
      if (nav.stuckStage === 0) {
        // First recovery attempt: reverse direction on current axis without teleporting.
        van.dir = van.dir >= 0 ? -1 : 1;
        van.angle =
          nav.axis === "x" ? (van.dir >= 0 ? 0 : Math.PI) : van.dir >= 0 ? Math.PI / 2 : -Math.PI / 2;
        nav.stuckStage = 1;
      } else {
        // Second consecutive stall: switch axis and snap onto nearest road center.
        van.dir = van.dir >= 0 ? -1 : 1;
        nav.axis = nav.axis === "x" ? "y" : "x";
        van.x = Math.max(minX, Math.min(maxX, snapRoadX(van.x)));
        van.y = Math.max(minY, Math.min(maxY, snapRoadY(van.y)));
        van.angle =
          nav.axis === "x" ? (van.dir >= 0 ? 0 : Math.PI) : van.dir >= 0 ? Math.PI / 2 : -Math.PI / 2;
        nav.stuckStage = 0;
      }
      nav.turnCd = 1.2;
    } else {
      nav.stuckStage = 0;
    }
  }
}

export function carFeel(type: CarType) {
  if (type === "sport") return { slide: 1.75, plant: 0.22, shove: 0.12, calm: false };
  if (type === "coupe") return { slide: 1.15, plant: 0.4, shove: 0.15, calm: false };
  if (type === "van") return { slide: 0.22, plant: 1.2, shove: 1, calm: false };
  if (type === "taxi") return { slide: 0.35, plant: 0.7, shove: 0.08, calm: true };
  return { slide: 0.6, plant: 0.6, shove: 0.2, calm: false };
}

export function carStats(type: CarType) {
  return {
    compact: { w: 28, h: 16, acc: 240, max: 248, turn: 2.6, name: "COMPACT", value: 40 },
    coupe: { w: 32, h: 16, acc: 310, max: 312, turn: 2.45, name: "COUPE", value: 90 },
    sedan: { w: 34, h: 17, acc: 210, max: 264, turn: 2.1, name: "SEDAN", value: 55 },
    van: { w: 40, h: 20, acc: 160, max: 216, turn: 1.7, name: "VAN", value: 70 },
    sport: { w: 32, h: 16, acc: 390, max: 368, turn: 2.85, name: "SPORT", value: 160 },
    taxi: { w: 34, h: 17, acc: 220, max: 258, turn: 2.25, name: "TAXI", value: 45 },
    cop: { w: 34, h: 17, acc: 260, max: 300, turn: 2.35, name: "CRUISER", value: 0 },
  }[type];
}

export const CATALOG: { type: CarType; price: number }[] = [
  { type: "compact", price: 420 },
  { type: "sedan", price: 640 },
  { type: "coupe", price: 980 },
  { type: "van", price: 760 },
  { type: "taxi", price: 540 },
  { type: "sport", price: 1680 },
];

const HOUSE_COLS = ["#2b3036", "#32302c", "#2c3330", "#353028", "#2a2f38", "#332c2c"];

function addBuilding(
  buildings: Building[],
  shops: Shop[],
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  label = "",
  shop = false,
) {
  const roof = shade(color, -18);
  const b: Building = { x, y, w, h, color, label, shop, roof };
  buildings.push(b);
  if (shop) shops.push({ b, robbed: false, cooldown: 0 });
}

function shade(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
  const b = Math.max(0, Math.min(255, (n & 255) + amt));
  return `rgb(${r},${g},${b})`;
}

export function hash(x: number, y: number) {
  return ((x * 73856093) ^ (y * 19349663)) >>> 0;
}

export function snapRoadX(x: number) {
  return Math.round((x - 48) / STEP) * STEP + 48;
}
export function snapRoadY(y: number) {
  return Math.round((y - 48) / STEP) * STEP + 48;
}
export function onVertRoad(x: number) {
  return Math.abs((x % STEP) - 48) < 42;
}
export function onHorzRoad(y: number) {
  return Math.abs((y % STEP) - 48) < 42;
}
export function onRoad(x: number, y: number) {
  const mx = ((x % STEP) + STEP) % STEP;
  const my = ((y % STEP) + STEP) % STEP;
  return mx < ROAD || my < ROAD || (y > WORLD.h - 250 && y < WORLD.h - 162) || inPierDrop(x, y) || inGarageDrop(x, y) || inGarageInterior(x, y);
}

export function districtAt(x: number, y: number) {
  for (const d of DISTRICTS) {
    if (x >= d.x && x < d.x + d.w && y >= d.y && y < d.y + d.h) return d.name;
  }
  return "RIDGE";
}

export function inGarageDrop(x: number, y: number) {
  return (
    x > GARAGE_DROP.x &&
    x < GARAGE_DROP.x + GARAGE_DROP.w &&
    y > GARAGE_DROP.y &&
    y < GARAGE_DROP.y + GARAGE_DROP.h
  );
}

export function inGarageInterior(x: number, y: number) {
  const b = GARAGE_BAY;
  return x > b.x + 14 && x < b.x + b.w - 14 && y > b.y + 18 && y < b.y + b.h + 6;
}

export function inGaragePark(x: number, y: number) {
  const b = GARAGE_BAY;
  const doorX = b.x + (b.w - b.door) / 2;
  const inMouth =
    x > doorX - 10 && x < doorX + b.door + 10 && y >= b.y + b.h - 20 && y <= GARAGE_DROP.y + 12;
  return inGarageDrop(x, y) || inGarageInterior(x, y) || inMouth;
}

export function garageDropPoint() {
  return { x: GARAGE_BAY.x + GARAGE_BAY.w / 2, y: GARAGE_BAY.y + GARAGE_BAY.h * 0.55 };
}

export function garageSolids(): Rect[] {
  const b = GARAGE_BAY;
  const wall = 16;
  const doorX = b.x + (b.w - b.door) / 2;
  return [
    { x: b.x, y: b.y, w: b.w, h: wall },
    { x: b.x, y: b.y, w: wall, h: b.h },
    { x: b.x + b.w - wall, y: b.y, w: wall, h: b.h },
    { x: b.x, y: b.y + b.h - wall, w: doorX - b.x, h: wall },
    { x: doorX + b.door, y: b.y + b.h - wall, w: b.x + b.w - doorX - b.door, h: wall },
  ];
}

export function inPierDrop(x: number, y: number) {
  return (
    x > PIER_DROP.x &&
    x < PIER_DROP.x + PIER_DROP.w &&
    y > PIER_DROP.y &&
    y < PIER_DROP.y + PIER_DROP.h
  );
}

export function pierDropPoint() {
  return { x: PIER_DROP.x + PIER_DROP.w / 2, y: PIER_DROP.y + PIER_DROP.h / 2 };
}

export function makeWorld() {
  const buildings: Building[] = [];
  const shops: Shop[] = [];

  addBuilding(buildings, shops, 2260, 1680, 280, 200, "#2a3340", "CITY HALL");
  addBuilding(buildings, shops, 720, 480, 300, 210, "#3a3228", "SCHOOL");
  addBuilding(buildings, shops, 3380, 520, 260, 190, "#2c3548", "LIBRARY");
  addBuilding(buildings, shops, 560, 1680, 210, 160, "#4a2c24", "SLICE CO.", true);
  addBuilding(buildings, shops, 3440, 1680, 200, 150, "#24383a", "MART", true);
  addBuilding(buildings, shops, 1480, 2480, 260, 170, "#2f3d2c", "MARKET", true);
  addBuilding(buildings, shops, 2860, 2480, 240, 170, "#3a2424", "GARAGE");
  addBuilding(buildings, shops, 3900, 2910, 96, 100, "#3a3424", "PIER");
  addBuilding(buildings, shops, 1180, 1180, 180, 140, "#2a2e28", "POST", true);
  addBuilding(buildings, shops, 2580, 1080, 210, 150, "#243040", "ARCADE", true);
  addBuilding(buildings, shops, 1760, 2040, 170, 130, "#33281f", "PARTS");
  addBuilding(buildings, shops, 400, 2680, 180, 140, "#2b2830", "LOCKUP");
  addBuilding(buildings, shops, PAY_SPRAY.x, PAY_SPRAY.y, PAY_SPRAY.w, PAY_SPRAY.h, "#3a3220", "PAY SPRAY");
  addBuilding(buildings, shops, CHOP_SHOP.x, CHOP_SHOP.y, CHOP_SHOP.w, CHOP_SHOP.h, "#3a2428", "CHOP");
  addBuilding(buildings, shops, 900, 2080, 190, 140, "#3a2a22", "DINER", true);
  addBuilding(buildings, shops, 2180, 680, 180, 140, "#24342c", "PHARM", true);
  addBuilding(buildings, shops, 2580, 2080, 200, 140, "#2a2834", "RADIO");
  addBuilding(buildings, shops, MOTEL.x, MOTEL.y, MOTEL.w, MOTEL.h, "#353028", "MOTEL");
  addBuilding(buildings, shops, 4180, 2480, 220, 160, "#2c2830", "WAREHOUSE");
  addBuilding(buildings, shops, 1480, 480, 200, 150, "#2a3038", "OFFICES");

  const houses: [number, number][] = [
    [180, 180],
    [480, 200],
    [180, 780],
    [1080, 180],
    [1620, 360],
    [2140, 180],
    [2580, 300],
    [2980, 180],
    [3780, 220],
    [3960, 780],
    [180, 2060],
    [500, 2320],
    [2060, 2920],
    [2460, 3000],
    [1780, 680],
    [1120, 2920],
    [820, 2780],
    [4000, 1680],
    [4200, 2400],
    [900, 900],
    [2000, 400],
    [3080, 3080],
    [3480, 3080],
    [1880, 3080],
    [580, 3080],
    [4180, 480],
    [1280, 2080],
    [3080, 1280],
    [1880, 1280],
    [480, 1280],
  ];
  houses.forEach(([x, y], i) =>
    addBuilding(buildings, shops, x, y, 140, 110, HOUSE_COLS[i % HOUSE_COLS.length], ""),
  );

  const parks = [
    { x: 1680, y: 1480, w: 280, h: 180 },
    { x: 880, y: 1480, w: 220, h: 160 },
    { x: 3080, y: 880, w: 240, h: 180 },
    { x: 200, y: 200, w: 260, h: 200 },
    { x: 1880, y: 180, w: 300, h: 160 },
    { x: 3480, y: 200, w: 220, h: 160 },
  ];

  const parked: Vehicle[] = [];
  const carSpawns: [number, number, CarType][] = [
    [2760, 2788, "compact"],
    [820, 760, "compact"],
    [1520, 1520, "sedan"],
    [1780, 2200, "compact"],
    [3180, 1820, "sport"],
    [620, 1820, "van"],
    [2920, 2660, "coupe"],
    [3480, 2848, "compact"],
    [1240, 380, "taxi"],
    [3480, 780, "sedan"],
    [420, 2620, "sport"],
    [2240, 780, "van"],
    [980, 1680, "coupe"],
    [2600, 1680, "taxi"],
    [1900, 1280, "sport"],
    [700, 2480, "sedan"],
    [3200, 2480, "compact"],
    [4000, 2000, "coupe"],
    [1400, 800, "van"],
    [2400, 2400, "sedan"],
    [3600, 1200, "sport"],
    [200, 1400, "compact"],
    [4200, 900, "taxi"],
    [3000, 600, "sedan"],
    [1680, 2800, "coupe"],
    [2600, 320, "compact"],
    [800, 3200, "van"],
    [1880, 1880, "sport"],
    [2280, 2280, "sedan"],
    [1080, 2280, "taxi"],
    [3480, 2280, "coupe"],
    [4280, 1480, "van"],
    [480, 480, "compact"],
    [2680, 2800, "sedan"],
  ];
  carSpawns.forEach(([x, y, t], i) => parked.push(makeCar(x, y, t, (i % 2) * (Math.PI / 2))));

  const peds: Ped[] = [];
  peds.push({
    x: MACK_POS.x,
    y: MACK_POS.y,
    homeX: MACK_POS.x,
    homeY: MACK_POS.y,
    kind: "mack",
    color: "#d97a32",
    wander: 0,
    r: 8,
    down: 0,
    panic: 0,
    crowd: false,
  });
  const civs: [number, number][] = [
    [900, 900],
    [1600, 600],
    [2000, 1600],
    [2400, 2000],
    [3200, 900],
    [3600, 1800],
    [800, 2000],
    [1200, 2600],
    [2000, 2600],
    [2800, 1400],
    [4000, 1400],
    [600, 600],
    [1800, 1000],
    [3000, 2000],
    [1000, 3000],
    [2200, 3000],
    [3800, 2600],
    [1400, 1800],
    [2600, 600],
    [4200, 2200],
    [400, 1800],
    [3400, 3000],
    [2400, 1200],
    [1600, 2200],
    [800, 1400],
    [3600, 600],
    [4400, 1800],
    [2000, 800],
    [2880, 2720],
    [3040, 2760],
    [2720, 2640],
    [620, 1780],
    [3480, 1760],
    [2280, 1760],
    [1220, 1280],
    [3960, 2920],
  ];
  const civCols = ["#c4b8a4", "#8a7a6a", "#4a5560", "#6a5344", "#7a8a74"];
  civs.forEach(([x, y]) =>
    peds.push({
      x,
      y,
      homeX: x,
      homeY: y,
      kind: "civ",
      color: civCols[(x + y) % civCols.length],
      wander: ((x * 13 + y) % 628) / 100,
      r: 8,
      down: 0,
      panic: 0,
      crowd: false,
    }),
  );

  const envelopes: Envelope[] = [
    { x: 240, y: 240, taken: false },
    { x: 4560, y: 240, taken: false },
    { x: 240, y: 3360, taken: false },
    { x: 4560, y: 3360, taken: false },
    { x: 2400, y: 1780, taken: false },
    { x: 870, y: 580, taken: false },
    { x: 3510, y: 620, taken: false },
    { x: 3805, y: 2920, taken: false },
    { x: 490, y: 2740, taken: false },
    { x: 2685, y: 1240, taken: false },
    { x: 4120, y: 1160, taken: false },
    { x: 1760, y: 1560, taken: false },
  ];

  const props = scatterProps(buildings, parks);
  for (const y of [2832, 2848, 2864]) {
    props.push({ x: 1764, y, kind: "barrier", r: 10, block: true, frame: 0 });
  }

  return { buildings, shops, parked, peds, parks, envelopes, props };
}

export function makeCar(x: number, y: number, type: CarType, angle = 0, extra?: Partial<Vehicle>): Vehicle {
  const s = carStats(type);
  return {
    x,
    y,
    angle,
    type,
    color: CAR_COLORS[Math.abs(Math.floor(x + y)) % CAR_COLORS.length],
    ...s,
    vx: 0,
    vy: 0,
    speed: 0,
    taken: false,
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
    ...extra,
  };
}

function scatterProps(
  buildings: Building[],
  parks: { x: number; y: number; w: number; h: number }[],
): Prop[] {
  const props: Prop[] = [];
  const kinds: PropKind[] = [
    "tree",
    "dumpster",
    "hydrant",
    "cone",
    "barrel",
    "crate",
    "news",
    "planter",
    "barrier",
  ];
  const radii: Record<PropKind, number> = {
    tree: 16,
    dumpster: 12,
    hydrant: 6,
    cone: 5,
    barrel: 8,
    crate: 9,
    news: 7,
    planter: 10,
    barrier: 10,
  };

  for (let bx = 0; bx < WORLD.w; bx += STEP) {
    for (let by = 0; by < WORLD.h; by += STEP) {
      const h = hash(bx, by);
      const count = 2 + (h % 3);
      for (let i = 0; i < count; i++) {
        const hh = hash(bx + i * 17, by + i * 31);
        const kind = kinds[hh % kinds.length];
        const x = bx + ROAD + 18 + (hh % Math.max(1, STEP - ROAD - 50));
        const y = by + ROAD + 18 + ((hh >> 8) % Math.max(1, STEP - ROAD - 50));
        if (y > WORLD.h - 180) continue;
        if (onRoad(x, y)) continue;
        if (inPierDrop(x, y) || inGaragePark(x, y)) continue;
        if (buildings.some((b) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h)) continue;
        props.push({
          x,
          y,
          kind,
          r: radii[kind],
          block: kind === "tree" || kind === "dumpster" || kind === "barrel" || kind === "planter",
          frame: kinds.indexOf(kind),
        });
      }
    }
  }
  for (const p of parks) {
    for (let i = 0; i < 6; i++) {
      const hx = hash(p.x + i, p.y);
      props.push({
        x: p.x + 24 + (hx % Math.max(1, p.w - 48)),
        y: p.y + 24 + ((hx >> 6) % Math.max(1, p.h - 48)),
        kind: "tree",
        r: 16,
        block: true,
        frame: 0,
      });
    }
  }
  return props;
}

export function doorOf(b: Building) {
  return { x: b.x + b.w / 2, y: b.y + b.h + 8 };
}
