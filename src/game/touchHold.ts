export interface HoldTracker {
  press(code: string, pointerId: number): boolean;
  release(code: string, pointerId: number): boolean;
  releaseByPointer(pointerId: number): string[];
  clearAll(): string[];
  isHeld(code: string): boolean;
  activeCodes(): string[];
}

/**
 * Track owning pointer IDs per virtual control so a second finger's release/cancel
 * never cancels the first finger's held action, and screen changes / lost pointers
 * release every active hold cleanly.
 */
export function createHoldTracker(): HoldTracker {
  const map = new Map<string, number>();
  return {
    press(code: string, pointerId: number): boolean {
      if (map.has(code) && map.get(code) !== pointerId) return false;
      map.set(code, pointerId);
      return true;
    },
    release(code: string, pointerId: number): boolean {
      if (map.get(code) !== pointerId) return false;
      map.delete(code);
      return true;
    },
    releaseByPointer(pointerId: number): string[] {
      const released: string[] = [];
      for (const [code, pid] of map.entries()) {
        if (pid === pointerId) {
          map.delete(code);
          released.push(code);
        }
      }
      return released;
    },
    clearAll(): string[] {
      const released = Array.from(map.keys());
      map.clear();
      return released;
    },
    isHeld(code: string): boolean {
      return map.has(code);
    },
    activeCodes(): string[] {
      return Array.from(map.keys());
    },
  };
}
