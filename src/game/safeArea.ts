export interface SafeAreaInsets {
  top: number;
  right: number;
}

export function readSafeAreaInsets(): SafeAreaInsets {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
    return { top: 0, right: 0 };
  }
  try {
    const root = document.documentElement;
    if (!root) return { top: 0, right: 0 };
    const styles = getComputedStyle(root);
    const parseInset = (prop: string) => {
      const val = Number.parseFloat(styles.getPropertyValue(prop));
      return Number.isFinite(val) && val > 0 ? val : 0;
    };
    return {
      top: parseInset("--safe-top"),
      right: parseInset("--safe-right"),
    };
  } catch {
    return { top: 0, right: 0 };
  }
}

export function computeRadarCenter(
  vs: { w: number; h: number },
  rad: number,
  insets: SafeAreaInsets = readSafeAreaInsets(),
): { cx: number; cy: number } {
  return {
    cx: vs.w - rad - Math.max(12, insets.right),
    cy: rad + Math.max(12, insets.top),
  };
}
