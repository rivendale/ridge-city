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
