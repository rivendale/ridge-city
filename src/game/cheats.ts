import type { JobId } from "./types";

export type CheatId = "turbo" | "cooloff" | "stash" | "sports" | "silly";

// No code contains KeyP (pause) or KeyR (radio) so gameplay shortcuts are never swallowed.
export const CHEAT_SEQUENCES: readonly [CheatId, readonly string[]][] = [
  ["turbo", ["KeyB", "KeyO", "KeyO", "KeyS", "KeyT"]],
  ["turbo", ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "KeyB", "KeyA"]],
  ["cooloff", ["KeyC", "KeyO", "KeyO", "KeyL", "KeyO", "KeyF", "KeyF"]],
  ["stash", ["KeyS", "KeyT", "KeyA", "KeyS", "KeyH"]],
  ["sports", ["KeyB", "KeyO", "KeyL", "KeyT"]],
  ["silly", ["KeyS", "KeyI", "KeyL", "KeyL", "KeyY"]],
];

export const GUIDED_CHEAT_BLOCKED: ReadonlySet<JobId> = new Set(["meet", "boost1", "shop1"]);
export const MAX_STASH_USES = 3;
export const MAX_SPORTS_USES = 4;

export function matchCheatSequence(codes: readonly string[]): CheatId | null {
  for (const [id, sequence] of CHEAT_SEQUENCES) {
    const start = codes.length - sequence.length;
    if (start >= 0 && sequence.every((code, i) => codes[start + i] === code)) return id;
  }
  return null;
}

export function isCheatAllowedForJob(jobId: JobId): boolean {
  return !GUIDED_CHEAT_BLOCKED.has(jobId);
}
