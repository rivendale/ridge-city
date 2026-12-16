import { expect, test } from "./fixtures";

test("production build ignores ?qa=1 so title screen stays up and stored save is unchanged", async ({ page }) => {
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

  await page.addInitScript((blob) => {
    if (!sessionStorage.getItem("__seeded_once")) {
      sessionStorage.setItem("__seeded_once", "1");
      localStorage.setItem("ridgecity-save-v1", JSON.stringify(blob));
    }
  }, initialSave);

  await page.goto("/?qa=1", { waitUntil: "load" });
  await page.waitForTimeout(150);

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });

  await expect(page.getByRole("button", { name: /^Continue/ })).toBeVisible();

  const stored = await page.evaluate(() => localStorage.getItem("ridgecity-save-v1"));
  expect(stored ? JSON.parse(stored) : null).toEqual(initialSave);
});
