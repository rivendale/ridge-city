import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  configureAudioSession,
  destroyAudio,
  getAudioDiagnostics,
  installAudioUnlock,
  resumeAudio,
  setMuted,
  unlockAudio,
} from "../src/game/audio.ts";
import { computeRadarCenter, readSafeAreaInsets } from "../src/game/safeArea.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("mobile phone polish pass", () => {
  it("configures viewport-fit=cover in index.html", () => {
    const html = readFileSync(join(root, "index.html"), "utf8");
    assert.match(
      html,
      /<meta\s+name="viewport"\s+content="[^"]*viewport-fit=cover[^"]*"\s*\/>/i,
    );
  });

  it("uses 100dvh with 100% fallback on root containers and combined min() on start card", () => {
    const css = readFileSync(join(root, "src/styles.css"), "utf8");
    assert.match(css, /#root,\s*\n\s*#app\s*\{[^}]*height:\s*100%;\s*\n\s*height:\s*100dvh;/);
    assert.match(css, /\.game-root\s*\{[^}]*height:\s*100%;\s*\n\s*height:\s*100dvh;/);
    assert.match(
      css,
      /\.start-card\s*\{[^}]*max-height:\s*min\(100%,\s*92vh,\s*720px\);\s*\n\s*max-height:\s*min\(100%,\s*92dvh,\s*720px\);/,
    );
    assert.doesNotMatch(css, /max-height:\s*min\(100%,\s*720px\);/);
  });

  it("disables all backdrop-filter blurs on coarse pointer / mobile viewports with dark fallbacks", () => {
    const css = readFileSync(join(root, "src/styles.css"), "utf8");
    // Verify every blurred overlay/HUD selector has an explicit coarse-pointer override
    const coarseMatch = css.match(
      /@media\s*\(max-width:\s*820px\),\s*\(pointer:\s*coarse\)\s*\{[\s\S]*?\.mp-pill,\s*\n\s*\.hud-chip,\s*\n\s*\.hud-mission\s*\{([^}]*)\}[\s\S]*?\.overlay\.start\s+\.start-card\s*\{([^}]*)\}/,
    );
    assert.ok(coarseMatch, "Expected coarse-pointer / mobile backdrop-filter override block");
    for (const block of [coarseMatch[1], coarseMatch[2]]) {
      assert.match(block, /-webkit-backdrop-filter:\s*none;/);
      assert.match(block, /backdrop-filter:\s*none;/);
      assert.match(block, /background:\s*rgba\(/);
    }
    // Ensure no un-overridden backdrop-filter: blur(...) selectors exist outside those 4 selectors
    const blurBlocks = [...css.matchAll(/([^{}]+)\{[^}]*backdrop-filter:\s*blur\([^)]+\)/g)].map(
      (m) => m[1].trim(),
    );
    assert.deepEqual(blurBlocks, [
      ".mp-pill",
      ".hud-chip",
      ".hud-mission",
      ".overlay.start .start-card",
    ]);
  });

  it("protects HUD, map close, overlays, touch controls, and radar with env(safe-area-inset-*)", () => {
    const css = readFileSync(join(root, "src/styles.css"), "utf8");
    const draw = readFileSync(join(root, "src/game/draw.ts"), "utf8");
    assert.match(css, /:root\s*\{[^}]*--safe-top:\s*env\(safe-area-inset-top,\s*0px\);/);
    assert.match(css, /:root\s*\{[^}]*--safe-right:\s*env\(safe-area-inset-right,\s*0px\);/);
    assert.match(
      css,
      /right:\s*calc\(12px\s*\+\s*max\(12px,\s*env\(safe-area-inset-right\)\)\s*\+\s*clamp\(118px,\s*22vmin,\s*172px\)\);/,
    );
    assert.match(draw, /computeRadarCenter\(vs,\s*rad\)/);
    assert.deepEqual(computeRadarCenter({ w: 844, h: 390 }, 59, { top: 0, right: 0 }), {
      cx: 844 - 59 - 12,
      cy: 59 + 12,
    });
    assert.deepEqual(computeRadarCenter({ w: 844, h: 390 }, 59, { top: 44, right: 34 }), {
      cx: 844 - 59 - 34,
      cy: 59 + 44,
    });
    for (const selector of [
      ".hud",
      ".hint",
      ".controls-hint",
      ".hud-tools",
      ".overlay",
      ".map-close",
      ".stick.idle",
      ".action-btns",
    ]) {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rule = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
      assert.ok(rule, `Expected CSS rule for ${selector}`);
      assert.match(
        rule[1],
        /env\(safe-area-inset-(top|right|bottom|left)\)/,
        `Expected safe-area-inset protection in ${selector}`,
      );
    }
  });

  it("reads --safe-top and --safe-right safely in DOM and non-DOM environments", (t) => {
    assert.deepEqual(readSafeAreaInsets(), { top: 0, right: 0 });

    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
    const prevGetComputedStyle = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
    t.after(() => {
      if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
      else delete globalThis.document;
      if (prevGetComputedStyle) Object.defineProperty(globalThis, "getComputedStyle", prevGetComputedStyle);
      else delete globalThis.getComputedStyle;
    });

    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { documentElement: {} },
    });
    Object.defineProperty(globalThis, "getComputedStyle", {
      configurable: true,
      value: () => ({
        getPropertyValue: (prop) => (prop === "--safe-top" ? "44px" : prop === "--safe-right" ? "34px" : "0px"),
      }),
    });
    assert.deepEqual(readSafeAreaInsets(), { top: 44, right: 34 });

    Object.defineProperty(globalThis, "getComputedStyle", {
      configurable: true,
      value: () => ({
        getPropertyValue: () => "not-a-number",
      }),
    });
    assert.deepEqual(readSafeAreaInsets(), { top: 0, right: 0 });
  });

  it("sets navigator.audioSession.type='playback' before AudioContext and resumes on visibilitychange", (t) => {
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
    const prevNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");

    const winListeners = new Map();
    const docListeners = new Map();
    const events = [];
    let fakeState = "suspended";
    const audioSession = { type: "auto" };

    class MockAudioContext {
      constructor() {
        events.push(`new:${audioSession.type}`);
        this.currentTime = 0;
        this.destination = {};
      }
      get state() {
        return fakeState;
      }
      createGain() {
        return { gain: { value: 0, setTargetAtTime() {} }, connect() {} };
      }
      createDynamicsCompressor() {
        return {
          threshold: { value: 0 },
          knee: { value: 0 },
          ratio: { value: 0 },
          attack: { value: 0 },
          release: { value: 0 },
          connect() {},
        };
      }
      createBuffer() {
        return {};
      }
      createBufferSource() {
        return { buffer: null, connect() {}, start() {} };
      }
      addEventListener() {}
      removeEventListener() {}
      resume() {
        events.push(`resume:${audioSession.type}`);
        fakeState = "running";
        return Promise.resolve();
      }
      close() {
        fakeState = "closed";
        return Promise.resolve();
      }
    }

    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { audioSession },
    });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        AudioContext: MockAudioContext,
        addEventListener(type, fn) {
          winListeners.set(type, fn);
        },
        removeEventListener(type) {
          winListeners.delete(type);
        },
      },
    });
    const mockDoc = {
      hidden: false,
      addEventListener(type, fn) {
        docListeners.set(type, fn);
      },
      removeEventListener(type) {
        docListeners.delete(type);
      },
    };
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: mockDoc,
    });

    t.after(() => {
      destroyAudio();
      if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
      else delete globalThis.window;
      if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
      else delete globalThis.document;
      if (prevNav) Object.defineProperty(globalThis, "navigator", prevNav);
      else delete globalThis.navigator;
    });

    setMuted(false);
    const teardown = installAudioUnlock(() => true);

    assert.ok(unlockAudio());
    assert.equal(audioSession.type, "playback");
    assert.equal(events[0], "new:playback");

    // Simulate iOS interrupting audio while tab is hidden, then returning to foreground
    fakeState = "interrupted";
    audioSession.type = "ambient";
    mockDoc.hidden = true;
    docListeners.get("visibilitychange")?.();
    assert.equal(getAudioDiagnostics().state, "interrupted");

    mockDoc.hidden = false;
    docListeners.get("visibilitychange")?.();
    assert.equal(audioSession.type, "playback");
    assert.equal(getAudioDiagnostics().state, "running");
    assert.ok(events.includes("resume:playback"));

    // Throwing getter, read-only property, and missing audioSession fail safely without aborting unlockAudio()
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        get audioSession() {
          throw new Error("audioSession getter blocked");
        },
      },
    });
    assert.equal(configureAudioSession(), false);
    destroyAudio();
    assert.ok(unlockAudio());

    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        get audioSession() {
          return {
            set type(_v) {
              throw new Error("readonly");
            },
          };
        },
      },
    });
    assert.equal(configureAudioSession(), false);
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
    assert.equal(configureAudioSession(), false);
    resumeAudio();

    teardown();
  });
});
