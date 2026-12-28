import {
  ISO,
  ISO_TILE,
  computeLookahead,
  computeTargetZoom,
  dispatchFlavor,
  isoHeading,
  isoToWorld,
  pickIsoTarget,
  screenToIsoTile,
  stepCameraFollow,
  type IsoPickCandidate,
} from "#iso";
import { isCheatAllowedForJob, matchCheatSequence, MAX_SPORTS_USES, MAX_STASH_USES, type CheatId } from "./cheats";
import {
  canChargeDrift,
  computeCopMaxSpeed,
  computeNearMissBonus,
  computePaySprayOutcome,
  computeStreetEscapePayout,
  DRIFT_READY,
  getHeatTierSpec,
  shouldAwardEscape,
  stepDriftCharge,
} from "./driving";
import type {
  CarType,
  Difficulty,
  HudSnapshot,
  JobId,
  Marker,
  Particle,
  Ped,
  RadioKind,
  Screen,
  Skid,
  Vehicle,
} from "./types";
import {
  CATALOG,
  CAR_COLORS,
  CHOP_SHOP,
  COURIER_INTERCEPT_PAY,
  COURIER_MAX_ARMOR,
  COURIER_SPAWNS,
  DOCK_RAMP,
  GARAGE_DROP,
  GUIDED_STORY_JOBS,
  JOBS,
  JOB_ORDER,
  LOCKUP,
  MACK_POS,
  MOTEL,
  PAY_SPRAY,
  STUNT_CHAIN_BASE_PAY,
  STUNT_CHAIN_TIME_LIMIT,
  STUNT_RAMPS,
  WORLD,
  buildStuntChainRoute,
  buildTimeTrialRoute,
  carFeel,
  carStats,
  createCourierNavState,
  districtAt,
  DISTRICTS,
  dispatchContract,
  dispatchStep,
  doorOf,
  evaluateTimeTrialTier,
  garageDropPoint,
  garageSolids,
  inGarageDrop,
  inGaragePark,
  inPierDrop,
  makeCar,
  makeWorld,
  onHorzRoad,
  onRoad,
  onVertRoad,
  pierDropPoint,
  scoreStuntChainStep,
  snapRoadX,
  snapRoadY,
  stepCourierVan,
  type CourierNavState,
  type StuntRamp,
  type TimeTrialRoute,
} from "./world";
import {
  WorldMpClient,
  WorldMpPresenceGate,
  carColorToColorIdx,
  carTypeToVehicleKind,
  parseJoinRoomParam,
  sanitizeHandle,
  type WorldMpStatus,
} from "./worldMp";
import {
  cycleRadio,
  destroyAudio,
  installAudioUnlock,
  radioName,
  resumeAudio,
  setMuted,
  setMusicOn,
  setSiren,
  sfx,
  startEngineLoop,
  tickMusic,
  tickSiren,
  unlockAudio,
  updateEngine,
} from "./audio";
import {
  findNonOverlappingSpot,
  hasSave,
  HEX_COLOR_RE,
  loadSave,
  loadSettings,
  MAX_SAVED_OWNED_CARS,
  normalizeSavedJob,
  sanitizeOwnedCars,
  VALID_CAR_TYPES,
  writeSave,
  writeSettings,
  type SaveBlob,
} from "./save";
import { computeEscapeProgress } from "./streetStyle";
import {
  drawHudNav,
  drawMapOverlay,
  drawMinimap,
  drawPoliceChevrons,
  drawWorld,
  loadAssets,
  type DrawState,
} from "./draw";

const STEP = 1 / 60;
const WALK = 210;
/** A police car may add at most one wanted star per this many seconds (1000 ms). */
const WANTED_STAR_COOLDOWN_SEC = 1;
const MOVE_UP = ["ArrowUp", "KeyW", "Numpad8"] as const;
const MOVE_DOWN = ["ArrowDown", "KeyS", "Numpad2"] as const;
const MOVE_LEFT = ["ArrowLeft", "KeyA", "Numpad4"] as const;
const MOVE_RIGHT = ["ArrowRight", "KeyD", "Numpad6"] as const;
const NUMPAD_MOVE = new Set([
  "Numpad1",
  "Numpad2",
  "Numpad3",
  "Numpad4",
  "Numpad6",
  "Numpad7",
  "Numpad8",
  "Numpad9",
]);

function dist(ax: number, ay: number, bx: number, by: number) {
  return Math.hypot(ax - bx, ay - by);
}
/** Stick push below this is a resting thumb, not a direction. */
const POINT_STEER_DEADZONE = 0.3;
/** Heading error (radians) at which point-to-steer uses full lock; less error, less lock. */
const POINT_STEER_FULL_LOCK = 0.55;
/** Heading error (radians, ~126°) beyond which the target counts as behind the car. */
const POINT_STEER_BEHIND = 2.2;

/** An angle folded into [-π, π). */
function wrapAngle(a: number): number {
  return a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
}

function clamp(n: number, a: number, b: number) {
  return Math.max(a, Math.min(b, n));
}
function circleRect(cx: number, cy: number, r: number, rx: number, ry: number, rw: number, rh: number) {
  const nx = clamp(cx, rx, rx + rw);
  const ny = clamp(cy, ry, ry + rh);
  return Math.hypot(cx - nx, cy - ny) < r;
}

function guidedToast(id: JobId): string | null {
  if (id === "meet") return "GUIDED 1/3  ·  Follow the arrow to Mack";
  if (id === "boost1") return "GUIDED 2/3  ·  Jack any car, dump it at the garage";
  if (id === "shop1") return "GUIDED 3/3  ·  Hit SLICE CO., bank the bag";
  return null;
}

export function createGame(
  canvas: HTMLCanvasElement,
  onHud: (h: HudSnapshot) => void,
) {
  const ctxRaw = canvas.getContext("2d");
  if (!ctxRaw) throw new Error("No 2d context");
  const ctx = ctxRaw;

  const world = makeWorld();
  const { buildings, shops, parked, peds, parks, envelopes, props } = world;
  const cops: Vehicle[] = [];
  const traffic: Vehicle[] = [];
  const markers: Marker[] = [];
  const skids: Skid[] = [];
  const particles: Particle[] = [];

  const player = {
    x: 2780,
    y: 2720,
    r: 11,
    angle: 0,
    vehicle: null as Vehicle | null,
    cash: 0,
    wanted: 0,
    heatTimer: 0,
    unseen: 0,
    respect: 0,
  };
  const camera = { x: player.x, y: player.y, zoom: 1.55, shakeX: 0, shakeY: 0 };
  let userZoom = 1;
  let lookX = 0;
  let lookY = 0;
  let hoverTile: { x: number; y: number; size: number } | null = null;
  let tapPing: { x: number; y: number; size: number; ttl: number } | null = null;
  let walkTarget: { x: number; y: number } | null = null;
  let trauma = 0;
  let hour = 16;
  let difficulty: Difficulty = "beginner";
  let gameStarted = false;
  let busted = false;
  let beginnerWarned = false;
  let currentJob: JobId = "meet";
  let jobProg = 0;
  let jobNeed = 1;
  let onClock = true;
  let heldStory: JobId | null = null;
  let radioKind: RadioKind | null = null;
  let dispatchIndex = 0;
  let contract = dispatchContract(0);
  const controlled = new Set<string>();
  let braking = false;
  let radioPay = 0;
  let radioClock = 0;
  let radioOffer: RadioKind | null = null;
  let radioOfferIn = 16;
  let screen: Screen = "start";
  let toastMsg = "";
  let toastT = 0;
  let hint = "";
  let lastTime = performance.now();
  let acc = 0;
  let simTime = 0;
  let raf = 0;
  let running = true;
  let settings = loadSettings();
  setMuted(settings.muted);
  setMusicOn(settings.music);
  let injectKeys: Set<string> | null = null;
  let injectSteer: number | null = null;
  /** Beginner meet-Mack soft funnel: seconds idle without move input. */
  let mackNudgeIdle = 0;
  let radioLabel = "RIDGE FM";
  let sprayLock = 0;
  let hideClock = 0;
  let coolMeter = 0;
  let lastSavedAt = 0;
  let air = 0;
  let spin = 0;
  let driftCharge = 0;
  let boostLeft = 0;
  let boostKick = 0;
  let boostKickDirX = 0;
  let boostKickDirY = 0;
  let lastSkidPos: { x: number; y: number } | null = null;
  let driftCashCd = 0;
  const reducedMotionQuery =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  const isReducedMotion = () => reducedMotionQuery?.matches ?? false;
  const touchLayoutQuery =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 820px), (pointer: coarse)")
      : null;
  const isTouchLayout = () => touchLayoutQuery?.matches ?? screenSize().w <= 820;
  let nearMissCd = 0;
  let passes = new WeakMap<Vehicle, number>();
  let spotted = false;
  let peakWanted = 0;
  let turboMode = false;
  let sillyMode = false;
  let stashUses = 0;
  let sportsUses = 0;
  let sillyHornCd = 0;
  const MAX_PARTICLES = 240;
  const cheatBuf: string[] = [];
  let jackTimer = 0;
  let rampCd = 0;
  let fareRiding = false;
  let farePed: Ped | null = null;
  let alarm: { x: number; y: number; t: number } | null = null;
  let lastHud = 0;
  let bustFine = 0;
  let held = new Set<string>();
  let virtualHeld = new Set<string>();
  let prevHeld = new Set<string>();
  const stick = { active: false, dx: 0, dy: 0, id: -1 };
  let edgeAct = false;
  let edgeJack = false;
  let edgeMap = false;
  let edgePause = false;
  let edgeRadio = false;
  let edgeHorn = false;

  const worldMp = new WorldMpClient("ridgecity");
  const mpPresence = new WorldMpPresenceGate();
  const remoteHornCd = new Map<number, number>();
  let mpName = "Driver";
  let mpStatus: WorldMpStatus = "offline";
  let mpRoom = "";
  let mpHumans = 1;
  let hornBroadcastUntil = 0;
  let nextRoadblockId = 1;

  let stuntRoute: StuntRamp[] = [];
  let trialIndex = 0;
  let trialRoute: TimeTrialRoute | null = null;
  let courierVan: Vehicle | null = null;
  let courierNav: CourierNavState | null = null;
  let courierArmor = COURIER_MAX_ARMOR;
  let courierHitCd = 0;
  let courierPinTime = 0;
  let courierBriefcase: { x: number; y: number } | null = null;

  worldMp.onStatus = (status, room, humans) => {
    mpStatus = status;
    mpRoom = room;
    mpHumans = humans;
    if (status !== "online") mpPresence.reset();
    if (running) onHud(snapshot());
  };
  worldMp.onEmote = (ev) => {
    if (!running || !gameStarted || busted || screen !== "play") return;
    if (ev.slotId === worldMp.slotId) return;
    if (ev.kind === "horn" || ev.kind === "siren") {
      const last = remoteHornCd.get(ev.slotId) ?? -Infinity;
      if (simTime - last < 1.5) return;
      remoteHornCd.set(ev.slotId, simTime);
      if (dist(player.x, player.y, ev.x, ev.z) < 1600) {
        sfx("remote_horn");
        emit(ev.x, ev.z, "#47f5ef", 5);
      }
    }
  };

  function broadcastState() {
    const activePlay = gameStarted && !busted && screen === "play";
    if (!activePlay) {
      mpPresence.tick(worldMp, false);
      return;
    }
    const hornFlag = simTime < hornBroadcastUntil || (player.wanted > 0 && !!player.vehicle?.cop) ? 1 : 0;
    const boostFlag = boostLeft > 0 ? 2 : 0;
    mpPresence.tick(worldMp, true, {
      x: player.x,
      y: air > 0 ? 16 * Math.sin(2 * Math.PI * air) : 0,
      z: player.y,
      yaw: player.vehicle ? player.vehicle.angle : player.angle,
      speed: player.vehicle ? player.vehicle.speed : 0,
      mode: player.vehicle ? 1 : 0,
      vehicleKind: player.vehicle ? carTypeToVehicleKind(player.vehicle.type) : 0,
      colorIdx: player.vehicle ? carColorToColorIdx(player.vehicle.color) : undefined,
      flags: hornFlag | boostFlag,
    });
  }

  /** CSS-pixel screen size (HUD / minimap). */
  function screenSize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    return { w: canvas.width / dpr, h: canvas.height / dpr };
  }
  /** World window size. Uses smoothly damped isometric zoom. */
  function viewSize() {
    const s = screenSize();
    const zoom = camera.zoom || 1;
    return { w: s.w / zoom, h: s.h / zoom, zoom };
  }

  function snapCamera() {
    camera.x = player.x;
    camera.y = player.y;
    camera.zoom = computeTargetZoom(
      !!player.vehicle,
      player.vehicle?.speed ?? 0,
      player.vehicle?.max ?? 1,
      boostLeft,
      userZoom,
    );
    lookX = 0;
    lookY = 0;
    walkTarget = null;
    tapPing = null;
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    canvas.style.width = window.innerWidth + "px";
    canvas.style.height = window.innerHeight + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function toast(msg: string, ms = 2000) {
    toastMsg = msg;
    toastT = ms / 1000;
  }

  function addCash(n: number, text = "+$" + n, sound = "cash") {
    player.cash += n;
    if (n > 0) {
      particles.push({
        x: player.x,
        y: player.y - 18,
        vx: 0,
        vy: -28,
        life: 0.9,
        max: 0.9,
        color: "#c6f06a",
        size: 0,
        text,
      });
      sfx(sound);
    }
  }

  function bang(amount: number) {
    if (settings.shake) trauma = Math.min(1, trauma + amount);
  }

  function pushParticle(p: Particle) {
    if (particles.length >= MAX_PARTICLES) {
      const idx = particles.findIndex((item) => !item.text);
      particles.splice(idx >= 0 ? idx : 0, 1);
    }
    particles.push(p);
  }

  function emit(x: number, y: number, color: string, n = 8) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 40 + Math.random() * 80;
      pushParticle({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0.35 + Math.random() * 0.3,
        max: 0.6,
        color,
        size: 1.5 + Math.random() * 2,
      });
    }
  }

  function scarePeds(ox: number, oy: number, radius: number, dur = 2.6) {
    for (const p of peds) {
      if (p.kind === "mack" || p.down > 0) continue;
      const d = dist(p.x, p.y, ox, oy);
      if (d > radius) continue;
      p.panic = Math.max(p.panic, dur * (0.45 + 0.55 * (1 - d / radius)));
      p.wander = Math.atan2(p.y - oy, p.x - ox);
    }
  }

  function tripAlarm(x: number, y: number) {
    alarm = { x, y, t: 8.5 };
    scarePeds(x, y, 340, 3.8);
    const cols = ["#c4b8a4", "#8a7a6a", "#4a5560", "#6a5344", "#7a8a74"];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.random() * 0.3;
      const r = 90 + Math.random() * 70;
      peds.push({
        x: x + Math.cos(a) * r,
        y: y + Math.sin(a) * r,
        homeX: x + Math.cos(a) * 38,
        homeY: y + Math.sin(a) * 38,
        kind: "civ",
        color: cols[i % cols.length],
        wander: a + Math.PI,
        r: 8,
        down: 0,
        panic: 7.5,
        crowd: true,
      });
    }
  }

  function resolveSolid(ent: { x: number; y: number; speed?: number; angle?: number }, rad: number) {
    let hit: { nx: number; ny: number } | null = null;
    for (const b of buildings) {
      const parts = b.label === "GARAGE" ? garageSolids() : [b];
      for (const part of parts) {
        if (!circleRect(ent.x, ent.y, rad, part.x, part.y, part.w, part.h)) continue;
        const left = ent.x - part.x;
        const right = part.x + part.w - ent.x;
        const top = ent.y - part.y;
        const bot = part.y + part.h - ent.y;
        const m = Math.min(left, right, top, bot);
        if (m === left) {
          ent.x = part.x - rad - 0.5;
          hit = { nx: -1, ny: 0 };
        } else if (m === right) {
          ent.x = part.x + part.w + rad + 0.5;
          hit = { nx: 1, ny: 0 };
        } else if (m === top) {
          ent.y = part.y - rad - 0.5;
          hit = { nx: 0, ny: -1 };
        } else {
          ent.y = part.y + part.h + rad + 0.5;
          hit = { nx: 0, ny: 1 };
        }
      }
    }
    for (const p of props) {
      if (!p.block) continue;
      const d = dist(ent.x, ent.y, p.x, p.y);
      if (d < rad + p.r * 0.6) {
        const nx = (ent.x - p.x) / (d || 1);
        const ny = (ent.y - p.y) / (d || 1);
        ent.x = p.x + nx * (rad + p.r * 0.6);
        ent.y = p.y + ny * (rad + p.r * 0.6);
        hit = { nx, ny };
      }
    }
    if (hit && ent.speed) {
      const vx = Math.cos(ent.angle ?? 0) * ent.speed;
      const vy = Math.sin(ent.angle ?? 0) * ent.speed;
      const vn = vx * hit.nx + vy * hit.ny;
      if (vn < 0) {
        const tx = vx - vn * hit.nx;
        const ty = vy - vn * hit.ny;
        ent.speed = Math.hypot(tx, ty) * 0.88;
        if (ent.angle != null && ent.speed > 12) ent.angle = Math.atan2(ty, tx);
      }
    }
    ent.x = clamp(ent.x, 18, WORLD.w - 18);
    ent.y = clamp(ent.y, 18, WORLD.h - 18);
    return hit;
  }

  function carParkedInGarage(sportOnly: boolean) {
    const pool: Vehicle[] = [];
    if (player.vehicle) pool.push(player.vehicle);
    for (const v of parked) pool.push(v);
    for (const v of traffic) if (v.alive) pool.push(v);
    return pool.some((v) => {
      if (v.cop || v.type === "cop" || !v.hot) return false;
      if (sportOnly && v.type !== "sport") return false;
      if (Math.abs(v.speed) > 130) return false;
      return inGaragePark(v.x, v.y);
    });
  }

  function nearestFreeCar(range: number) {
    let best: Vehicle | null = null;
    let bestD = range;
    for (const v of parked) {
      if (v.taken || v.cop) continue;
      const d = dist(player.x, player.y, v.x, v.y);
      if (d < bestD) {
        best = v;
        bestD = d;
      }
    }
    return best;
  }

  function removeRoadblockProps(roadblockId?: number) {
    for (let i = props.length - 1; i >= 0; i--) {
      if (!props[i].roadblock) continue;
      if (roadblockId === undefined || props[i].roadblockId === roadblockId) {
        props.splice(i, 1);
      }
    }
  }

  function pruneDeadCops() {
    for (let i = cops.length - 1; i >= 0; i--) {
      if (!cops[i].alive) {
        if (cops[i].block && cops[i].roadblockId !== undefined) {
          removeRoadblockProps(cops[i].roadblockId);
        }
        cops.splice(i, 1);
      }
    }
  }

  function setWanted(n: number) {
    const prevWanted = player.wanted;
    player.wanted = clamp(n, 0, 5);
    if (player.wanted > 0) peakWanted = Math.max(peakWanted, player.wanted);
    else {
      window.clearTimeout(jackTimer);
      peakWanted = 0;
      spotted = false;
      coolMeter = 0;
      cops.length = 0;
      removeRoadblockProps();
    }
    player.heatTimer = player.wanted ? 8 + player.wanted * 4 : 0;
    player.unseen = 0;
    if (player.wanted > 0) {
      ensureCops();
      syncRoadblocks();
    }
    if (player.wanted > prevWanted && player.wanted >= 2 && gameStarted && !busted) {
      const tier = getHeatTierSpec(player.wanted, difficulty);
      sfx("heat");
      toast(`HEAT ${tier.tier} · ${tier.label}`);
    }
    setSiren(player.wanted > 0 && gameStarted && !busted);
  }

  function coolStar(fromGarage = false) {
    if (fromGarage) peakWanted = 0;
    const peak = peakWanted;
    const escaped = shouldAwardEscape(player.wanted, peakWanted, fromGarage);
    setWanted(player.wanted - 1);
    if (escaped) {
      const pay = computeStreetEscapePayout(peak);
      addCash(pay, "+$" + pay, "job");
      player.respect += peak >= 3 ? 2 : 1;
      toast(`ESCAPED · +$${pay}`);
    } else toast(player.wanted === 0 ? "HEAT LOST" : "COOLING  ·  " + player.wanted);
  }

  function bumpWanted(n: number) {
    if (n > player.wanted) setWanted(n);
    else if (n > 0) player.heatTimer = Math.max(player.heatTimer, 6);
  }

  function radioCopy(kind: RadioKind) {
    const map: Record<RadioKind, string> = {
      dispatch: !radioOffer && jobProg > 0
        ? contract.kind === "Escape" && player.wanted > 0
          ? "Lose the tail · " + contract.to.name
          : "Drop off in " + contract.to.name
        : "Pick up by car in " + contract.from.name + " → " + contract.to.name,
      boost: "Boost the marked car and dump it at the garage",
      shop: "Hit the marked shop and bank the bag",
      courier: "Grab the drop and run it to the marker",
      evade: "Get 2 stars, go cold, see Mack",
      sprint: "Reach the marker before the clock dies",
      jump: "Clear the dock ramp in a SPORT",
      haul: "Haul a VAN to the garage",
      fare: "Pick up the fare. Drop them at the pier",
      stunt_chain:
        !radioOffer && stuntRoute[jobProg]
          ? `Hit ${stuntRoute[jobProg].name} (${stuntRoute[jobProg].district})`
          : "Hit 3 district ramps in sequence",
      time_trial:
        !radioOffer && trialRoute
          ? `${trialRoute.name} · ${radioClock >= trialRoute.goldRemaining ? "GOLD" : "SILVER"} pace`
          : "Checkpoint dash across districts (Gold/Silver pay)",
      courier_intercept:
        !radioOffer && courierBriefcase
          ? "Grab the dropped briefcase!"
          : "Bump/box the armored van to drop the briefcase",
    };
    return map[kind];
  }

  function radioPrice(kind: RadioKind) {
    if (kind === "dispatch") return contract.pay;
    if (kind === "stunt_chain") return STUNT_CHAIN_BASE_PAY;
    if (kind === "time_trial") return trialRoute?.silverPay ?? 300;
    if (kind === "courier_intercept") return COURIER_INTERCEPT_PAY;
    if (kind === "jump") return 260;
    if (kind === "haul") return 320;
    if (kind === "fare") return 240;
    return 180 + Math.floor(Math.random() * 220);
  }

  function jobLine() {
    if (radioOffer) return "RADIO  ·  " + radioCopy(radioOffer) + "  ·  ACT take  ·  R skip";
    if (!onClock) return "City's open. See Mack for a job, or wait on the radio.";
    const extra = jobNeed > 1 ? `  (${jobProg}/${jobNeed})` : "";
    if (currentJob === "radio" && radioKind) {
      return radioCopy(radioKind) + (radioClock > 0 ? `  ${Math.ceil(radioClock)}s` : "") + extra;
    }
    const j = JOBS[currentJob];
    return (j ? j.short : JOBS.done.short) + extra;
  }

  function jobLabel() {
    if (radioOffer === "dispatch" || (onClock && currentJob === "radio" && radioKind === "dispatch")) {
      return "Mayhem City Dispatch · " + contract.kind;
    }
    if (radioOffer === "stunt_chain" || (onClock && currentJob === "radio" && radioKind === "stunt_chain")) {
      return "Mayhem City Dispatch · Stunt Chain";
    }
    if (radioOffer === "time_trial" || (onClock && currentJob === "radio" && radioKind === "time_trial")) {
      return "Mayhem City Dispatch · Time Trial";
    }
    if (radioOffer === "courier_intercept" || (onClock && currentJob === "radio" && radioKind === "courier_intercept")) {
      return "Mayhem City Dispatch · Intercept";
    }
    if (radioOffer) return "RADIO";
    if (!onClock) return "FREE";
    return "JOB";
  }

  function clearRadioExtras() {
    stuntRoute = [];
    trialRoute = null;
    courierVan = null;
    courierNav = null;
    courierArmor = COURIER_MAX_ARMOR;
    courierHitCd = 0;
    courierPinTime = 0;
    courierBriefcase = null;
  }

  function mackNextLine() {
    const queued = heldStory ?? (onClock && currentJob === "radio" ? null : currentJob);
    if (!queued || queued === "radio" || queued === "done") return "Story's done  ·  radio gigs";
    if (onClock && currentJob === queued) return "On it  ·  " + JOBS[queued].short;
    return "Waiting  ·  " + JOBS[queued].short;
  }

  function clockOff() {
    onClock = false;
    radioKind = null;
    radioClock = 0;
    radioOffer = null;
    radioOfferIn = 12 + Math.random() * 10;
    markers.length = 0;
    fareRiding = false;
    clearRadioExtras();
    if (heldStory) {
      currentJob = heldStory;
      heldStory = null;
    }
  }

  function armStory(id: JobId) {
    currentJob = id;
    jobProg = 0;
    jobNeed = id === "shop2" ? 2 : 1;
    radioKind = null;
    radioOffer = null;
    markers.length = 0;
    if (id === "meet" || id === "evade") markers.push({ x: MACK_POS.x, y: MACK_POS.y, kind: "mack" });
    if (id === "boost1" && player.vehicle) {
      player.vehicle.hot = true;
      jobProg = 1;
      markers.push({ ...garageDropPoint(), kind: "drop" });
    }
    if (id === "boost2") {
      const sport = parked.find((c) => c.type === "sport" && !c.taken);
      if (sport) markers.push({ x: sport.x, y: sport.y, kind: "car" });
    }
    if (id === "shop1") markers.push({ x: 560 + 105, y: 1680 + 170, kind: "shop" });
    if (id === "shop2") {
      markers.push({ x: 3440 + 100, y: 1680 + 160, kind: "shop" });
      markers.push({ x: 1180 + 90, y: 1180 + 150, kind: "shop" });
    }
    if (id === "taxi") {
      const taxi = parked.find((c) => c.type === "taxi" && !c.taken);
      if (taxi) markers.push({ x: taxi.x, y: taxi.y, kind: "car" });
    }
    if (id === "finale") markers.push({ x: 2580 + 105, y: 1080 + 160, kind: "shop" });
  }

  function clearFarePed() {
    if (farePed) {
      const i = peds.indexOf(farePed);
      if (i >= 0) peds.splice(i, 1);
      farePed = null;
    }
    fareRiding = false;
  }

  function placeFare(x: number, y: number) {
    clearFarePed();
    farePed = {
      x,
      y,
      homeX: x,
      homeY: y,
      kind: "civ",
      color: "#e8c547",
      wander: 0,
      r: 8,
      down: 0,
      panic: 0,
      crowd: false,
    };
    peds.push(farePed);
  }

  function spoilFare(hard: boolean) {
    if (!hard) return;
    if (!(onClock && currentJob === "radio" && radioKind === "fare" && jobProg >= 1)) return;
    clearFarePed();
    toast("FARE SPOOKED");
    sfx("hit");
    clockOff();
  }

  function rampMarker() {
    return { x: DOCK_RAMP.x + DOCK_RAMP.w / 2, y: DOCK_RAMP.y + DOCK_RAMP.h / 2, kind: "drop" as const };
  }

  function fillRadioMarkers(kind: RadioKind) {
    markers.length = 0;
    if (kind === "dispatch") {
      markers.push({ ...contract.from.hub, kind: "poi" });
    } else if (kind === "boost") {
      const pool = parked.filter((c) => !c.taken);
      const c = pool[Math.floor(Math.random() * pool.length)];
      if (c) markers.push({ x: c.x, y: c.y, kind: "car" });
    } else if (kind === "shop") {
      const open = shops.filter((s) => s.cooldown <= 0);
      const s = open[Math.floor(Math.random() * open.length)] ?? shops[0];
      const d = doorOf(s.b);
      markers.push({ x: d.x, y: d.y, kind: "shop" });
    } else if (kind === "courier") {
      markers.push({ x: player.x + 40, y: player.y, kind: "poi" });
      const dest = buildings[Math.floor(Math.random() * buildings.length)];
      markers.push({ x: dest.x + dest.w / 2, y: dest.y + dest.h + 12, kind: "drop" });
    } else if (kind === "evade") {
      markers.push({ x: MACK_POS.x, y: MACK_POS.y, kind: "mack" });
    } else if (kind === "jump") {
      const sport = parked.find((c) => c.type === "sport" && !c.taken);
      if (sport) markers.push({ x: sport.x, y: sport.y, kind: "car" });
      else markers.push(rampMarker());
    } else if (kind === "haul") {
      const van = parked.find((c) => c.type === "van" && !c.taken);
      if (van) markers.push({ x: van.x, y: van.y, kind: "car" });
      else markers.push({ ...garageDropPoint(), kind: "drop" });
    } else if (kind === "fare") {
      const spot = [
        { x: 1248, y: 448 },
        { x: 2048, y: 848 },
        { x: 848, y: 1648 },
        { x: 3248, y: 1248 },
      ][Math.floor(Math.random() * 4)];
      markers.push({ x: spot.x, y: spot.y, kind: "poi" });
      placeFare(spot.x, spot.y);
    } else if (kind === "stunt_chain") {
      const preview = buildStuntChainRoute(player.x, player.y);
      const r0 = preview[0];
      markers.push({ x: r0.x + r0.w / 2, y: r0.y + r0.h / 2, kind: "drop" });
    } else if (kind === "time_trial") {
      const preview = buildTimeTrialRoute(trialIndex);
      const cp0 = preview.checkpoints[0];
      markers.push({ x: cp0.x, y: cp0.y, kind: "drop" });
    } else if (kind === "courier_intercept") {
      const spawn = COURIER_SPAWNS[Math.floor(Math.random() * COURIER_SPAWNS.length)];
      markers.push({ x: spawn.x, y: spawn.y, kind: "car" });
    } else {
      const dest = [pierDropPoint(), { x: 870, y: 580 }, { x: 3510, y: 620 }, { x: 490, y: 2760 }, { x: 2400, y: 1780 }][
        Math.floor(Math.random() * 5)
      ];
      markers.push({ x: dest.x, y: dest.y, kind: "drop" });
    }
  }

  function beginRadioOffer(dispatch = false) {
    const kinds: RadioKind[] = [
      "boost",
      "shop",
      "courier",
      "evade",
      "sprint",
      "jump",
      "haul",
      "fare",
      "stunt_chain",
      "time_trial",
      "courier_intercept",
    ];
    radioOffer = dispatch || Math.random() < 0.35 ? "dispatch" : kinds[Math.floor(Math.random() * kinds.length)];
    if (radioOffer !== "fare") clearFarePed();
    radioPay = radioPrice(radioOffer);
    fillRadioMarkers(radioOffer);
    toast("RADIO  ·  ACT take  ·  R skip");
    sfx("job");
  }

  function acceptRadio() {
    if (!radioOffer) return;
    if (currentJob !== "radio" && JOB_ORDER.includes(currentJob)) heldStory = currentJob;
    clearRadioExtras();
    radioKind = radioOffer;
    radioOffer = null;
    currentJob = "radio";
    onClock = true;
    jobProg = 0;
    jobNeed = 1;
    radioClock = radioKind === "sprint" ? 55 : 0;
    if (radioKind === "stunt_chain") {
      stuntRoute = buildStuntChainRoute(player.x, player.y);
      jobNeed = stuntRoute.length;
      radioClock = STUNT_CHAIN_TIME_LIMIT;
      radioPay = STUNT_CHAIN_BASE_PAY;
      markers.length = 0;
      const r0 = stuntRoute[0];
      markers.push({ x: r0.x + r0.w / 2, y: r0.y + r0.h / 2, kind: "drop" });
    } else if (radioKind === "time_trial") {
      trialRoute = buildTimeTrialRoute(trialIndex++);
      jobNeed = trialRoute.checkpoints.length;
      radioClock = trialRoute.timeLimit;
      radioPay = trialRoute.silverPay;
      markers.length = 0;
      const cp0 = trialRoute.checkpoints[0];
      markers.push({ x: cp0.x, y: cp0.y, kind: "drop" });
    } else if (radioKind === "courier_intercept") {
      let bestSpawn = COURIER_SPAWNS[0];
      let bestScore = -1;
      for (const sp of COURIER_SPAWNS) {
        const d = dist(player.x, player.y, sp.x, sp.y);
        if (d > 260 && d < 1800 && d > bestScore) {
          bestScore = d;
          bestSpawn = sp;
        }
      }
      courierVan = makeCar(bestSpawn.x, bestSpawn.y, "van", bestSpawn.angle, {
        color: "#28333f",
        max: 175,
        acc: 195,
        turn: 2.2,
        traffic: true,
        courier: true,
        speed: 135,
        dir: bestSpawn.dir,
      });
      courierNav = createCourierNavState(courierVan);
      courierArmor = COURIER_MAX_ARMOR;
      courierHitCd = 0;
      courierPinTime = 0;
      courierBriefcase = null;
      radioClock = 85;
      radioPay = COURIER_INTERCEPT_PAY;
      markers.length = 0;
      markers.push({ x: courierVan.x, y: courierVan.y, kind: "car" });
    }
    if (radioKind === "jump" && player.vehicle?.type === "sport") {
      jobProg = 1;
      markers.length = 0;
      markers.push(rampMarker());
    }
    if (radioKind === "haul" && player.vehicle?.type === "van") {
      jobProg = 1;
      markers.length = 0;
      markers.push({ ...garageDropPoint(), kind: "drop" });
    }
    toast("JOB ON  ·  $" + radioPay);
    sfx("job");
  }

  function skipRadio() {
    if (!radioOffer) return;
    radioOffer = null;
    markers.length = 0;
    if (!fareRiding) clearFarePed();
    radioOfferIn = 10 + Math.random() * 12;
    toast("SKIPPED");
    sfx("click");
  }

  function leaveVehicle() {
    player.vehicle = null;
    driftCharge = boostLeft = boostKick = 0;
    lastSkidPos = null;
    passes = new WeakMap();
    window.clearTimeout(jackTimer);
  }

  function exitCar() {
    const v = player.vehicle;
    if (!v) return;
    v.taken = false;
    v.speed = 0;
    v.x = player.x + Math.cos(player.angle + Math.PI / 2) * 28;
    v.y = player.y + Math.sin(player.angle + Math.PI / 2) * 28;
    leaveVehicle();
    toast("BAILED");
    sfx("jack");
  }

  function enterCar(v: Vehicle) {
    walkTarget = null;
    v.taken = true;
    v.hot = true;
    v.speed = Math.max(v.speed, 90);
    player.vehicle = v;
    player.x = v.x;
    player.y = v.y;
    player.angle = v.angle;
    toast("YOU'RE IN  ·  HOLD W");
    sfx("jack");
    bang(0.18);
    window.clearTimeout(jackTimer);
    jackTimer = window.setTimeout(() => {
      if (player.vehicle === v) bumpWanted(Math.max(player.wanted, 1));
    }, 1400);
    if (onClock && currentJob === "boost1" && jobProg === 0) {
      jobProg = 1;
      markers.length = 0;
      markers.push({ ...garageDropPoint(), kind: "drop" });
    }
    if (onClock && currentJob === "boost2" && v.type === "sport" && jobProg === 0) {
      jobProg = 1;
      markers.length = 0;
      markers.push({ ...garageDropPoint(), kind: "drop" });
    }
    if (onClock && currentJob === "taxi" && v.type === "taxi") {
      jobProg = Math.max(jobProg, 1);
      markers.length = 0;
      const drop = pierDropPoint();
      markers.push({ x: drop.x, y: drop.y, kind: "drop" });
    }
    if (onClock && currentJob === "radio" && radioKind === "boost" && jobProg === 0) {
      jobProg = 1;
      markers.length = 0;
      markers.push({ ...garageDropPoint(), kind: "drop" });
    }
    if (onClock && currentJob === "radio" && radioKind === "jump" && v.type === "sport" && jobProg === 0) {
      jobProg = 1;
      markers.length = 0;
      markers.push(rampMarker());
    }
    if (onClock && currentJob === "radio" && radioKind === "haul" && v.type === "van" && jobProg === 0) {
      jobProg = 1;
      markers.length = 0;
      markers.push({ ...garageDropPoint(), kind: "drop" });
    }
  }

  function robShop(s: (typeof shops)[number]) {
    if (player.vehicle) return;
    if (s.robbed && s.cooldown > 0) {
      toast("ALREADY HIT");
      return;
    }
    s.robbed = true;
    s.cooldown = 40;
    const bag = 80 + Math.floor(Math.random() * 70);
    addCash(bag);
    bumpWanted(Math.max(player.wanted, 2));
    toast("ALARM  ·  +$" + bag);
    sfx("alarm");
    bang(0.35);
    emit(player.x, player.y, "#e23d3d", 12);
    const door = doorOf(s.b);
    tripAlarm(door.x, door.y);
    if (onClock && currentJob === "shop1" && s.b.label === "SLICE CO." && jobProg === 0) {
      jobProg = 1;
      markers.length = 0;
      markers.push({ ...garageDropPoint(), kind: "drop" });
    }
    if (onClock && currentJob === "shop2" && (s.b.label === "MART" || s.b.label === "POST")) {
      jobProg++;
      if (jobProg >= 2) {
        markers.length = 0;
        markers.push({ ...garageDropPoint(), kind: "drop" });
      }
    }
    if (onClock && currentJob === "finale" && s.b.label === "ARCADE" && jobProg === 0) {
      jobProg = 1;
      markers.length = 0;
      markers.push({ x: MACK_POS.x, y: MACK_POS.y, kind: "mack" });
    }
    if (onClock && currentJob === "radio" && radioKind === "shop" && jobProg === 0) {
      jobProg = 1;
      markers.length = 0;
      markers.push({ ...garageDropPoint(), kind: "drop" });
    }
  }

  function advanceJob(customToast?: string) {
    const j = JOBS[currentJob];
    if (currentJob === "radio") {
      if (radioKind === "dispatch") {
        controlled.add(contract.to.name);
        contract = dispatchContract(++dispatchIndex);
      }
      addCash(radioPay);
      toast(customToast ?? "JOB DONE  ·  +$" + radioPay);
      player.respect += 1;
      persist();
      const chain = radioKind === "dispatch";
      clockOff();
      if (chain) radioOfferIn = 4;
      return;
    }
    if (j.pay) {
      addCash(j.pay);
      const guided = GUIDED_STORY_JOBS.includes(currentJob);
      toast((guided ? "GUIDED PAY  ·  +$" : "JOB DONE  ·  +$") + j.pay, guided ? 2800 : 2000);
      sfx("job");
      player.respect += 1;
    } else toast(currentJob === "meet" ? "GUIDED 1/3 DONE  ·  SEE MACK FOR JOB 2" : "MACK  ·  CITY'S YOURS", 2800);
    const idx = JOB_ORDER.indexOf(currentJob);
    const next = JOB_ORDER[idx + 1];
    clockOff();
    if (!next) {
      currentJob = "radio";
      toast("RADIO'S OPEN  ·  TAKE GIGS OR DON'T");
      persist();
      return;
    }
    currentJob = next;
    jobProg = 0;
    jobNeed = next === "shop2" ? 2 : 1;
    toast("OFF THE CLOCK  ·  SEE MACK FOR WORK");
    persist();
  }

  function startQueuedStory() {
    if (onClock) return;
    if (!JOB_ORDER.includes(currentJob)) {
      toast("RADIO'S OPEN");
      return;
    }
    onClock = true;
    radioOffer = null;
    armStory(currentJob);
    const gToast = guidedToast(currentJob);
    toast(gToast ?? JOBS[currentJob].short.toUpperCase(), gToast ? 3200 : 2000);
    sfx("job");
  }

  function talkMack() {
    if (!onClock) {
      startQueuedStory();
      return;
    }
    if (currentJob === "meet") {
      advanceJob();
      return;
    }
    if (currentJob === "evade" && jobProg >= 1 && player.wanted === 0) {
      advanceJob();
      return;
    }
    if (currentJob === "finale" && jobProg >= 1 && player.wanted === 0) {
      advanceJob();
      return;
    }
    if (currentJob === "radio" && radioKind === "evade" && jobProg >= 1 && player.wanted === 0) {
      advanceJob();
      return;
    }
    if (["boost1", "boost2", "shop1", "shop2"].includes(currentJob)) {
      const sport = currentJob === "boost2";
      const carThere = currentJob.startsWith("boost") && carParkedInGarage(sport);
      if (carThere) {
        advanceJob();
        return;
      }
      const nearDrop = inGaragePark(player.x, player.y);
      if (nearDrop && jobProg >= (currentJob === "shop2" ? 2 : 1) && !currentJob.startsWith("boost")) {
        advanceJob();
        return;
      }
      if (currentJob.startsWith("boost") && nearDrop && !player.vehicle) toast("LEAVE THE CAR IN THE BAY");
    }
    toast("MACK  ·  " + jobLine(), 2400);
  }

  function layLow(msg: string) {
    if (player.wanted <= 0 && cops.every((c) => !c.alive)) return;
    setWanted(0);
    for (const c of cops) c.alive = false;
    cops.length = 0;
    player.unseen = 0;
    player.heatTimer = 0;
    hideClock = 0;
    toast(msg);
    sfx("spray");
    persist();
  }

  function usePaySpray() {
    if (!player.vehicle) {
      toast("DRIVE IN");
      return;
    }
    const oldWanted = player.wanted;
    const outcome = computePaySprayOutcome(oldWanted, player.cash);
    if (!outcome.ok) {
      toast("NEED $150");
      return;
    }
    addCash(-outcome.cost);
    if (outcome.reward > 0) {
      addCash(outcome.reward, `+$${outcome.reward}`, "cash");
      player.respect += outcome.respectGain;
    }
    setWanted(0);
    cops.length = 0;
    removeRoadblockProps();
    driftCharge = 0;
    boostLeft = 0;
    passes = new WeakMap();
    player.vehicle.speed = 0;
    player.vehicle.slip = 0;
    player.vehicle.color = CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)];
    sprayLock = 2.4;
    toast(outcome.reward > 0 ? `HEAT ${oldWanted} SHAKEN · +$${outcome.net} NET` : "RESPRAY  ·  HEAT LOST");
    sfx("spray");
    persist();
  }

  function useChop() {
    const v = player.vehicle;
    if (!v) {
      toast("BRING A CAR");
      return;
    }
    const pay = Math.floor(v.value * 2.4);
    addCash(pay);
    v.taken = false;
    v.owned = false;
    v.alive = false;
    v.x = -400;
    v.y = -400;
    const idx = parked.indexOf(v);
    if (idx >= 0) parked.splice(idx, 1);
    leaveVehicle();
    toast("FENCED  ·  +$" + pay);
    sfx("cash");
    persist();
  }

  function useMotel() {
    persist();
    if (player.wanted > 0) setWanted(Math.max(0, player.wanted - 1));
    toast("SAVED  ·  LAYING LOW");
    sfx("job");
  }

  function tryAct() {
    if (!gameStarted || busted || screen !== "play") return;
    if (radioOffer) {
      acceptRadio();
      return;
    }
    const mack = peds.find((p) => p.kind === "mack");
    if (mack && dist(player.x, player.y, mack.x, mack.y) < 48) {
      talkMack();
      return;
    }
    // Find Mack: Mack stands inside the garage lot, but only part of the lot is
    // within his talk radius. While the first job is "meet", ACT anywhere in the
    // lot talks to him instead of opening the garage (which left the job stuck).
    if (onClock && currentJob === "meet" && inGaragePark(player.x, player.y)) {
      talkMack();
      return;
    }
    for (const s of shops) {
      const b = s.b;
      const door = doorOf(b);
      if (dist(player.x, player.y, door.x, door.y) < 42 || circleRect(player.x, player.y, 16, b.x - 8, b.y - 8, b.w + 16, b.h + 24)) {
        robShop(s);
        return;
      }
    }
    if (!player.vehicle) {
      const v = nearestFreeCar(110);
      if (v) {
        enterCar(v);
        return;
      }
    }
    if (circleRect(player.x, player.y, 20, PAY_SPRAY.x - 8, PAY_SPRAY.y, PAY_SPRAY.w + 16, PAY_SPRAY.h + 28)) {
      usePaySpray();
      return;
    }
    if (circleRect(player.x, player.y, 20, CHOP_SHOP.x - 8, CHOP_SHOP.y, CHOP_SHOP.w + 16, CHOP_SHOP.h + 28)) {
      useChop();
      return;
    }
    if (circleRect(player.x, player.y, 20, MOTEL.x - 8, MOTEL.y, MOTEL.w + 16, MOTEL.h + 28)) {
      useMotel();
      return;
    }
    if (inGaragePark(player.x, player.y)) {
      if (player.wanted > 0) layLow("HIDDEN  ·  HEAT LOST");
      screen = "garage";
      return;
    }
  }

  function tryJack() {
    if (!gameStarted || busted || screen !== "play") return;
    if (player.vehicle) {
      exitCar();
      return;
    }
    const v = nearestFreeCar(80);
    if (v) enterCar(v);
    else toast("WALK ONTO THE CAR  ·  TAP E");
  }

  function persist() {
    if (!gameStarted) return;
    const savedJob = normalizeSavedJob(currentJob, onClock, jobProg, heldStory, player.respect);
    const ride = player.vehicle
      ? {
          type: player.vehicle.type,
          color: player.vehicle.color,
          angle: player.vehicle.angle,
          owned: player.vehicle.owned,
        }
      : null;
    lastSavedAt = Date.now();
    const blob: SaveBlob = {
      version: 2,
      cash: player.cash,
      jobId: savedJob.jobId,
      jobProg: savedJob.jobProg,
      wanted: player.wanted,
      x: player.x,
      y: player.y,
      respect: player.respect,
      envelopes: envelopes.map((e) => e.taken),
      owned: parked
        .filter((p) => p.owned && p !== player.vehicle)
        .map((p) => ({ type: p.type, color: p.color, x: p.x, y: p.y })),
      difficulty,
      hour,
      onClock: savedJob.onClock,
      savedAt: lastSavedAt,
      heldJob: savedJob.heldJob,
      ride,
      peakWanted,
      stashUses,
      sportsUses,
      controlled: [...controlled],
      dispatchIndex,
    };
    writeSave(blob);
  }

  function restoreMarkers() {
    markers.length = 0;
    if (!onClock) return;
    if ((currentJob === "boost1" || currentJob === "boost2") && jobProg >= 1) {
      markers.push({ ...garageDropPoint(), kind: "drop" });
    } else if (currentJob === "boost2") {
      const sport = parked.find((c) => c.type === "sport" && !c.taken);
      if (sport) markers.push({ x: sport.x, y: sport.y, kind: "car" });
    } else if ((currentJob === "shop1" || currentJob === "shop2") && jobProg >= (currentJob === "shop2" ? 2 : 1)) {
      markers.push({ ...garageDropPoint(), kind: "drop" });
    } else if (currentJob === "shop1") {
      markers.push({ x: 665, y: 1850, kind: "shop" });
    } else if (currentJob === "taxi" && jobProg >= 1) {
      const drop = pierDropPoint();
      markers.push({ x: drop.x, y: drop.y, kind: "drop" });
    } else if (currentJob === "taxi") {
      const taxi = parked.find((c) => c.type === "taxi" && !c.taken);
      if (taxi) markers.push({ x: taxi.x, y: taxi.y, kind: "car" });
    } else {
      markers.push({ x: MACK_POS.x, y: MACK_POS.y, kind: "mack" });
    }
  }

  function placeOwnedSpot(prefX: number, prefY: number) {
    const probe = { x: clamp(prefX, 22, WORLD.w - 22), y: clamp(prefY, 22, WORLD.h - 180) };
    resolveSolid(probe, 21);
    const occupied = [...parked, ...traffic.filter((t) => t.alive), ...cops.filter((c) => c.alive)];
    return findNonOverlappingSpot(
      probe.x,
      probe.y,
      { minX: 22, maxX: WORLD.w - 22, minY: 22, maxY: WORLD.h - 180 },
      GARAGE_DROP,
      occupied,
      (x, y) => resolveSolid({ x, y }, 21) !== null,
    );
  }

  function applySave(s: SaveBlob) {
    player.cash = s.cash;
    player.x = clamp(s.x, 18, WORLD.w - 18);
    player.y = clamp(s.y, 18, WORLD.h - 18);
    player.respect = s.respect;
    const normJob = normalizeSavedJob(s.jobId, s.onClock, s.jobProg, s.heldJob, s.respect);
    currentJob = normJob.jobId;
    jobProg = normJob.jobProg;
    jobNeed = currentJob === "shop2" ? 2 : 1;
    difficulty = s.difficulty;
    hour = s.hour;
    onClock = normJob.onClock;
    heldStory = normJob.heldJob;
    radioKind = null;
    radioClock = 0;
    radioOffer = null;
    fareRiding = false;
    lastSavedAt = s.savedAt ?? 0;
    s.envelopes.forEach((t, i) => {
      if (envelopes[i]) envelopes[i].taken = t;
    });
    for (let i = parked.length - 1; i >= 0; i--) {
      if (parked[i].owned) parked.splice(i, 1);
    }
    if (s.ride && VALID_CAR_TYPES.has(s.ride.type)) {
      const rideAngle = Number.isFinite(s.ride.angle) ? s.ride.angle : 0;
      const rideColor = typeof s.ride.color === "string" && HEX_COLOR_RE.test(s.ride.color) ? s.ride.color : undefined;
      const v = makeCar(player.x, player.y, s.ride.type, rideAngle, {
        ...(rideColor ? { color: rideColor } : {}),
        hot: true,
        taken: true,
        owned: Boolean(s.ride.owned),
      });
      parked.push(v);
      player.vehicle = v;
      player.angle = v.angle;
    }
    let matchedRide = false;
    for (const savedCar of sanitizeOwnedCars(s.owned, WORLD.w, WORLD.h)) {
      if (
        !matchedRide &&
        player.vehicle &&
        savedCar.type === player.vehicle.type &&
        (!savedCar.color || savedCar.color.toLowerCase() === player.vehicle.color.toLowerCase()) &&
        (dist(savedCar.rawX, savedCar.rawY, player.x, player.y) < 0.5 || dist(savedCar.x, savedCar.y, player.x, player.y) < 0.5)
      ) {
        if (!player.vehicle.owned) player.vehicle.owned = true;
        matchedRide = true;
        continue;
      }
      const spot = placeOwnedSpot(savedCar.x, savedCar.y);
      const restored = makeCar(spot.x, spot.y, savedCar.type, 0, {
        ...(savedCar.color ? { color: savedCar.color } : {}),
        owned: true,
      });
      parked.push(restored);
    }
    setWanted(s.wanted);
    peakWanted = s.wanted > 0 ? Math.max(s.wanted, s.peakWanted ?? 0) : 0;
    stashUses = Math.max(0, Math.floor(s.stashUses ?? 0));
    sportsUses = Math.max(0, Math.floor(s.sportsUses ?? 0));
    restoreMarkers();
  }

  function currentNav() {
    if (!onClock) return null;
    if (currentJob === "boost1" && jobProg === 0) {
      let best: Vehicle | null = null;
      let bd = Infinity;
      for (const v of parked) {
        if (v.taken) continue;
        const d = dist(player.x, player.y, v.x, v.y);
        if (d < bd) {
          bd = d;
          best = v;
        }
      }
      if (best) return { x: best.x, y: best.y };
    }
    if (currentJob === "boost2" && jobProg === 0) {
      const sport = parked.find((c) => c.type === "sport" && !c.taken);
      if (sport) return { x: sport.x, y: sport.y };
    }
    if (currentJob === "taxi" && (jobProg === 0 || !player.vehicle || player.vehicle.type !== "taxi")) {
      const taxi = parked.find((c) => c.type === "taxi" && !c.taken);
      if (taxi) return { x: taxi.x, y: taxi.y };
    }
    if (currentJob === "radio" && radioKind === "boost" && jobProg === 0 && markers[0]) return markers[0];
    if (currentJob === "radio" && radioKind === "courier" && markers.length >= 2) {
      return jobProg >= 1 ? markers[1] : markers[0];
    }
    if (markers.length === 0) return null;
    let best = markers[0];
    let bd = dist(player.x, player.y, best.x, best.y);
    for (let i = 1; i < markers.length; i++) {
      const d = dist(player.x, player.y, markers[i].x, markers[i].y);
      if (d < bd) {
        best = markers[i];
        bd = d;
      }
    }
    return best;
  }

  function copSteerTarget(c: Vehicle) {
    if (inGaragePark(player.x, player.y)) {
      return { x: GARAGE_DROP.x + GARAGE_DROP.w / 2, y: GARAGE_DROP.y + GARAGE_DROP.h + 48 };
    }
    const close = dist(c.x, c.y, player.x, player.y) < (difficulty === "beginner" ? 90 : 140);
    if (close) return { x: player.x, y: player.y };
    const gx = snapRoadX(player.x);
    const gy = snapRoadY(player.y);
    const v = onVertRoad(c.x);
    const h = onHorzRoad(c.y);
    if (!v && !h) {
      const dx = Math.abs((c.x % 400) - 48);
      const dy = Math.abs((c.y % 400) - 48);
      return dx <= dy ? { x: snapRoadX(c.x), y: c.y } : { x: c.x, y: snapRoadY(c.y) };
    }
    if (v && Math.abs(c.y - gy) > 28) return { x: snapRoadX(c.x), y: gy };
    if (h && Math.abs(c.x - gx) > 28) return { x: gx, y: snapRoadY(c.y) };
    return { x: gx, y: gy };
  }

  function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    if (
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable
    ) {
      return true;
    }
    return Boolean(target.closest?.("[contenteditable='true']"));
  }

  function ensureCops() {
    pruneDeadCops();
    const spec = getHeatTierSpec(player.wanted, difficulty);
    const active = cops.filter((c) => c.alive && !c.block);
    if (active.length > spec.copsNeeded) {
      const sorted = active
        .slice()
        .sort((a, b) => dist(b.x, b.y, player.x, player.y) - dist(a.x, a.y, player.x, player.y));
      for (let i = 0; i < active.length - spec.copsNeeded; i++) {
        sorted[i].alive = false;
      }
      pruneDeadCops();
    }
    const remaining = cops.filter((c) => c.alive && !c.block);
    const easy = difficulty === "beginner";
    const baseAcc = easy ? 160 : 240;
    const baseTurn = easy ? 1.9 : 2.35;
    remaining.forEach((c, i) => {
      const isInt = i < spec.interceptors;
      c.interceptor = isInt;
      c.color = isInt ? "#1e2736" : "#d8dde2";
      c.max = computeCopMaxSpeed(player.wanted, difficulty, isInt);
      c.acc = baseAcc + spec.accBonus + (isInt ? 20 : 0);
      c.turn = baseTurn + spec.turnBonus;
    });
    while (cops.filter((c) => c.alive && !c.block).length < spec.copsNeeded) spawnCop();
  }

  function syncRoadblocks() {
    pruneDeadCops();
    const spec = getHeatTierSpec(player.wanted, difficulty);
    if (spec.roadblocks <= 0) {
      for (const c of cops) if (c.block) c.alive = false;
      pruneDeadCops();
      removeRoadblockProps();
      return;
    }
    const want = spec.roadblocks;
    const have = cops.filter((c) => c.block && c.alive);
    if (have.length > want) {
      const excess = have
        .slice()
        .sort((a, b) => dist(b.x, b.y, player.x, player.y) - dist(a.x, a.y, player.x, player.y));
      for (let i = 0; i < have.length - want; i++) {
        excess[i].alive = false;
      }
      pruneDeadCops();
      return;
    }
    if (have.length >= want) return;
    const gx = snapRoadX(player.x);
    const gy = snapRoadY(player.y);
    const spots = [
      { x: gx + 400, y: gy, angle: Math.PI / 2 },
      { x: gx - 400, y: gy, angle: Math.PI / 2 },
      { x: gx, y: gy + 400, angle: 0 },
      { x: gx, y: gy - 400, angle: 0 },
    ];
    for (const s of spots) {
      if (cops.filter((c) => c.block && c.alive).length >= want) break;
      const sx = clamp(s.x, 80, WORLD.w - 80);
      const sy = clamp(s.y, 80, WORLD.h - 80);
      if (dist(sx, sy, player.x, player.y) < 140) continue;
      if (cops.some((c) => c.block && c.alive && dist(c.x, c.y, sx, sy) < 80)) continue;
      const rbId = nextRoadblockId++;
      const v = makeCar(sx, sy, "cop", s.angle, {
        cop: true,
        block: true,
        roadblockId: rbId,
        color: "#cfd5dc",
        max: 0,
        acc: 0,
        turn: 0,
        alive: true,
        speed: 0,
      });
      cops.push(v);
      const perpX = Math.abs(Math.cos(s.angle)) < 0.5 ? 28 : 0;
      const perpY = perpX === 0 ? 28 : 0;
      props.push(
        { x: sx - perpX, y: sy - perpY, kind: "barrier", r: 10, block: true, frame: 8, roadblock: true, roadblockId: rbId },
        { x: sx + perpX, y: sy + perpY, kind: "barrier", r: 10, block: true, frame: 8, roadblock: true, roadblockId: rbId },
        { x: sx - perpX * 1.5, y: sy - perpY * 1.5, kind: "cone", r: 5, block: false, frame: 3, roadblock: true, roadblockId: rbId },
        { x: sx + perpX * 1.5, y: sy + perpY * 1.5, kind: "cone", r: 5, block: false, frame: 3, roadblock: true, roadblockId: rbId },
      );
    }
  }

  function spawnCop() {
    const spec = getHeatTierSpec(player.wanted, difficulty);
    const liveInterceptors = cops.filter((c) => c.alive && !c.block && c.interceptor).length;
    const isInterceptor = liveInterceptors < spec.interceptors;
    const heading = player.vehicle?.angle ?? player.angle;
    let ang = heading + Math.PI + (Math.random() - 0.5) * 0.7;
    if (spec.flankChance > 0 && Math.random() < spec.flankChance) {
      ang = heading + (Math.random() < 0.5 ? 1 : -1) * (Math.PI / 2 + (Math.random() - 0.5) * 0.25);
    }
    const back = 340 + Math.random() * 160;
    let x = player.x + Math.cos(ang) * back;
    let y = player.y + Math.sin(ang) * back;
    const vs = viewSize();
    if (Math.abs(x - camera.x) < vs.w / 4 + vs.h / 2 + 20 && Math.abs(y - camera.y) < vs.w / 4 + vs.h / 2 + 20) {
      x = player.x + Math.cos(ang) * (back + 240);
      y = player.y + Math.sin(ang) * (back + 240);
    }
    x = snapRoadX(clamp(x, 40, WORLD.w - 40));
    y = snapRoadY(clamp(y, 40, WORLD.h - 40));
    const easy = difficulty === "beginner";
    const v = makeCar(x, y, "cop", Math.atan2(player.y - y, player.x - x), {
      cop: true,
      interceptor: isInterceptor,
      color: isInterceptor ? "#1e2736" : "#d8dde2",
      max: computeCopMaxSpeed(player.wanted, difficulty, isInterceptor),
      acc: (easy ? 160 : 240) + spec.accBonus + (isInterceptor ? 20 : 0),
      turn: (easy ? 1.9 : 2.35) + spec.turnBonus,
      alive: true,
      speed: isInterceptor ? 115 : 90,
    });
    cops.push(v);
  }

  function spawnTraffic() {
    const types: CarType[] = ["compact", "sedan", "coupe", "van", "taxi"];
    for (let i = 0; i < 14; i++) {
      const vert = i % 2 === 0;
      const lane = (1 + (i % 10)) * 400 + 48;
      const along = 200 + i * 220;
      const x = vert ? lane : along;
      const y = vert ? along : lane;
      const t = makeCar(clamp(x, 80, WORLD.w - 80), clamp(y, 80, WORLD.h - 80), types[i % types.length], vert ? Math.PI / 2 : 0, {
        traffic: true,
        speed: 90 + (i % 5) * 12,
        dir: i % 2 === 0 ? 1 : -1,
      });
      traffic.push(t);
    }
  }

  function doBust() {
    if (busted) return;
    // Beginner grace: the first arrest of a session is a warning. Heat clears and
    // the player keeps their cash, so a new player isn't arrested before meeting Mack.
    if (difficulty === "beginner" && !beginnerWarned && currentJob !== "evade" && currentJob !== "finale" && !(currentJob === "radio" && radioKind === "evade")) {
      beginnerWarned = true;
      for (const c of cops) c.pin = 0;
      layLow("LET OFF WITH A WARNING  ·  NEXT TIME IT'S A FINE");
      sfx("bust");
      return;
    }
    busted = true;
    screen = "bust";
    const fine = Math.min(player.cash, 80 + player.wanted * 40);
    player.cash -= fine;
    bustFine = fine;
    toast("ARRESTED");
    sfx("bust");
    bang(0.7);
    if (player.vehicle) {
      player.vehicle.taken = false;
      player.vehicle.speed = 0;
      leaveVehicle();
    }
    cops.length = 0;
    setWanted(0);
    persist();
  }

  function respawn() {
    screen = "play";
    player.x = LOCKUP.x;
    player.y = LOCKUP.y;
    player.angle = 0;
    busted = false;
    snapCamera();
    toast("RELEASED");
  }

  function keysHas(code: string) {
    if (injectKeys) return injectKeys.has(code);
    return held.has(code) || virtualHeld.has(code);
  }

  function anyHeld(codes: readonly string[]) {
    for (const c of codes) if (keysHas(c)) return true;
    return false;
  }

  function hold(code: string, down: boolean) {
    if (down) {
      const fresh = !virtualHeld.has(code) && !held.has(code);
      virtualHeld.add(code);
      if (fresh) {
        if (code === "KeyE") edgeJack = true;
        if (code === "Space") edgeAct = true;
        if (code === "KeyM") edgeMap = true;
        if (code === "KeyR") edgeRadio = true;
        if (code === "KeyH") edgeHorn = true;
        if (code === "Escape" || code === "KeyP") edgePause = true;
      }
    } else {
      virtualHeld.delete(code);
    }
  }

  function inputVec() {
    let ix = 0;
    let iy = 0;
    if (anyHeld(MOVE_LEFT) || keysHas("Numpad1") || keysHas("Numpad7")) ix -= 1;
    if (anyHeld(MOVE_RIGHT) || keysHas("Numpad3") || keysHas("Numpad9")) ix += 1;
    if (anyHeld(MOVE_UP) || keysHas("Numpad7") || keysHas("Numpad9")) iy -= 1;
    if (anyHeld(MOVE_DOWN) || keysHas("Numpad1") || keysHas("Numpad3")) iy += 1;
    if (!injectKeys) {
      const pads = navigator.getGamepads?.() ?? [];
      for (const p of pads) {
        if (!p) continue;
        const ax = p.axes[0] ?? 0;
        const ay = p.axes[1] ?? 0;
        const m = Math.hypot(ax, ay);
        if (m > 0.18) {
          const sc = ((m - 0.18) / 0.82) / m;
          ix += ax * sc;
          iy += ay * sc;
        }
        if (p.buttons[12]?.pressed) iy -= 1;
        if (p.buttons[13]?.pressed) iy += 1;
        if (p.buttons[14]?.pressed) ix -= 1;
        if (p.buttons[15]?.pressed) ix += 1;
      }
    }
    // Everything but the touch stick, so the car can tell whether keys or a pad are
    // driving: they take precedence over a thumb resting on the stick.
    const other = Math.hypot(ix, iy);
    const os = other > 1 ? 1 / other : 1;
    const kx = ix * os;
    const ky = iy * os;
    if (!injectKeys) {
      ix += stick.dx;
      iy += stick.dy;
    }
    const len = Math.hypot(ix, iy);
    if (len > 1) {
      ix /= len;
      iy /= len;
    }
    return { ix, iy, len: Math.min(1, len), other, kx, ky };
  }

  function soundHorn() {
    scarePeds(player.x, player.y, 220, 2.2);
    hornBroadcastUntil = simTime + 0.8;
    if (worldMp.status === "online") {
      worldMp.sendEmote("horn", player.x, player.y);
      emit(player.x, player.y, "#47f5ef", 5);
    }
    if (!sillyMode) return sfx("horn");
    sfx("confetti");
    for (const color of ["#ff6199", "#56faff", "#ffe052", "#aeff60", "#ad80ff", "#ff944c"])
      emit(player.x, player.y, color, 4);
    if (sillyHornCd > 0) return;
    sillyHornCd = 3.0;
    for (const c of cops) {
      if (!c.alive || dist(c.x, c.y, player.x, player.y) > 220) continue;
      c.pin = 0;
      c.speed *= 0.35;
      c.distracted = 1.2;
    }
  }

  // Score on leaving the proximity band so a hit cannot count as a close pass.
  function checkPass(car: Vehicle, d: number) {
    if (!player.vehicle) return;
    const closest = passes.get(car);
    if (d < 42) {
      passes.set(car, Math.min(closest ?? Infinity, d));
    } else if (closest != null) {
      passes.delete(car);
      // Moving cruisers have a larger collision radius than traffic.
      if (car.cop && !car.block && closest < 30) return;
      if (computeNearMissBonus(closest, player.vehicle.speed, nearMissCd)) {
        nearMissCd = 1.5;
        addCash(10, "NEAR MISS +$10", "near");
      }
    }
  }

  function just(code: string) {
    return held.has(code) && !prevHeld.has(code);
  }

  function physics(dt: number) {
    if (!gameStarted || screen === "start") {
      if (worldMp.status === "online") {
      const hornFlag = simTime < hornBroadcastUntil || (player.wanted > 0 && !!player.vehicle?.cop) ? 1 : 0;
      const boostFlag = boostLeft > 0 ? 2 : 0;
      worldMp.sendState({
        x: player.x,
        y: air > 0 ? 16 * Math.sin(2 * Math.PI * air) : 0,
        z: player.y,
        yaw: player.vehicle ? player.vehicle.angle : player.angle,
        speed: player.vehicle ? player.vehicle.speed : 0,
        mode: player.vehicle ? 1 : 0,
        vehicleKind: player.vehicle ? carTypeToVehicleKind(player.vehicle.type) : 0,
        colorIdx: player.vehicle ? carColorToColorIdx(player.vehicle.color) : 0,
        flags: hornFlag | boostFlag,
      });
    }

    prevHeld = new Set(held);
      return;
    }

    if (edgeMap) screen = screen === "map" ? "play" : "map";
    if (edgePause) screen = screen === "pause" ? "play" : "pause";
    if (just("KeyM")) screen = screen === "map" ? "play" : "map";
    if (just("Escape") || just("KeyP")) {
      if (screen === "garage" || screen === "map") screen = "play";
      else if (screen === "settings") screen = gameStarted ? "play" : "start";
      else if (screen === "pause") screen = "play";
      else if (screen === "play") screen = "pause";
    }
    if (edgeJack) tryJack();
    if (edgeAct) tryAct();
    if (edgeRadio) {
      if (radioOffer) skipRadio();
      else {
        radioLabel = cycleRadio();
        toast(radioLabel);
      }
    }
    if (screen !== "play") {
      cheatBuf.length = 0;
      driftCharge = 0;
      if (screen === "garage") boostLeft = 0;
      mpPresence.markAway(worldMp);
    }
    if (edgeHorn && screen === "play") soundHorn();
    edgeJack = edgeAct = edgeMap = edgePause = edgeRadio = edgeHorn = false;
    if (just("KeyR") && screen === "play") {
      if (radioOffer) skipRadio();
      else {
        radioLabel = cycleRadio();
        toast(radioLabel);
      }
    }


    if (toastT > 0) toastT -= dt;
    else toastMsg = "";

    if (busted || screen === "pause" || screen === "garage" || screen === "map" || screen === "settings") {
      mpPresence.markAway(worldMp);
      prevHeld = new Set(held);
      return;
    }
    if (sprayLock > 0) {
      sprayLock -= dt;
      broadcastState();
      prevHeld = new Set(held);
      return;
    }

    nearMissCd = Math.max(0, nearMissCd - dt);
    driftCashCd = Math.max(0, driftCashCd - dt);
    sillyHornCd = Math.max(0, sillyHornCd - dt);
    hour = (hour + dt / 20) % 24;
    simTime += dt;
    if (alarm) {
      alarm.t -= dt;
      if (alarm.t <= 0) {
        for (let i = peds.length - 1; i >= 0; i--) if (peds[i].crowd) peds.splice(i, 1);
        alarm = null;
      }
    }
    for (const s of shops) if (s.cooldown > 0) s.cooldown -= dt;
    for (let i = skids.length - 1; i >= 0; i--) {
      skids[i].life -= dt;
      if (skids[i].life <= 0) skids.splice(i, 1);
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.life <= 0) particles.splice(i, 1);
    }

    if (screen !== "play") {
      mpPresence.markAway(worldMp);
      prevHeld = new Set(held);
      return;
    }

    const { ix, iy, len, other, kx, ky } = inputVec();
    if (player.vehicle) {
      const v = player.vehicle;
      // Keys or a gamepad in use drive the car alone: a thumb resting on the touch
      // stick must neither cancel them nor add lock to them.
      const keysDrive = other >= 0.22;
      const cx = keysDrive ? kx : ix;
      const cy = keysDrive ? ky : iy;
      let throttle = cy < -0.22 ? 1 : 0;
      let brake = cy > 0.32 ? 1 : 0;
      let steer = 0;
      // Touch stick: POINT-TO-STEER. On a phone the thumb pushes toward where the car
      // should go. Read as tank controls (sideways = full lock, up = throttle), pushing
      // up-and-right meant throttle plus a constant right turn, and the car drove in
      // circles (phone playtest, 2026-10-10). The stick's direction is now the heading
      // wanted: the car turns toward it in proportion to the error, so it straightens
      // out on arrival instead of overshooting. Keys and gamepads keep tank steering.
      const stickMag = Math.hypot(stick.dx, stick.dy);
      const touchStick = injectSteer == null && !injectKeys && stick.active && !keysDrive;
      if (injectSteer != null) steer = injectSteer;
      else if (touchStick && stickMag <= POINT_STEER_DEADZONE) {
        // A resting thumb: no throttle, no lock. (Left to the tank branch, this band
        // still steered at full lock from the stick's x.)
        throttle = 0;
        brake = 0;
      } else if (touchStick) {
        const aim = isoToWorld(stick.dx, stick.dy);
        const diff = wrapAngle(Math.atan2(aim.y, aim.x) - v.angle);
        // Pointing well behind the car: brake, which slows and then reverses, and swing
        // the nose toward the target while backing (a three-point turn), so a car nosed
        // into a wall can always back out. In front: drive toward it.
        const behind = Math.abs(diff) > POINT_STEER_BEHIND;
        throttle = behind ? 0 : 1;
        brake = behind ? 1 : 0;
        // The turn below multiplies by the sign of the speed, so reversing flips the
        // lock; flip it back so the nose always swings toward the target.
        steer = clamp(diff / POINT_STEER_FULL_LOCK, -1, 1) * (v.speed < 0 ? -1 : 1);
      } else {
        if (cx < -0.22) steer -= 1;
        if (cx > 0.22) steer += 1;
      }
      const handbrake = keysHas("ShiftLeft") || keysHas("ShiftRight");
      braking = !!brake || handbrake;
      const feel = carFeel(v.type);
      if (rampCd > 0) rampCd -= dt;
      if (air > 0) air -= dt;
      if (spin > 0) {
        spin -= dt;
        v.angle += 6.2 * dt;
        v.speed *= Math.exp(-1.4 * dt);
      }
      boostLeft = Math.max(0, boostLeft - dt);
      const inLot = inGaragePark(player.x, player.y);
      if (inLot) {
        boostLeft = 0;
        driftCharge = 0;
        boostKick = 0;
      }
      const grounded = air <= 0 && spin <= 0 && !inLot;
      const prevDriftCharge = driftCharge;
      const drift = grounded
        ? stepDriftCharge(driftCharge, handbrake, v.speed, Math.abs(steer), dt, turboMode)
        : { charge: 0, boostTriggered: false, boostDuration: 0 };
      const charging = grounded && canChargeDrift(handbrake, v.speed, Math.abs(steer));
      driftCharge = drift.charge;
      if (prevDriftCharge < DRIFT_READY && driftCharge >= DRIFT_READY) {
        const rx = v.x - Math.cos(v.angle) * (v.w * 0.45);
        const ry = v.y - Math.sin(v.angle) * (v.w * 0.45);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + Math.random() * 0.35;
          const sp = 55 + Math.random() * 55;
          pushParticle({
            x: rx,
            y: ry,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp,
            life: 0.22,
            max: 0.22,
            color: "#52faff",
            size: 2.4,
          });
        }
      }
      if (drift.boostTriggered) {
        boostLeft = drift.boostDuration;
        v.speed = Math.max(0, v.speed) + v.max * 0.34;
        if (settings.shake && !isReducedMotion()) {
          boostKick = 0.16;
          boostKickDirX = -Math.cos(v.angle);
          boostKickDirY = -Math.sin(v.angle);
        }
        sfx("boost");
        if (player.wanted > 0 && driftCashCd <= 0) {
          driftCashCd = 3.5;
          addCash(15);
          toast("DRIFT BOOST · +$15");
        }
      }
      const maxSpeed = v.max * (boostLeft > 0 ? (turboMode ? 1.42 : 1.28) : 1);
      if (throttle || boostLeft > 0) v.speed = Math.min(maxSpeed, v.speed + v.acc * dt);
      else v.speed *= Math.exp((feel.calm ? -2.05 : -1.65) * dt);
      if (brake) v.speed = Math.max(-v.max * 0.35, v.speed - v.acc * 1.4 * dt);
      if (!onRoad(player.x, player.y) && air <= 0) {
        v.speed *= Math.exp(-1.1 * dt);
        v.speed = clamp(v.speed, -v.max * 0.45, maxSpeed * 0.62);
      }
      if (handbrake) v.speed *= Math.exp((v.type === "sport" ? -0.45 : -0.9) * dt);
      const t = Math.min(1, Math.abs(v.speed) / Math.max(60, v.max));
      const spdFactor = 1.08 - 0.58 * t * t + 0.08 * (1 - t);
      const turnMul = v.type === "van" ? 0.78 : 1;
      if (Math.abs(v.speed) > 8 && spin <= 0) {
        v.angle += steer * v.turn * turnMul * Math.sign(v.speed) * spdFactor * dt * (handbrake ? 1.45 : 1);
      }
      const slipTarget = steer * Math.min(1, Math.abs(v.speed) / 170) * feel.slide * (handbrake ? 1.35 : 1);
      const grip = steer * v.slip <= 0 ? 8 : v.type === "sport" ? 2.6 : 5.5;
      v.slip += (slipTarget * 0.7 - v.slip) * (1 - Math.exp(-grip * dt));
      v.slip = clamp(v.slip, -0.72, 0.72);
      if (Math.abs(steer) > 0.25 && Math.abs(v.speed) > 80) v.speed *= Math.exp(-feel.plant * 0.7 * dt);
      player.angle = v.angle;
      const ox = player.x;
      const oy = player.y;
      const head = v.angle - v.slip;
      player.x += Math.cos(head) * v.speed * dt;
      player.y += Math.sin(head) * v.speed * dt;
      if (air <= 0 && spin <= 0 && rampCd <= 0) {
        const hitRamp = STUNT_RAMPS.find(
          (r) => player.x > r.x && player.x < r.x + r.w && player.y > r.y && player.y < r.y + r.h,
        );
        if (hitRamp) {
          rampCd = 1.5;
          const activeChain = onClock && currentJob === "radio" && radioKind === "stunt_chain";
          const targetRamp = activeChain ? stuntRoute[jobProg] : null;
          if (activeChain && targetRamp && hitRamp.id === targetRamp.id) {
            const stunt = scoreStuntChainStep(jobProg, v.speed, Math.cos(v.angle));
            if (stunt.cleared) {
              air = 0.5;
              v.speed = Math.min(maxSpeed * 1.08, v.speed * 1.08);
              addCash(stunt.comboBonus, `+$${stunt.comboBonus} STUNT`, "stunt");
              emit(player.x, player.y, "#ffda59", 10);
              bang(0.2);
              jobProg++;
              if (jobProg >= stuntRoute.length) {
                advanceJob();
              } else {
                const nxt = stuntRoute[jobProg];
                markers.length = 0;
                markers.push({ x: nxt.x + nxt.w / 2, y: nxt.y + nxt.h / 2, kind: "drop" });
                toast(`RAMP ${jobProg}/${stuntRoute.length} · ${nxt.name.toUpperCase()}`);
              }
            } else if (Math.abs(v.speed) > 70) {
              spin = 0.6;
              v.speed *= 0.4;
              toast("TOO SLOW · HIT EAST FAST");
              bang(0.24);
            }
          } else {
            const straight = Math.cos(v.angle) > 0.62 && v.speed > 200;
            if (straight) {
              air = 0.5;
              v.speed = Math.min(maxSpeed * 1.05, v.speed * 1.08);
              addCash(40);
              toast("CLEARED  ·  +$40");
              bang(0.18);
              sfx("stunt");
              if (
                onClock &&
                currentJob === "radio" &&
                radioKind === "jump" &&
                hitRamp.id === "dock" &&
                v.type === "sport" &&
                jobProg >= 1
              ) {
                advanceJob();
              }
            }
          }
        }
      }
      if (air <= 0) {
        const body = { x: player.x, y: player.y, speed: v.speed, angle: v.angle };
        const hit = resolveSolid(body, 16);
        player.x = body.x;
        player.y = body.y;
        v.speed = body.speed;
        v.angle = body.angle;
        player.angle = v.angle;
        if (hit && Math.abs(v.speed) > 140) bang(0.1);
        const moved = Math.hypot(player.x - ox, player.y - oy);
        if (!hit && moved < Math.abs(v.speed) * dt * 0.4 && Math.abs(v.speed) > 80) {
          bang(0.22);
          v.speed *= 0.4;
          emit(player.x, player.y, "#c9a227", 6);
          sfx("hit");
        }
      }
      v.x = player.x;
      v.y = player.y;
      if (charging || boostLeft > 0) {
        const dx = Math.cos(v.angle);
        const dy = Math.sin(v.angle);
        const driftSparks = charging && !isReducedMotion();
        for (const side of [-1, 1]) {
          const x = v.x - dx * v.w / 2 - side * dy * v.h * 0.32;
          const y = v.y - dy * v.w / 2 + side * dx * v.h * 0.32;
          if (driftSparks) {
            const spread = side * (12 + Math.random() * 34);
            pushParticle({
              x, y, vx: -dx * 65 - dy * spread, vy: -dy * 65 + dx * spread,
              life: 0.18, max: 0.18, size: 1.5, streak: true,
              color: driftCharge >= DRIFT_READY ? "#9affff" : "#ffd078",
            });
          } else if (charging) {
            emit(x, y, driftCharge >= DRIFT_READY ? "#52faff" : "#ffb837", 1);
          }
          if (boostLeft > 0) pushParticle({
            x, y, vx: -dx * 140, vy: -dy * 140, life: 0.14, max: 0.14,
            color: "#88faff", size: 2, streak: true,
          });
        }
      }
      if (grounded && Math.abs(v.speed) > 95 && (handbrake || Math.abs(v.slip) > 0.18)) {
        const rx = v.x - Math.cos(v.angle) * (v.w * 0.34);
        const ry = v.y - Math.sin(v.angle) * (v.w * 0.34);
        if (!lastSkidPos || dist(rx, ry, lastSkidPos.x, lastSkidPos.y) >= 5) {
          skids.push({
            x: rx,
            y: ry,
            a: head,
            life: 2.4,
            maxLife: 2.4,
            track: v.h * 0.42,
            cont: !!lastSkidPos,
          });
          if (skids.length > 140) skids.shift();
          lastSkidPos = { x: rx, y: ry };
        }
      } else {
        lastSkidPos = null;
      }
    } else {
      if (len > 0.08) walkTarget = null;
      const walk = isoToWorld(ix, iy);
      const scale = len / (Math.hypot(walk.x, walk.y) || 1);
      let wx = walk.x * scale;
      let wy = walk.y * scale;
      let wlen = len;
      if (wlen <= 0.08 && walkTarget) {
        const dx = walkTarget.x - player.x;
        const dy = walkTarget.y - player.y;
        const d = Math.hypot(dx, dy);
        if (d <= 12) {
          walkTarget = null;
        } else {
          wx = dx / d;
          wy = dy / d;
          wlen = 1;
        }
      }
      // Beginner "Find Mack": if the player is idle, gently pull toward Mack so random
      // WASD mash still ends at the garage instead of drifting across the map.
      if (
        difficulty === "beginner" &&
        currentJob === "meet" &&
        onClock &&
        !player.vehicle
      ) {
        const mack = peds.find((p) => p.kind === "mack");
        if (mack) {
          if (len <= 0.08 && !walkTarget) {
            mackNudgeIdle += dt;
            if (mackNudgeIdle > 0.85) {
              const dx = mack.x - player.x;
              const dy = mack.y - player.y;
              const d = Math.hypot(dx, dy) || 1;
              wx = dx / d;
              wy = dy / d;
              wlen = 1;
            }
          } else {
            mackNudgeIdle = 0;
            // Soft bias: blend a little toward Mack while they walk, so the funnel stays clear.
            const dx = mack.x - player.x;
            const dy = mack.y - player.y;
            const d = Math.hypot(dx, dy) || 1;
            wx = wx * 0.72 + (dx / d) * 0.28;
            wy = wy * 0.72 + (dy / d) * 0.28;
            const n = Math.hypot(wx, wy) || 1;
            wx /= n;
            wy /= n;
            wlen = 1;
          }
        }
      } else {
        mackNudgeIdle = 0;
      }
      if (wlen > 0.08) {
        const prevX = player.x;
        const prevY = player.y;
        player.x += wx * WALK * dt;
        player.y += wy * WALK * dt;
        player.angle = Math.atan2(wy, wx);
        const hit = resolveSolid(player, player.r);
        if (hit && walkTarget && Math.hypot(player.x - prevX, player.y - prevY) < 0.5) {
          walkTarget = null;
        }
      } else {
        resolveSolid(player, player.r);
      }
    }

    if (inGaragePark(player.x, player.y)) {
      const spd = player.vehicle ? Math.abs(player.vehicle.speed) : 0;
      if (spd < 100 && player.wanted > 0) {
        coolMeter += dt / 1.7;
        if (coolMeter >= 1) {
          coolMeter = 0;
          coolStar(true);
        }
      }
    } else if (coolMeter > 0) coolMeter = Math.max(0, coolMeter - dt * 0.35);

    for (const p of peds) {
      if (p.down > 0) {
        p.down -= dt;
        if (p.down <= 0 && p.kind !== "mack") {
          p.panic = Math.max(p.panic, 2.4);
          p.wander = Math.atan2(p.y - player.y, p.x - player.x);
        }
        continue;
      }
      const d = dist(player.x, player.y, p.x, p.y);
      const spd = player.vehicle ? Math.abs(player.vehicle.speed) : len * WALK;
      if (p.kind !== "mack") {
        if (player.vehicle && spd > 118 && d < 190) {
          p.panic = Math.max(p.panic, 1.8 + Math.min(1.6, spd / 180));
          p.wander = Math.atan2(p.y - player.y, p.x - player.x);
        } else if (player.wanted > 0 && d < 120) {
          p.panic = Math.max(p.panic, 1.4);
          p.wander = Math.atan2(p.y - player.y, p.x - player.x);
        }
        if (alarm && dist(p.x, p.y, alarm.x, alarm.y) < 280) p.panic = Math.max(p.panic, 1.2);
      }
      if (p.panic > 0 && p.kind !== "mack") {
        p.panic -= dt;
        if (p.crowd && alarm) {
          const hx = p.homeX - p.x;
          const hy = p.homeY - p.y;
          const hd = Math.hypot(hx, hy) || 1;
          if (hd > 30) {
            p.x += (hx / hd) * 86 * dt;
            p.y += (hy / hd) * 86 * dt;
            p.wander = Math.atan2(hy, hx);
          } else {
            p.wander += dt * 2.4;
            p.x += Math.cos(p.wander) * 18 * dt;
            p.y += Math.sin(p.wander) * 18 * dt;
          }
        } else {
          const run = 124;
          p.x += Math.cos(p.wander) * run * dt;
          p.y += Math.sin(p.wander) * run * dt;
        }
      } else {
        p.wander += dt * 0.6;
        p.x += Math.cos(p.wander) * 14 * dt;
        p.y += Math.sin(p.wander * 0.8) * 14 * dt;
        p.x += (p.homeX - p.x) * 0.5 * dt;
        p.y += (p.homeY - p.y) * 0.5 * dt;
      }
      resolveSolid(p, p.r);
      const hitR = player.vehicle ? 20 : 12;
      if (d < hitR && spd > 70 && p.kind !== "mack") {
        p.down = 1.4;
        p.panic = 0;
        bumpWanted(Math.max(player.wanted, 1));
        spoilFare(true);
        bang(0.12);
        scarePeds(p.x, p.y, 150, 2.2);
      }
    }

    for (const t of traffic) {
      if (!t.alive) continue;
      const d = dist(t.x, t.y, player.x, player.y);
      checkPass(t, d);
      const pSpd = player.vehicle ? Math.abs(player.vehicle.speed) : 0;
      if (player.vehicle && pSpd > 95 && d < 260) {
        const fx = Math.cos(player.angle);
        const fy = Math.sin(player.angle);
        const rx = t.x - player.x;
        const ry = t.y - player.y;
        const ahead = rx * fx + ry * fy;
        const side = rx * -fy + ry * fx;
        if (ahead > 8 && ahead < 300 && Math.abs(side) < 78) {
          t.panic = Math.max(t.panic, 1.5);
          t.angle += Math.sign(side || 1) * 2.1 * dt;
        }
      }
      for (const o of traffic) {
        if (o === t || !o.alive) continue;
        if (dist(t.x, t.y, o.x, o.y) < 36 && (o.panic > 0.3 || t.panic > 0.3)) {
          t.panic = Math.max(t.panic, 1.8);
          break;
        }
      }
      if (onVertRoad(t.x)) {
        t.angle += (((t.dir > 0 ? Math.PI / 2 : -Math.PI / 2) - t.angle + Math.PI * 3) % (Math.PI * 2) - Math.PI) * 0.08;
      } else if (onHorzRoad(t.y)) {
        t.angle += (((t.dir > 0 ? 0 : Math.PI) - t.angle + Math.PI * 3) % (Math.PI * 2) - Math.PI) * 0.08;
      } else {
        t.x += (snapRoadX(t.x) - t.x) * 2 * dt;
        t.y += (snapRoadY(t.y) - t.y) * 2 * dt;
      }
      if (Math.abs((t.x % 400) - 48) < 10 && Math.abs((t.y % 400) - 48) < 10 && Math.random() < 0.01) t.dir *= -1;
      if (t.panic > 0) t.panic -= dt;
      const want =
        t.panic > 0 ? 16 : player.wanted > 0 && d < 140 ? 40 : t.max * 0.45;
      t.speed += (want - t.speed) * 2 * dt;
      t.x += Math.cos(t.angle) * t.speed * dt;
      t.y += Math.sin(t.angle) * t.speed * dt;
      resolveSolid(t, 14);
      if (player.vehicle && d < 28 && pSpd > 90) {
        const feel = carFeel(player.vehicle.type);
        const shove = feel.shove > 0.6;
        t.panic = Math.max(t.panic, shove ? 2.2 : 2.6);
        if (shove) {
          t.x += Math.cos(player.angle) * 22;
          t.y += Math.sin(player.angle) * 22;
          t.speed = Math.max(40, pSpd * 0.35);
          player.vehicle.speed *= 0.97;
        } else {
          t.speed *= 0.2;
          player.vehicle.speed *= 0.85;
        }
        bang(shove ? 0.12 : 0.2);
        if (!(feel.calm && pSpd < 170)) bumpWanted(Math.max(player.wanted, 1));
        spoilFare(!(feel.calm && pSpd < 170));
        scarePeds(t.x, t.y, 160, 2);
        emit(t.x, t.y, "#c9a227", shove ? 4 : 8);
      }
    }

    let pinning = false;
    spotted = false;
    if (player.wanted <= 0) {
      for (const c of cops) c.alive = false;
    } else {
      ensureCops();
      syncRoadblocks();

      const hiding = inGaragePark(player.x, player.y);
      for (const c of cops) {
        if (!c.alive) continue;
        const d = dist(c.x, c.y, player.x, player.y);
        if (c.distracted && c.distracted > 0) {
          c.distracted = Math.max(0, c.distracted - dt);
          continue;
        }
        if (d < 560) spotted = true;
        if (c.block) {
          c.speed = 0;
          const catchR = player.vehicle ? 38 : 44;
          const playerSpd = player.vehicle ? Math.abs(player.vehicle.speed) : 0;
          const grab = !hiding && d < catchR && playerSpd < 80;
          if (grab) {
            c.pin += dt;
            pinning = true;
            if (c.pin >= (difficulty === "beginner" ? 0.7 : 0.35)) doBust();
          } else c.pin = Math.max(0, c.pin - dt * 2);
          continue;
        }
        const tgt = copSteerTarget(c);
        const ang = Math.atan2(tgt.y - c.y, tgt.x - c.x);
        let da = ang - c.angle;
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        c.angle += clamp(da, -c.turn * dt, c.turn * dt);
        const wantSpd = hiding ? 64 : d < 130 ? Math.min(c.max, 46 + d * 0.9) : c.max;
        if (c.speed < wantSpd) c.speed = Math.min(wantSpd, c.speed + c.acc * dt);
        else c.speed += (wantSpd - c.speed) * 4 * dt;
        c.x += Math.cos(c.angle) * c.speed * dt;
        c.y += Math.sin(c.angle) * c.speed * dt;
        resolveSolid(c, 14);
        const postDist = dist(c.x, c.y, player.x, player.y);
        const catchR = player.vehicle ? 38 : 44;
        const playerSpd = player.vehicle ? Math.abs(player.vehicle.speed) : 0;
        const grab = !hiding && postDist < catchR && playerSpd < 100;
        if (grab) {
          c.pin += dt;
          pinning = true;
          const need =
            (player.vehicle ? (player.wanted >= 3 ? 0.38 : 0.52) : 0.2) + (difficulty === "beginner" ? 0.45 : 0);
          if (c.pin >= need) doBust();
        } else c.pin = Math.max(0, c.pin - dt * 2);
        if (player.vehicle && postDist < 30 && playerSpd > 130) {
          c.speed *= 0.25;
          player.vehicle.speed *= 0.82;
          if (simTime - c.wantedStarAt >= WANTED_STAR_COOLDOWN_SEC) {
            c.wantedStarAt = simTime;
            bumpWanted(Math.min(5, player.wanted + 1));
          }
          spoilFare(true);
          bang(0.3);
          emit(c.x, c.y, "#e23d3d", 10);
        }
        checkPass(c, postDist);
      }
      if (spotted) {
        player.unseen = 0;
        player.heatTimer = Math.max(player.heatTimer, 3);
      } else player.unseen += dt;
      player.heatTimer -= dt;
      if (player.unseen > 6 && player.heatTimer <= 0 && player.wanted > 0) {
        coolStar();
        if (player.wanted > 0) player.unseen = 2.2;
      }
    }

    if (onClock && currentJob === "evade" && player.wanted >= 2 && jobProg === 0) {
      jobProg = 1;
      toast("NOW GO COLD  ·  BACK TO MACK");
      markers.length = 0;
      markers.push({ x: MACK_POS.x, y: MACK_POS.y, kind: "mack" });
    }
    if (onClock && currentJob === "radio" && radioKind === "evade" && player.wanted >= 2 && jobProg === 0) {
      jobProg = 1;
      toast("NOW GO COLD  ·  BACK TO MACK");
    }
    if (onClock && currentJob === "taxi" && jobProg >= 1) {
      if (
        inPierDrop(player.x, player.y) &&
        player.vehicle &&
        player.vehicle.type === "taxi" &&
        Math.abs(player.vehicle.speed) < 110
      )
        advanceJob();
    }
    if (onClock && (["boost1", "boost2", "shop1", "shop2"].includes(currentJob) || (currentJob === "radio" && (radioKind === "boost" || radioKind === "shop")))) {
      const need = currentJob === "shop2" ? 2 : 1;
      const sport = currentJob === "boost2";
      const isBoost = currentJob.startsWith("boost") || radioKind === "boost";
      if (isBoost && carParkedInGarage(sport)) advanceJob();
      else if (!isBoost && jobProg >= need && inGaragePark(player.x, player.y)) advanceJob();
    }
    if (onClock && currentJob === "radio" && radioKind === "haul" && jobProg >= 1) {
      const vanIn = [player.vehicle, ...parked].some(
        (v) => v && v.type === "van" && v.hot && Math.abs(v.speed) < 130 && inGaragePark(v.x, v.y),
      );
      if (vanIn) advanceJob();
    }
    if (onClock && currentJob === "radio" && radioKind === "fare" && markers[0]) {
      const slow = Math.abs(player.vehicle?.speed ?? 0) < 120;
      if (jobProg === 0 && player.vehicle && slow && dist(player.x, player.y, markers[0].x, markers[0].y) < 52) {
        jobProg = 1;
        fareRiding = true;
        if (farePed) {
          const i = peds.indexOf(farePed);
          if (i >= 0) peds.splice(i, 1);
          farePed = null;
        }
        const drop = pierDropPoint();
        markers.length = 0;
        markers.push({ x: drop.x, y: drop.y, kind: "drop" });
        toast("FARE IN  ·  PIER");
      }
      if (jobProg >= 1 && inPierDrop(player.x, player.y) && player.vehicle && Math.abs(player.vehicle.speed) < 110) {
        const drop = pierDropPoint();
        peds.push({
          x: drop.x,
          y: drop.y + 30,
          homeX: drop.x,
          homeY: drop.y + 30,
          kind: "civ",
          color: "#e8c547",
          wander: 0,
          r: 8,
          down: 0,
          panic: 0,
          crowd: false,
        });
        fareRiding = false;
        advanceJob();
      }
    }
    if (onClock && currentJob === "radio" && radioKind === "courier" && markers.length >= 2) {
      if (jobProg === 0 && dist(player.x, player.y, markers[0].x, markers[0].y) < 40) {
        jobProg = 1;
        toast("PACKAGE  ·  MOVE");
      }
      if (jobProg >= 1 && dist(player.x, player.y, markers[1].x, markers[1].y) < 48) advanceJob();
    }
    if (onClock && currentJob === "radio" && radioKind === "dispatch" && markers[0]) {
      if (radioClock > 0) radioClock -= dt;
      const target = markers[0];
      const step = dispatchStep(contract.kind, jobProg > 0,
        dist(player.x, player.y, target.x, target.y), !!player.vehicle, player.wanted, radioClock);
      if (step === "pickup") {
        jobProg = 1;
        markers[0] = { ...contract.to.hub, kind: "drop" };
        if (contract.kind === "Escape") setWanted(Math.max(2, player.wanted));
        radioClock = contract.kind === "Turf run" ? 45 : 0;
        toast("PICKUP · " + contract.to.name + (radioClock > 0 ? ` · ${radioClock}s` : ""));
        sfx("job");
      } else if (step === "complete") advanceJob();
      else if (step === "expired") {
        clockOff();
        toast("TURF RUN · TIME UP");
      }
    }
    if (onClock && currentJob === "radio" && radioKind === "sprint") {
      radioClock -= dt;
      if (radioClock <= 0) {
        toast("TOO SLOW");
        clockOff();
      } else if (markers[0] && dist(player.x, player.y, markers[0].x, markers[0].y) < 50) advanceJob();
    }
    if (onClock && currentJob === "radio" && radioKind === "stunt_chain") {
      radioClock -= dt;
      if (radioClock <= 0) {
        toast("STUNT CHAIN · TIME UP");
        clockOff();
      }
    }
    if (onClock && currentJob === "radio" && radioKind === "time_trial" && trialRoute) {
      radioClock -= dt;
      if (radioClock <= 0) {
        toast("TIME TRIAL · TIME UP");
        clockOff();
      } else {
        const cp = trialRoute.checkpoints[jobProg];
        if (cp && player.vehicle && dist(player.x, player.y, cp.x, cp.y) < 64) {
          sfx("checkpoint");
          emit(cp.x, cp.y, "#54eee2", 12);
          jobProg++;
          if (jobProg >= trialRoute.checkpoints.length) {
            const tierRes = evaluateTimeTrialTier(radioClock, trialRoute.goldRemaining);
            radioPay = tierRes.tier === "GOLD" ? trialRoute.goldPay : trialRoute.silverPay;
            advanceJob(`${tierRes.tier} FINISH · +$${radioPay}`);
          } else {
            const nextCp = trialRoute.checkpoints[jobProg];
            markers.length = 0;
            markers.push({ x: nextCp.x, y: nextCp.y, kind: "drop" });
            const pace = radioClock >= trialRoute.goldRemaining ? "GOLD PACE" : "SILVER PACE";
            toast(`GATE ${jobProg}/${trialRoute.checkpoints.length} · ${pace}`);
          }
        }
      }
    }
    if (onClock && currentJob === "radio" && radioKind === "courier_intercept") {
      radioClock -= dt;
      if (radioClock <= 0) {
        toast("COURIER ESCAPED");
        clockOff();
      } else if (courierVan && courierVan.alive && courierArmor > 0) {
        courierHitCd = Math.max(0, courierHitCd - dt);
        if (!courierNav) courierNav = createCourierNavState(courierVan);
        stepCourierVan(courierVan, courierNav, dt, resolveSolid);
        markers[0] = { x: courierVan.x, y: courierVan.y, kind: "car" };

        const dVan = dist(player.x, player.y, courierVan.x, courierVan.y);
        const pSpd = player.vehicle ? Math.abs(player.vehicle.speed) : 0;
        if (player.vehicle && dVan < 44) {
          const ramHit = dVan < 38 && pSpd > 85 && courierHitCd <= 0;
          if (!ramHit) courierPinTime += dt;
          if (ramHit || (courierPinTime >= 0.9 && courierHitCd <= 0)) {
            courierHitCd = 0.75;
            courierPinTime = 0;
            courierArmor--;
            courierVan.speed *= 0.35;
            player.vehicle.speed *= 0.76;
            bang(0.24);
            sfx("hit");
            emit(courierVan.x, courierVan.y, "#ffda59", 10);
            bumpWanted(Math.max(player.wanted, 1));
            if (courierArmor <= 0) {
              courierVan.speed = 0;
              courierBriefcase = {
                x: clamp(courierVan.x + 28, 36, WORLD.w - 36),
                y: clamp(courierVan.y + 12, 36, WORLD.h - 190),
              };
              markers.length = 0;
              markers.push({ x: courierBriefcase.x, y: courierBriefcase.y, kind: "drop" });
              bumpWanted(Math.max(player.wanted, 2));
              sfx("alarm");
              toast("BRIEFCASE DROPPED · GRAB IT!");
            } else {
              toast(`ARMOR ${courierArmor}/${COURIER_MAX_ARMOR}`);
            }
          }
        } else {
          courierPinTime = 0;
        }
      } else if (courierBriefcase && dist(player.x, player.y, courierBriefcase.x, courierBriefcase.y) < 46) {
        addCash(40, "+$40 BAG", "cash");
        advanceJob();
      }
    }

    if (!onClock && !radioOffer && screen === "play") {
      radioOfferIn -= dt;
      if (radioOfferIn <= 0) beginRadioOffer(dispatchIndex > 0 && controlled.size < DISTRICTS.length);
    }

    for (const e of envelopes) {
      if (!e.taken && dist(player.x, player.y, e.x, e.y) < 22) {
        e.taken = true;
        addCash(50);
        player.respect += 1;
        toast("ENVELOPE  ·  +$50");
        persist();
      }
    }

    if (tapPing) {
      tapPing.ttl -= dt;
      if (tapPing.ttl <= 0) tapPing = null;
    }

    trauma = Math.max(0, trauma - dt * 1.6);
    boostKick = Math.max(0, boostKick - dt);
    const sh = trauma * trauma;
    const kickMag = settings.shake && !isReducedMotion() ? 3 * (boostKick / 0.16) : 0;
    camera.shakeX = (Math.random() * 2 - 1) * sh * 14 + boostKickDirX * kickMag;
    camera.shakeY = (Math.random() * 2 - 1) * sh * 14 + boostKickDirY * kickMag;

    const targetLook = player.vehicle
      ? computeLookahead(player.vehicle.angle, player.vehicle.slip, player.vehicle.speed, boostLeft)
      : { x: 0, y: 0 };
    const kl = 1 - Math.exp(-6.5 * dt);
    lookX += (targetLook.x - lookX) * kl;
    lookY += (targetLook.y - lookY) * kl;
    const targetZoom = computeTargetZoom(
      !!player.vehicle,
      player.vehicle?.speed ?? 0,
      player.vehicle?.max ?? 1,
      boostLeft,
      userZoom,
    );
    stepCameraFollow(camera, { x: player.x + lookX, y: player.y + lookY, zoom: targetZoom }, dt);
    const car = !player.vehicle && nearestFreeCar(70);
    const mack = peds.find((p) => p.kind === "mack");
    const nearMack = mack && dist(player.x, player.y, mack.x, mack.y) < 48;
    let shopNear = false;
    for (const s of shops) {
      const b = s.b;
      if (dist(player.x, player.y, b.x + b.w / 2, b.y + b.h + 8) < 42) shopNear = true;
    }
    // Find Mack: in Mack's lot (or next to him), ACT talks to him, so say that
    // before the "boost this car" and garage hints that used to win here.
    if (onClock && currentJob === "meet" && (nearMack || inGaragePark(player.x, player.y)))
      hint = "SPACE / ACT  talk to Mack";
    else if (car) hint = "E / JACK  boost this car";
    else if (radioOffer) hint = "ACT take radio job  ·  R skip";
    else if (nearMack) hint = onClock ? "SPACE / ACT  talk to Mack" : "SPACE / ACT  take Mack's job";
    else if (shopNear) hint = "SPACE / ACT  hit the register";
    else if (circleRect(player.x, player.y, 20, PAY_SPRAY.x, PAY_SPRAY.y, PAY_SPRAY.w, PAY_SPRAY.h + 20))
      hint = "SPACE  Pay 'n' Spray  $150";
    else if (currentJob === "taxi" && jobProg >= 1 && player.vehicle?.type === "taxi" && inPierDrop(player.x, player.y))
      hint = Math.abs(player.vehicle.speed) < 110 ? "DROP  ·  hold still" : "SLOW DOWN  ·  park on DROP";
    else if (currentJob === "radio" && radioKind === "fare" && jobProg >= 1 && inPierDrop(player.x, player.y))
      hint = player.vehicle && Math.abs(player.vehicle.speed) < 110 ? "DROP THE FARE" : "SLOW DOWN  ·  drop the fare";
    else if (currentJob === "radio" && radioKind === "fare" && jobProg === 0 && markers[0] && dist(player.x, player.y, markers[0].x, markers[0].y) < 80)
      hint = player.vehicle ? "STOP FOR THE FARE" : "GET IN A CAR";
    else if (circleRect(player.x, player.y, 20, CHOP_SHOP.x, CHOP_SHOP.y, CHOP_SHOP.w, CHOP_SHOP.h + 20))
      hint = "SPACE  fence this car";
    else if (circleRect(player.x, player.y, 20, MOTEL.x, MOTEL.y, MOTEL.w, MOTEL.h + 20)) hint = "SPACE  save at the motel";
    else if (inGaragePark(player.x, player.y))
      hint =
        player.vehicle && Math.abs(player.vehicle.speed) >= 120
          ? "SLOW DOWN  ·  PARK IN THE BAY"
          : player.wanted > 0
            ? "SLOW DOWN  ·  hide in the garage"
            : "INSIDE  ·  SPACE garage";
    else if (
      player.vehicle &&
      player.x > DOCK_RAMP.x - 80 &&
      player.x < DOCK_RAMP.x + DOCK_RAMP.w + 40 &&
      player.y > DOCK_RAMP.y - 30 &&
      player.y < DOCK_RAMP.y + DOCK_RAMP.h + 30
    )
      hint = "RAMP  ·  east, fast, and straight";
    else if (pinning) hint = player.vehicle ? "THEY'RE BOXING YOU  ·  HIT THE GAS" : "THEY'RE ON YOU  ·  RUN";
    else if (player.vehicle) hint = "E bail  ·  SHIFT slide  ·  H horn  ·  R radio";
    else if (difficulty === "beginner" && currentJob === "meet" && onClock && mack && !nearMack)
      hint = "FOLLOW THE ARROW  ·  walk to MACK at the garage";
    else hint = "";

    broadcastState();

    prevHeld = new Set(held);
  }

  function snapshot(): HudSnapshot {
    const mph = player.vehicle ? Math.abs(player.vehicle.speed) * 0.22 : 0;
    const nav = currentNav();
    const district = districtAt(player.x, player.y);
    return {
      driftCharge, boostLeft, turboMode, sillyMode, spotted,
      cash: Math.floor(player.cash),
      vehicle: player.vehicle ? player.vehicle.name : "ON FOOT",
      vehicleOwned: Boolean(player.vehicle?.owned),
      wanted: player.wanted,
      jobId: currentJob,
      jobText: jobLine(),
      toast: toastT > 0 ? toastMsg : "",
      hint,
      speed: mph,
      heat: player.heatTimer,
      heatPct: player.wanted <= 0 ? 0 : coolMeter > 0.02 && inGaragePark(player.x, player.y) ? Math.round(coolMeter * 100) : Math.round((player.heatTimer / (8 + player.wanted * 4)) * 100),
      escapeProgress: player.wanted > 0 && !spotted ? computeEscapeProgress(player.unseen, player.heatTimer, player.wanted) : 0,
      cooling: player.wanted > 0 && inGaragePark(player.x, player.y) && (!player.vehicle || Math.abs(player.vehicle.speed) < 100),
      saveNote: lastSavedAt
        ? "Saved " + new Date(lastSavedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
        : "",
      hour,
      district,
      control: controlled.size,
      controlledDistricts: [...controlled],
      dispatchFlavor:
        radioOffer === "dispatch" || (onClock && currentJob === "radio" && radioKind === "dispatch")
          ? dispatchFlavor(contract)
          : "",
      intel: controlled.has(district) ? "Your crew" :
        DISTRICTS.find(d => d.name === district)?.crew ?? "Open",
      envelopes: envelopes.filter((e) => e.taken).length,
      envelopesTotal: envelopes.length,
      radioName: radioLabel,
      paused: screen === "pause" || screen === "settings",
      screen,
      bustDetail: bustFine ? `Arrested. They kept $${bustFine}. Walk from lockup.` : "Arrested. Walk from lockup.",
      respect: player.respect,
      hasSave: hasSave(),
      ownedCount: parked.filter((p) => p.owned).length,
      shake: settings.shake,
      muted: settings.muted,
      music: settings.music,
      navDist: nav ? Math.max(0, Math.round(dist(player.x, player.y, nav.x, nav.y) / 8)) : null,
      navAngle: nav ? isoHeading(nav.x - player.x, nav.y - player.y) : 0,
      jobLabel: jobLabel(),
      onClock,
      mackNext: mackNextLine(),
      mpStatus,
      mpRoom,
      mpLastRoom: worldMp.lastRequestedRoom,
      mpHumans,
      heatTier: player.wanted,
      heatLabel: getHeatTierSpec(player.wanted, difficulty).label,
      missionTimer: onClock && currentJob === "radio" && radioClock > 0 ? Math.ceil(radioClock) : null,
      missionTier:
        onClock && currentJob === "radio" && radioKind === "time_trial" && trialRoute
          ? radioClock >= trialRoute.goldRemaining
            ? "GOLD"
            : "SILVER"
          : "",
    };
  }

  function drawFrame(now: number) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const hud = screenSize();
    const vs = viewSize();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, hud.w, hud.h);
    ctx.clip();
    ctx.scale(vs.zoom, vs.zoom);
    ctx.translate(vs.w / 2, vs.h / 2);
    ctx.transform(...ISO, 0, 0);
    ctx.translate(-camera.x + camera.shakeX, -camera.y + camera.shakeY);
    const heatSpec = getHeatTierSpec(player.wanted, difficulty);
    const state: DrawState = {
      buildings,
      parks,
      parked,
      cops,
      traffic,
      peds,
      markers,
      envelopes,
      props,
      skids,
      particles,
      player,
      camera, braking,
      hour,
      vs,
      nav: currentNav(),
      boostLeft,
      lift: air > 0 ? 16 * Math.sin(2 * Math.PI * air) : 0,
      fare: fareRiding,
      enhanced: gameStarted && screen !== "start",
      reducedMotion: isReducedMotion(),
      isTouchLayout: isTouchLayout(),
      controlled: [...controlled],
      dispatchRoute:
        radioOffer === "dispatch" || (onClock && currentJob === "radio" && radioKind === "dispatch")
          ? { from: { ...contract.from.hub, neon: contract.from.neon, crew: contract.from.crew }, to: { ...contract.to.hub, neon: contract.to.neon, crew: contract.to.crew }, kind: contract.kind }
          : null,
      hoverTile,
      tapPing: tapPing ? { x: tapPing.x, y: tapPing.y, size: tapPing.size, alpha: clamp(tapPing.ttl / 1.5, 0, 1) } : null,
      remotePlayers: worldMp.status === "online" ? worldMp.sampleRemotes(now) : [],
      courierVan:
        onClock && currentJob === "radio" && radioKind === "courier_intercept" && courierVan
          ? { vehicle: courierVan, armor: courierArmor, maxArmor: COURIER_MAX_ARMOR }
          : null,
      briefcase:
        onClock && currentJob === "radio" && radioKind === "courier_intercept" ? courierBriefcase : null,
      trialCheckpoints:
        onClock && currentJob === "radio" && radioKind === "time_trial" && trialRoute
          ? { points: trialRoute.checkpoints, index: jobProg }
          : null,
      activeRampId:
        onClock && currentJob === "radio" && radioKind === "stunt_chain" && stuntRoute[jobProg]
          ? stuntRoute[jobProg].id
          : null,
      sirenRate: heatSpec.sirenRateHz || 1,
    };
    drawWorld(ctx, state, assets, now);
    ctx.restore();
    if (player.wanted > 0 && gameStarted && !busted && screen === "play") {
      const g = ctx.createRadialGradient(hud.w / 2, hud.h / 2, hud.w * 0.35, hud.w / 2, hud.h / 2, hud.w * 0.72);
      g.addColorStop(0, "rgba(0,0,0,0)");
      const tint = spotted ? (Math.sin(now / 180) > 0 ? "255,48,70" : "54,123,255") : "218,165,87";
      g.addColorStop(1, `rgba(${tint},${0.1 + player.wanted * 0.035})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, hud.w, hud.h);
    }
    if (gameStarted && screen !== "map" && screen !== "start") {
      drawMinimap(ctx, state, hud, now);
      if (screen === "play") {
        drawPoliceChevrons(ctx, state, hud, now);
        drawHudNav(ctx, state, hud, now);
      }
    }
    if (screen === "map") drawMapOverlay(ctx, state, hud);
  }

  function frame(t: number) {
    if (!running) return;
    const dt = Math.min(0.1, (t - lastTime) / 1000);
    lastTime = t;
    acc += dt;
    while (acc >= STEP) {
      physics(STEP);
      acc -= STEP;
    }
    if (gameStarted && screen === "play") {
      tickMusic(dt);
      tickSiren(t, getHeatTierSpec(player.wanted, difficulty).sirenRateHz || 1);
      updateEngine(player.vehicle?.speed ?? 0, player.vehicle?.max ?? 1, !!player.vehicle);
    }
    drawFrame(t);
    if (t - lastHud > 80) {
      lastHud = t;
      onHud(snapshot());
    }
    raf = requestAnimationFrame(frame);
  }

  function clockIn(mode: Difficulty, fromSave = false) {
    if (!settings.muted) {
      unlockAudio();
      startEngineLoop();
    }
    setMuted(settings.muted);
    setMusicOn(settings.music);
    difficulty = mode;
    gameStarted = true;
    screen = "play";
    const saved = fromSave ? loadSave() : null;
    controlled.clear();
    for (const name of saved?.controlled ?? []) controlled.add(name);
    dispatchIndex = saved?.dispatchIndex ?? 0;
    contract = dispatchContract(dispatchIndex);
    if (saved) {
      applySave(saved);
    } else {
      onClock = true;
      heldStory = null;
      radioClock = 0;
      clearFarePed();
      armStory("meet");
    }
    snapCamera();
    const autoJoin = typeof window !== "undefined" ? parseJoinRoomParam(window.location.search) : null;
    if (autoJoin && worldMp.status === "offline") {
      worldMp.connect(autoJoin, mpName);
    }
    toast(saved ? "BACK IN THE CITY" : mode === "beginner" ? "BEGINNER" : "EXPERIENCED");
    canvas.focus({ preventScroll: true });
    onHud(snapshot());
  }

  function ownedCarCount() {
    const aliveOwned = parked.filter((p) => p.owned && p.alive && p.x > -200 && p.y > -200);
    let count = aliveOwned.length;
    if (
      player.vehicle &&
      player.vehicle.owned &&
      player.vehicle.alive &&
      player.vehicle.x > -200 &&
      player.vehicle.y > -200 &&
      !aliveOwned.includes(player.vehicle)
    ) {
      count += 1;
    }
    return count;
  }

  function buyCar(type: CarType) {
    const item = CATALOG.find((c) => c.type === type);
    if (!item) return;
    if (ownedCarCount() >= MAX_SAVED_OWNED_CARS) {
      toast("GARAGE FULL · " + MAX_SAVED_OWNED_CARS + " MAX");
      sfx("click");
      return;
    }
    if (player.cash < item.price) {
      toast("NOT ENOUGH");
      return;
    }
    addCash(-item.price);
    const spot = placeOwnedSpot(GARAGE_DROP.x + 40 + Math.random() * 120, GARAGE_DROP.y + 30);
    const v = makeCar(spot.x, spot.y, type, 0, { owned: true });
    parked.push(v);
    toast("KEYS  ·  " + v.name);
    sfx("job");
    persist();
  }

  function paintCar() {
    if (!player.vehicle) {
      toast("GET IN A CAR");
      return;
    }
    if (player.cash < 80) {
      toast("NEED $80");
      return;
    }
    addCash(-80);
    player.vehicle.color = CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)];
    toast("FRESH COAT");
    persist();
  }

  function deliverCoupe() {
    if (ownedCarCount() >= MAX_SAVED_OWNED_CARS) {
      toast("GARAGE FULL · " + MAX_SAVED_OWNED_CARS + " MAX");
      return false;
    }
    const cars = [...parked, ...traffic, ...cops].filter((v) => v.alive);
    for (let radius = 48; radius <= 400; radius += 24) {
      for (let i = 0; i < 16; i++) {
        const angle = player.angle + i * Math.PI / 8;
        const spot = {
          x: clamp(player.x + radius * Math.cos(angle), 22, WORLD.w - 22),
          y: clamp(player.y + radius * Math.sin(angle), 22, WORLD.h - 180),
        };
        if (spot.y > WORLD.h - 180) continue;
        if (resolveSolid(spot, 21)) continue;
        if (dist(player.x, player.y, spot.x, spot.y) < 42) continue;
        if (cars.some(v => dist(spot.x, spot.y, v.x, v.y) < 44)) continue;
        parked.push(makeCar(spot.x, spot.y, "sport", player.angle, { owned: true }));
        return true;
      }
    }
    const fallback = placeOwnedSpot(player.x, player.y);
    parked.push(makeCar(fallback.x, fallback.y, "sport", player.angle, { owned: true }));
    return true;
  }

  function activateCheat(id: CheatId) {
    if (!isCheatAllowedForJob(currentJob)) {
      return toast("FINISH GUIDED JOBS TO USE CODES");
    }
    switch (id) {
      case "turbo":
        turboMode = !turboMode;
        toast(turboMode ? "TURBO CHARGED · NITRO DRIFT" : "TURBO MODE OFF");
        break;
      case "cooloff":
        setWanted(0);
        cops.length = 0;
        if (player.vehicle) player.vehicle.color = "#e0b84c";
        toast("GONE COLD · FRESH COAT");
        return sfx("spray");
      case "stash":
        if (stashUses >= MAX_STASH_USES) return toast("STASH LIMIT REACHED");
        stashUses++;
        addCash(500, "+$500", "cheat");
        persist();
        return toast("MACK'S STASH · +$500");
      case "sports":
        if (sportsUses >= MAX_SPORTS_USES) return toast("DELIVERY LIMIT REACHED");
        if (!deliverCoupe()) return;
        sportsUses++;
        persist();
        toast("SPECIAL DELIVERY · SPORT");
        break;
      case "silly":
        sillyMode = !sillyMode;
        toast(sillyMode ? "DEPARTMENT OF UNHELPFUL HORNS · PRESS H" : "SILLY MODE OFF");
        return sfx("confetti");
    }
    sfx("cheat");
  }

  function onKeyDown(e: KeyboardEvent) {
    if (isEditableTarget(e.target)) return;
    const code = e.code || "";
    const arrow =
      code === "ArrowUp" ||
      code === "ArrowDown" ||
      code === "ArrowLeft" ||
      code === "ArrowRight" ||
      e.key === "ArrowUp" ||
      e.key === "ArrowDown" ||
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight" ||
      NUMPAD_MOVE.has(code);
    if (arrow || code === "Space" || e.key === " ") e.preventDefault();
    const mapped =
      code ||
      ({ ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight" }[e.key] ?? "");
    if (e.repeat) return;
    if (screen === "play") {
      cheatBuf.push(code);
      if (cheatBuf.length > 12) cheatBuf.shift();
      const cheat = matchCheatSequence(cheatBuf);
      if (cheat) {
        cheatBuf.length = 0;
        activateCheat(cheat);
        return;
      }
      if (code === "KeyH") edgeHorn = true;
      if (code === "Digit0" || code === "Numpad0") userZoom = 1;
    } else cheatBuf.length = 0;
    if (mapped) held.add(mapped);
    if (code === "KeyE") edgeJack = true;
    if (code === "Space" || code === "NumpadEnter") edgeAct = true;
  }
  function onKeyUp(e: KeyboardEvent) {
    if (isEditableTarget(e.target)) return;
    held.delete(e.code);
    if (e.key === "ArrowUp") held.delete("ArrowUp");
    if (e.key === "ArrowDown") held.delete("ArrowDown");
    if (e.key === "ArrowLeft") held.delete("ArrowLeft");
    if (e.key === "ArrowRight") held.delete("ArrowRight");
  }
  function onBlur() {
    cheatBuf.length = 0;
    held.clear();
    virtualHeld.clear();
  }

  const onResize = () => resize();
  let pointerDownPos: { id: number; x: number; y: number } | null = null;

  function canvasCssPoint(e: { clientX: number; clientY: number }) {
    const rect = canvas.getBoundingClientRect();
    const s = screenSize();
    const scaleX = rect.width > 0 ? s.w / rect.width : 1;
    const scaleY = rect.height > 0 ? s.h / rect.height : 1;
    return {
      sx: (e.clientX - rect.left) * scaleX,
      sy: (e.clientY - rect.top) * scaleY,
      sw: s.w,
      sh: s.h,
    };
  }

  const onCanvasPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    canvas.focus({ preventScroll: true });
    pointerDownPos = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };

  const onCanvasPointerMove = (e: PointerEvent) => {
    if (!gameStarted || screen !== "play" || e.pointerType === "touch") {
      hoverTile = null;
      return;
    }
    const pt = canvasCssPoint(e);
    const tile = screenToIsoTile(pt.sx, pt.sy, camera, pt.sw, pt.sh, camera.zoom, ISO_TILE, WORLD.w, WORLD.h);
    hoverTile = { x: tile.x, y: tile.y, size: ISO_TILE };
  };

  const onCanvasPointerLeave = () => {
    hoverTile = null;
  };

  const onCanvasPointerUp = (e: PointerEvent) => {
    if (!pointerDownPos || pointerDownPos.id !== e.pointerId) return;
    const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    pointerDownPos = null;
    if (moved > 10 || !gameStarted || screen !== "play" || busted) return;

    const pt = canvasCssPoint(e);
    const candidates: IsoPickCandidate<() => void>[] = [];
    const mack = peds.find((p) => p.kind === "mack");
    if (mack && (dist(player.x, player.y, mack.x, mack.y) < 58 || (onClock && currentJob === "meet" && inGaragePark(player.x, player.y)))) {
      candidates.push({ x: mack.x, y: mack.y, z: 10, radius: 34, item: () => talkMack() });
    }
    if (!player.vehicle) {
      for (const v of parked) {
        if (v.taken || v.cop) continue;
        if (dist(player.x, player.y, v.x, v.y) <= 110) {
          candidates.push({ x: v.x, y: v.y, z: 6, radius: 32, item: () => enterCar(v) });
        }
      }
    }
    for (const s of shops) {
      const door = doorOf(s.b);
      if (dist(player.x, player.y, door.x, door.y) < 52) {
        candidates.push({ x: door.x, y: door.y, z: 10, radius: 32, item: () => robShop(s) });
      }
    }
    const picked = pickIsoTarget(pt.sx, pt.sy, camera, pt.sw, pt.sh, camera.zoom, candidates, 32);
    if (picked) {
      walkTarget = null;
      picked.item();
      return;
    }

    const tile = screenToIsoTile(pt.sx, pt.sy, camera, pt.sw, pt.sh, camera.zoom, ISO_TILE, WORLD.w, WORLD.h);
    tapPing = { x: tile.x, y: tile.y, size: ISO_TILE, ttl: 1.5 };
    if (!player.vehicle) {
      walkTarget = { x: tile.cx, y: tile.cy };
    }
  };

  const onCanvasWheel = (e: WheelEvent) => {
    if (!gameStarted || screen !== "play") return;
    e.preventDefault();
    userZoom = clamp(userZoom - Math.sign(e.deltaY) * 0.08, 0.75, 1.4);
  };

  const onVisibilityChange = () => {
    if (document.hidden && gameStarted) {
      persist();
      mpPresence.markAway(worldMp);
    } else if (!document.hidden && !settings.muted) resumeAudio();
    if (document.hidden) {
      held.clear();
      virtualHeld.clear();
      walkTarget = null;
      hoverTile = null;
    }
  };

  const uninstallAudioUnlock = installAudioUnlock(
    () => gameStarted && !settings.muted,
    () => startEngineLoop(),
  );

  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "Ridge City");
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", onBlur);
  window.addEventListener("resize", onResize);
  canvas.addEventListener("pointerdown", onCanvasPointerDown);
  canvas.addEventListener("pointermove", onCanvasPointerMove);
  canvas.addEventListener("pointerleave", onCanvasPointerLeave);
  canvas.addEventListener("pointerup", onCanvasPointerUp);
  canvas.addEventListener("wheel", onCanvasWheel, { passive: false });
  document.addEventListener("visibilitychange", onVisibilityChange);

  resize();
  spawnTraffic();
  const assets = loadAssets(ctx);

  // Dev/media-capture hooks only. Vite DCE strips this from production builds.
  // media/capture.mjs expects them on `npm run dev` (or any non-production build).
  if (import.meta.env.DEV) {
    window.__controlsTest = {
      getYaw: () => -player.angle,
      getSpeed: () =>
        player.vehicle ? Math.abs(player.vehicle.speed) : anyHeld(MOVE_UP) ? WALK : 0,
      setSteer: (v) => {
        injectSteer = v;
      },
      setKeys: (codes) => {
        injectKeys = new Set(codes);
        if (codes.length === 0) {
          injectKeys = null;
          injectSteer = null;
        }
      },
    };
    window.__ridgeCity = {
      getState: snapshot,
      jack: () => {
        edgeJack = true;
      },
      act: () => {
        edgeAct = true;
      },
      warp: (x: number, y: number, angle?: number) => {
        player.x = x;
        player.y = y;
        if (angle != null) player.angle = angle;
        if (player.vehicle) {
          player.vehicle.x = x;
          player.vehicle.y = y;
          if (angle != null) player.vehicle.angle = angle;
        }
      },
      startTaxiDrop: () => {
        currentJob = "taxi";
        jobProg = 1;
        const drop = pierDropPoint();
        markers.length = 0;
        markers.push({ x: drop.x, y: drop.y, kind: "drop" });
      },
      forceRadio: (kind: RadioKind) => {
        onClock = false;
        radioOffer = kind;
        radioPay = radioPrice(kind);
        if (kind !== "fare") clearFarePed();
        fillRadioMarkers(kind);
      },
      setWanted,
      placeCop: () => {
        ensureCops();
        let c = cops.find((v) => v.alive);
        if (!c) {
          spawnCop();
          c = cops[cops.length - 1];
        }
        if (!c) return;
        c.alive = true;
        c.x = player.x + 8;
        c.y = player.y;
        c.speed = 20;
        c.pin = 0;
      },
      hold,
    };
  }

  raf = requestAnimationFrame(frame);

  const api = {
    startDispatch: () => {
      clockIn("beginner");
      const car = makeCar(2848, 2848, "coupe", Math.PI, { color: "#ff6538" });
      car.taken = true;
      parked.push(car);
      Object.assign(player, { x: car.x, y: car.y, vehicle: car, angle: car.angle });
      snapCamera();
      beginRadioOffer(true);
      acceptRadio();
      onHud(snapshot());
    },
    start: (mode: Difficulty) => clockIn(mode, false),
    continue: () => clockIn(loadSave()?.difficulty ?? "beginner", true),
    respawn,
    pause: () => {
      if (screen === "pause" || screen === "settings") screen = gameStarted ? "play" : "start";
      else if (screen === "play") {
        screen = "pause";
        mpPresence.markAway(worldMp);
      }
      onHud(snapshot());
    },
    openSettings: () => {
      if (screen === "settings" || screen === "pause") screen = gameStarted ? "play" : "start";
      else if (screen === "start") screen = "settings";
      else if (screen === "play") {
        screen = "pause";
        mpPresence.markAway(worldMp);
      }
      onHud(snapshot());
    },
    closeOverlay: () => {
      if (screen === "map" || screen === "garage" || screen === "pause" || screen === "settings")
        screen = gameStarted ? "play" : "start";
      onHud(snapshot());
    },
    buyCar,
    paintCar,
    saveGame: () => {
      if (!gameStarted) return;
      persist();
      toast("GAME SAVED");
      onHud(snapshot());
    },
    setStick: (dx: number, dy: number, active: boolean) => {
      stick.dx = dx;
      stick.dy = dy;
      stick.active = active;
    },
    hold,
    jack: () => {
      edgeJack = true;
    },
    act: () => {
      edgeAct = true;
    },
    toggleMap: () => {
      edgeMap = true;
    },
    horn: () => {
      edgeHorn = true;
    },
    mpConnect: (roomCode = "PUBLIC", name = mpName) => {
      mpName = sanitizeHandle(name, "Driver");
      mpPresence.reset();
      worldMp.connect(roomCode, mpName);
      onHud(snapshot());
    },
    mpReconnect: () => {
      mpPresence.reset();
      worldMp.reconnect();
      onHud(snapshot());
    },
    mpDisconnect: () => {
      mpPresence.reset();
      worldMp.disconnect();
      onHud(snapshot());
    },
    mpNotifyCopy: (code: string) => {
      toast(`INVITE COPIED · ${code}`);
      onHud(snapshot());
    },
    setShake: (v: boolean) => {
      settings.shake = v;
      writeSettings(settings);
    },
    setMuted: (v: boolean) => {
      settings.muted = v;
      if (!v) {
        unlockAudio();
        startEngineLoop();
      }
      setMuted(v);
      setMusicOn(settings.music);
      writeSettings(settings);
      onHud(snapshot());
    },
    setMusic: (v: boolean) => {
      settings.music = v;
      if (v && !settings.muted) {
        unlockAudio();
        startEngineLoop();
      }
      setMusicOn(v);
      writeSettings(settings);
      onHud(snapshot());
    },
    catalog: CATALOG,
    carStats,
    snapshot,
    destroy() {
      running = false;
      window.clearTimeout(jackTimer);
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("resize", onResize);
      canvas.removeEventListener("pointerdown", onCanvasPointerDown);
      canvas.removeEventListener("pointermove", onCanvasPointerMove);
      canvas.removeEventListener("pointerleave", onCanvasPointerLeave);
      canvas.removeEventListener("pointerup", onCanvasPointerUp);
      canvas.removeEventListener("wheel", onCanvasWheel);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      uninstallAudioUnlock();
      worldMp.disconnect();
      destroyAudio();
      if (import.meta.env.DEV) {
        delete window.__controlsTest;
        delete window.__ridgeCity;
      }
    },
  };

  if (import.meta.env.DEV) {
    const qa = new URLSearchParams(window.location.search);
    if (qa.get("qa") === "1") clockIn("beginner", false);
  }

  onHud(snapshot());
  return api;
}

export type GameApi = ReturnType<typeof createGame>;
