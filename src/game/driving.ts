import type { Difficulty } from "./types";

export const DRIFT_READY = 0.45;
export const BOOST_DURATION_NORMAL = 0.85;
export const BOOST_DURATION_TURBO = 1.15;

export function canChargeDrift(sliding: boolean, speed: number, steerAbs: number) {
  return sliding && speed > 125 && steerAbs > 0.25;
}

// Sliding means the handbrake is held. Straightening the wheels stops
// charging without spending a charge before the driver releases it.
export function stepDriftCharge(
  charge: number, sliding: boolean, speed: number, steerAbs: number, dt: number, turboCheat: boolean,
) {
  const boostTriggered = !sliding && charge >= DRIFT_READY;
  if (!sliding) charge = 0;
  else if (canChargeDrift(sliding, speed, steerAbs)) charge += dt * (turboCheat ? 1.6 : 1) / 0.9;
  return {
    charge: Math.max(0, Math.min(1, charge)),
    boostTriggered,
    boostDuration: boostTriggered ? (turboCheat ? BOOST_DURATION_TURBO : BOOST_DURATION_NORMAL) : 0,
  };
}

export function computeNearMissBonus(distPx: number, playerSpeed: number, cooldown: number): boolean {
  return distPx >= 29 && distPx < 42 && Math.abs(playerSpeed) > 180 && cooldown <= 0;
}

// Street-pursuit escape payout applies only when cooling the last star from a >=2-star chase outside the garage lot.
export function shouldAwardEscape(wantedBefore: number, peakWanted: number, fromGarage: boolean): boolean {
  return !fromGarage && wantedBefore === 1 && peakWanted >= 2;
}

export type DriftMeterState = "DRIFT" | "RELEASE!" | "BOOST";

/** Normalize drift charge against DRIFT_READY or boost remaining against boost duration. */
export function computeDriftMeterFill(driftCharge: number, boostLeft: number, turboMode: boolean): number {
  if (boostLeft > 0) {
    const dur = turboMode ? BOOST_DURATION_TURBO : BOOST_DURATION_NORMAL;
    return Math.max(0, Math.min(1, boostLeft / dur));
  }
  return Math.max(0, Math.min(1, driftCharge / DRIFT_READY));
}

/** Return the 3-state HUD label for drifting and boosting. */
export function computeDriftMeterState(driftCharge: number, boostLeft: number): DriftMeterState {
  if (boostLeft > 0) return "BOOST";
  if (driftCharge >= DRIFT_READY) return "RELEASE!";
  return "DRIFT";
}

export interface HeatTierSpec {
  tier: number;
  label: string;
  copsNeeded: number;
  interceptors: number;
  roadblocks: number;
  sirenRateHz: number;
  speedBonus: number;
  accBonus: number;
  turnBonus: number;
  flankChance: number;
}

/**
 * Escalating Heat-Tier patrol behavior:
 * - Heat 1: 1 local cruiser
 * - Heat 2: 2 interceptors + faster siren response
 * - Heat 3+: roadblock cones/barriers + high-speed interceptor + escalated payoff
 */
export function getHeatTierSpec(wanted: number, difficulty: Difficulty): HeatTierSpec {
  const level = Math.max(0, Math.min(5, Math.floor(wanted)));
  const easy = difficulty === "beginner";
  if (level <= 0) {
    return {
      tier: 0,
      label: "",
      copsNeeded: 0,
      interceptors: 0,
      roadblocks: 0,
      sirenRateHz: 0,
      speedBonus: 0,
      accBonus: 0,
      turnBonus: 0,
      flankChance: 0,
    };
  }
  if (level === 1) {
    return {
      tier: 1,
      label: "LOCAL CRUISER",
      copsNeeded: 1,
      interceptors: 0,
      roadblocks: 0,
      sirenRateHz: 1.0,
      speedBonus: easy ? 10 : 18,
      accBonus: 0,
      turnBonus: 0,
      flankChance: 0,
    };
  }
  if (level === 2) {
    return {
      tier: 2,
      label: "TWIN INTERCEPTORS",
      copsNeeded: 2,
      interceptors: 2,
      roadblocks: 0,
      sirenRateHz: 1.35,
      speedBonus: easy ? 22 : 40,
      accBonus: easy ? 22 : 34,
      turnBonus: 0.18,
      flankChance: 0.25,
    };
  }
  const copsNeeded = easy
    ? level >= 5
      ? 4
      : 3
    : level >= 5
      ? 7
      : level === 4
        ? 5
        : 4;
  return {
    tier: level,
    label: level >= 5 ? "CITYWIDE LOCKDOWN" : "ROADBLOCK + INTERCEPTOR",
    copsNeeded,
    interceptors: Math.min(copsNeeded, level - 1),
    roadblocks: level >= 5 ? (easy ? 2 : 3) : easy ? 1 : 2,
    sirenRateHz: 1.65 + (level - 3) * 0.15,
    speedBonus: (easy ? 58 : 82) + (level - 3) * (easy ? 10 : 18),
    accBonus: (easy ? 40 : 56) + (level - 3) * 12,
    turnBonus: 0.3,
    flankChance: 0.45,
  };
}

export function releaseHeldKey(held: Set<string>, code: string, key?: string): void {
  held.delete(code);
  if (key === "ArrowUp") held.delete("ArrowUp");
  if (key === "ArrowDown") held.delete("ArrowDown");
  if (key === "ArrowLeft") held.delete("ArrowLeft");
  if (key === "ArrowRight") held.delete("ArrowRight");
}

/** Final patrol cruiser/interceptor top speed matching or exceeding main across Heat 1-5. */
export function computeCopMaxSpeed(
  wanted: number,
  difficulty: Difficulty,
  isInterceptor = false,
): number {
  const easy = difficulty === "beginner";
  const baseMax = easy ? 128 : 186;
  const spec = getHeatTierSpec(wanted, difficulty);
  return baseMax + spec.speedBonus + (isInterceptor ? (easy ? 12 : 18) : 0);
}

/** Escalated clean-shake street escape payout by peak wanted tier. */
export function computeStreetEscapePayout(peakWanted: number): number {
  const tier = Math.max(0, Math.floor(peakWanted));
  if (tier < 2) return 0;
  if (tier === 2) return 75;
  if (tier === 3) return 180;
  if (tier === 4) return 260;
  return 350;
}

export const PAY_SPRAY_COST = 150;

/** Pay 'n' Spray outcome: Heat 3+ clean shake yields a net cash & respect reward payoff. */
export function computePaySprayOutcome(wanted: number, cash: number): {
  ok: boolean;
  cost: number;
  reward: number;
  net: number;
  respectGain: number;
} {
  if (cash < PAY_SPRAY_COST) {
    return { ok: false, cost: PAY_SPRAY_COST, reward: 0, net: 0, respectGain: 0 };
  }
  const tier = Math.max(0, Math.floor(wanted));
  const reward = tier >= 5 ? 360 : tier === 4 ? 290 : tier === 3 ? 225 : 0;
  const respectGain = tier >= 4 ? 2 : tier === 3 ? 1 : 0;
  return {
    ok: true,
    cost: PAY_SPRAY_COST,
    reward,
    net: reward - PAY_SPRAY_COST,
    respectGain,
  };
}
