import { expect, test } from "./fixtures";

/**
 * Regression tests for save/reload invariants (#32 round 3 & #33):
 * 1. Owned cars (bought or delivered via BOLT) survive save & reload without
 *    vanishing or duplicating when driven.
 * 2. A cheat autosave taken during a transient radio gig (or loading a legacy
 *    save with jobId "radio") never leaves the player stuck in a radio job
 *    with missing radioKind on reload.
 */

async function loadFromSave(page: import("@playwright/test").Page, save: Record<string, unknown>) {
  await page.addInitScript((blob) => {
    if (!sessionStorage.getItem("__seeded_once")) {
      sessionStorage.setItem("__seeded_once", "1");
      localStorage.setItem("ridgecity-save-v1", JSON.stringify(blob));
    }
  }, save);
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

test("BOLT delivered car survives save and reload without losing the owned car (#33)", async ({ page }) => {
  await loadFromSave(page, {
    version: 2,
    cash: 1000,
    jobId: "boost2",
    jobProg: 0,
    wanted: 0,
    x: 1900,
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

  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(120);
  await page.getByRole("button", { name: /^Continue/ }).click();
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().screen)).toBe("play");

  const state = await page.evaluate(() => window.__ridgeCity!.getState());
  expect(state.ownedCount).toBe(1);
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
  });

  const legacyState = await page.evaluate(() => window.__ridgeCity!.getState());
  expect(legacyState.jobId).toBe("shop2");
  expect(legacyState.onClock).toBe(false);
  expect(legacyState.jobLabel).toBe("FREE");

  // 2) Live flow: accept a radio sprint, trigger cheat autosave (STASH), reload, Continue
  await page.evaluate(() => {
    window.__ridgeCity!.forceRadio!("sprint");
    window.__ridgeCity!.act();
  });
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().jobId)).toBe("radio");
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().onClock)).toBe(true);

  await typeCode(page, "STASH");
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().cash)).toBeGreaterThanOrEqual(1000);

  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(120);
  await page.getByRole("button", { name: /^Continue/ }).click();
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().screen)).toBe("play");

  const reloaded = await page.evaluate(() => window.__ridgeCity!.getState());
  expect(reloaded.jobId).toBe("shop2");
  expect(reloaded.onClock).toBe(false);
  expect(reloaded.jobLabel).toBe("FREE");
});
