import { expect, test } from "./fixtures";

/**
 * A hard ram into a police car used to add a wanted star every frame the
 * player stayed close and fast, so one crash could jump from 1 to 5 stars.
 * Each police car may now add at most one star per second.
 *
 * Runs against the Vite dev server (project "dev-hooks"), because the
 * window.__ridgeCity test hooks only exist in DEV builds.
 */
// Sport parked away from Mack's garage, facing +x (even spawn index).
const SPORT = { x: 1900, y: 1280, angle: 0 };

async function startBeginner(page: import("@playwright/test").Page) {
  await page.goto("/", { waitUntil: "load" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "load" });
  // Ridge City: wait at least 100 ms after clearing storage before reading the HUD.
  await page.waitForTimeout(120);
  await page.getByRole("button", { name: "Beginner", exact: true }).click();
  await expect.poll(() => page.evaluate(() => typeof window.__ridgeCity?.warp)).toBe("function");
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().screen)).toBe("play");
}

test("a hard crash into one police car adds at most one wanted star per second", async ({ page }) => {
  await startBeginner(page);

  await page.evaluate(({ x, y, angle }) => {
    window.__ridgeCity!.warp!(x, y, angle);
    window.__ridgeCity!.jack();
  }, SPORT);
  await page.waitForTimeout(120);
  await expect.poll(() => page.evaluate(() => window.__ridgeCity!.getState().vehicle)).not.toBe("ON FOOT");

  await page.evaluate(() => window.__ridgeCity!.hold!("KeyW", true));
  await expect.poll(() => page.evaluate(() => window.__controlsTest!.getSpeed())).toBeGreaterThan(130);

  await page.evaluate(() => {
    window.__ridgeCity!.setWanted!(1);
    window.__ridgeCity!.placeCop!();
  });

  const samples: number[] = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 500) {
    samples.push(await page.evaluate(() => window.__ridgeCity!.getState().wanted));
    await page.waitForTimeout(16);
  }

  expect(samples.length).toBeGreaterThan(5);
  expect(Math.max(...samples)).toBe(2);
  expect(samples.some((n) => n >= 2)).toBe(true);
});
