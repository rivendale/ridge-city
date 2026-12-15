export const DRIFT_READY = 0.45;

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
    boostDuration: boostTriggered ? (turboCheat ? 1.15 : 0.85) : 0,
  };
}

export function computeNearMissBonus(distPx: number, playerSpeed: number, cooldown: number): boolean {
  return distPx >= 29 && distPx < 42 && Math.abs(playerSpeed) > 180 && cooldown <= 0;
}

// Street-pursuit escape payout applies only when cooling the last star from a >=2-star chase outside the garage lot.
export function shouldAwardEscape(wantedBefore: number, peakWanted: number, fromGarage: boolean): boolean {
  return !fromGarage && wantedBefore === 1 && peakWanted >= 2;
}
