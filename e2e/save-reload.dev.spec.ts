import { expect, test } from "./fixtures";

/**
 * Regression tests for save/reload invariants (#32 rounds 3 & 4, #33):
 * 1. Owned cars (bought or delivered via BOLT) survive save & reload without
 *    vanishing or duplicating when driven.
 * 2. A cheat autosave taken during a transient radio gig (or loading a legacy
 *    save with jobId "radio") persists normalized job/cash/stashUses immediately
 *    and never leaves the player stuck in a radio job with missing radioKind.
 * 3. Hiding or reloading the page on the title screen before pressing Continue
 *    never wipes an existing save.
 * 4. Pressing Continue on a damaged save (wrong-typed / null fields such as
 *    envelopes: null) never throws.
 */

async function seedSave(page: import("@playwright/test").Page, save: Record<string, unknown>) {
  await page.addInitScript((blob) => {
    if (!sessionStorage.getItem("__seeded_once")) {
      sessionStorage.setItem("__seeded_once", "1");
      localStorage.setItem("ridgecity-save-v1", JSON.stringify(blob));
    }
  }, save);
}

async function loadFromSave(page: import("@playwright/test").Page, save: Record<string, unknown>) {
  await seedSave(page, save);
  await page.goto("/", { waitUntil: "load" });
  await page.waitForTimeout(120);
  await page.getByRole("button", { name: /^Continue/ }).click();
  await expect.poll(() => page.evaluate(() => typeof window.__ridgeCity?.getState)).toBe("function");
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().screen)).toBe("play");
}

async function typeCode(page: import("@playwright/test").Page, word: string) {
  for (const ch of word) {
    await page.keyboard.press(`Key${ch}`);
    await page.waitForTimeout(25);
  }
}

test("BOLT delivered car survives driving, save, and reload with ride.owned persisted (#33, #34)", async ({ page }) => {
  await loadFromSave(page, {
    version: 2,
    cash: 1000,
    jobId: "boost2",
    jobProg: 0,
    wanted: 0,
    x: 2040,
    y: 1280,
    respect: 1,
    envelopes: [],
    owned: [],
    difficulty: "beginner",
    hour: 12,
    onClock: false,
    sportsUses: 0,
    stashUses: 0,
  });

  await typeCode(page, "BOLT");
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().ownedCount)).toBe(1);

  // Jack the delivered owned car and drive it briefly
  await page.evaluate(() => window.__ridgeCity!.jack());
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().vehicle)).toBe("SPORT");
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().vehicleOwned)).toBe(true);

  await page.keyboard.down("KeyW");
  await page.waitForTimeout(250);
  await page.keyboard.up("KeyW");

  // Trigger a persist via STASH (post-guided job) and verify ride.owned is saved without duplicating owned[]
  await typeCode(page, "STASH");
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().cash)).toBe(1500);

  const savedWhileDriving = await page.evaluate(() => {
    const raw = localStorage.getItem("ridgecity-save-v1");
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  });
  expect(savedWhileDriving).not.toBeNull();
  expect((savedWhileDriving!.ride as Record<string, unknown> | null)?.owned).toBe(true);
  expect(savedWhileDriving!.owned).toEqual([]);

  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(120);
  await page.getByRole("button", { name: /^Continue/ }).click();
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().screen)).toBe("play");

  const state = await page.evaluate(() => window.__ridgeCity!.getState());
  expect(state.vehicle).toBe("SPORT");
  expect(state.vehicleOwned).toBe(true);
  expect(state.ownedCount).toBe(1);

  // Bail out of the restored owned car and verify it remains owned in parked
  await page.evaluate(() => window.__ridgeCity!.jack());
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().vehicle)).toBe("ON FOOT");
  const afterBail = await page.evaluate(() => window.__ridgeCity!.getState());
  expect(afterBail.vehicleOwned).toBe(false);
  expect(afterBail.ownedCount).toBe(1);
});

test("fencing an owned car removes it from owned and legacy (-400,-400) entries stay dropped (#34)", async ({ page }) => {
  await loadFromSave(page, {
    version: 2,
    cash: 500,
    jobId: "boost2",
    jobProg: 0,
    wanted: 0,
    x: 4120,
    y: 1246,
    respect: 2,
    envelopes: [],
    owned: [
      { type: "sport", color: "#d44b3e", x: -400, y: -400 },
      { type: "sedan", color: "#2c4a7a", x: 1920, y: 1280 },
      { type: "sedan", color: "#2c4a7a", x: 1920, y: 1280 },
    ],
    ride: { type: "compact", color: "#8a2d2d", angle: 0, owned: true },
    difficulty: "beginner",
    hour: 12,
    onClock: false,
  });

  // (-400,-400) fenced car dropped + duplicate sedan deduped + driven compact = 2 owned cars
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().ownedCount)).toBe(2);
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().vehicleOwned)).toBe(true);

  // Fence the driven owned compact at Chop Shop (4020, 1080, 200x150)
  await page.evaluate(() => {
    window.__ridgeCity!.warp!(4120, 1240);
    window.__ridgeCity!.act();
  });

  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().vehicle)).toBe("ON FOOT");
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().ownedCount)).toBe(1);

  const savedAfterFence = await page.evaluate(() => {
    const raw = localStorage.getItem("ridgecity-save-v1");
    return raw ? (JSON.parse(raw) as { owned?: unknown[]; ride?: unknown }) : null;
  });
  expect(savedAfterFence?.ride).toBeNull();
  expect(savedAfterFence?.owned).toHaveLength(1);

  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(120);
  await page.getByRole("button", { name: /^Continue/ }).click();
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().screen)).toBe("play");

  const reloaded = await page.evaluate(() => window.__ridgeCity!.getState());
  expect(reloaded.ownedCount).toBe(1);
});

test("old radio save without heldJob recovers story progression instead of bricking as done (#34)", async ({ page }) => {
  await loadFromSave(page, {
    version: 2,
    cash: 600,
    jobId: "radio",
    jobProg: 0,
    wanted: 0,
    x: 2920,
    y: 2690,
    respect: 2,
    envelopes: [],
    owned: [],
    difficulty: "beginner",
    hour: 12,
    onClock: true,
  });

  const state = await page.evaluate(() => window.__ridgeCity!.getState());
  expect(state.jobId).toBe("boost2");
  expect(state.onClock).toBe(false);
  expect(state.jobLabel).toBe("FREE");

  // Talk to Mack to verify story progression still starts
  await page.evaluate(() => window.__ridgeCity!.act());
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().onClock)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().jobId)).toBe("boost2");
});

test("cheat autosave during a radio sprint and legacy radio save never strand the player on reload", async ({ page }) => {
  // 1) Legacy/raw save taken while on a radio job with heldJob="shop2"
  await loadFromSave(page, {
    version: 2,
    cash: 500,
    jobId: "radio",
    jobProg: 0,
    wanted: 0,
    x: 1900,
    y: 1280,
    respect: 1,
    envelopes: [],
    owned: [],
    difficulty: "beginner",
    hour: 12,
    onClock: true,
    heldJob: "shop2",
    stashUses: 0,
  });

  const legacyState = await page.evaluate(() => window.__ridgeCity!.getState());
  expect(legacyState.jobId).toBe("shop2");
  expect(legacyState.onClock).toBe(false);
  expect(legacyState.jobLabel).toBe("FREE");

  // 2) Live flow: accept a radio sprint, trigger cheat autosave (STASH), assert stored blob BEFORE reload
  await page.evaluate(() => {
    window.__ridgeCity!.forceRadio!("sprint");
    window.__ridgeCity!.act();
  });
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().jobId)).toBe("radio");
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().onClock)).toBe(true);

  await typeCode(page, "STASH");
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().cash)).toBe(1000);

  const storedAfterStash = await page.evaluate(() => {
    const raw = localStorage.getItem("ridgecity-save-v1");
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  });
  expect(storedAfterStash).not.toBeNull();
  expect(storedAfterStash!.jobId).toBe("shop2");
  expect(storedAfterStash!.onClock).toBe(false);
  expect(storedAfterStash!.cash).toBe(1000);
  expect(storedAfterStash!.stashUses).toBe(1);

  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(120);
  await page.getByRole("button", { name: /^Continue/ }).click();
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().screen)).toBe("play");

  const reloaded = await page.evaluate(() => window.__ridgeCity!.getState());
  expect(reloaded.jobId).toBe("shop2");
  expect(reloaded.onClock).toBe(false);
  expect(reloaded.jobLabel).toBe("FREE");
  expect(reloaded.cash).toBe(1000);
});

test("hiding the tab or reloading on the title screen before Continue does not wipe the save", async ({ page }) => {
  const initialSave = {
    version: 2,
    cash: 4321,
    jobId: "boost2",
    jobProg: 1,
    wanted: 0,
    x: 1900,
    y: 1280,
    respect: 3,
    envelopes: [true, false],
    owned: [{ type: "sport", color: "#d44b3e", x: 1920, y: 1280 }],
    difficulty: "beginner",
    hour: 14,
    onClock: false,
    savedAt: 1700000000000,
    stashUses: 1,
    sportsUses: 1,
  };
  await seedSave(page, initialSave);
  await page.goto("/", { waitUntil: "load" });
  await page.waitForTimeout(120);

  // Hide the tab on the title screen WITHOUT pressing Continue.
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });

  const afterHide = await page.evaluate(() => localStorage.getItem("ridgecity-save-v1"));
  expect(afterHide ? JSON.parse(afterHide) : null).toEqual(initialSave);

  // Also reload the page WITHOUT pressing Continue.
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(120);

  const afterReload = await page.evaluate(() => localStorage.getItem("ridgecity-save-v1"));
  expect(afterReload ? JSON.parse(afterReload) : null).toEqual(initialSave);

  // Now Continue and confirm the saved progress loads intact.
  await page.getByRole("button", { name: /^Continue/ }).click();
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().screen)).toBe("play");
  const state = await page.evaluate(() => window.__ridgeCity!.getState());
  expect(state.cash).toBe(4321);
  expect(state.jobId).toBe("boost2");
  expect(state.ownedCount).toBe(1);
});

test("Continue on a damaged save with null and wrong-typed fields does not throw", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await seedSave(page, {
    version: 2,
    cash: "broken",
    jobId: 999,
    jobProg: "bad",
    wanted: null,
    x: null,
    y: {},
    respect: [],
    envelopes: null,
    owned: "not-an-array",
    difficulty: 42,
    hour: "noon",
    onClock: "yes",
    savedAt: "yesterday",
    heldJob: 123,
    ride: "not-an-object",
    peakWanted: "high",
    stashUses: null,
    sportsUses: {},
  });

  await page.goto("/", { waitUntil: "load" });
  await page.waitForTimeout(120);
  await page.getByRole("button", { name: /^Continue/ }).click();
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().screen)).toBe("play");

  expect(pageErrors).toEqual([]);
  const state = await page.evaluate(() => window.__ridgeCity!.getState());
  expect(state.cash).toBe(0);
  expect(state.jobId).toBe("meet");
  expect(state.ownedCount).toBe(0);
});
