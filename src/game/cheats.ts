export type CheatId = "turbo" | "cooloff" | "stash" | "sports" | "silly";

const cheats: [CheatId, string[]][] = [
  ["turbo", ["KeyT", "KeyU", "KeyR", "KeyB", "KeyO"]],
  ["turbo", ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "KeyB", "KeyA"]],
  ["cooloff", ["KeyC", "KeyO", "KeyO", "KeyL", "KeyO", "KeyF", "KeyF"]],
  ["stash", ["KeyS", "KeyT", "KeyA", "KeyS", "KeyH"]],
  ["sports", ["KeyS", "KeyP", "KeyO", "KeyR", "KeyT", "KeyS"]],
  ["silly", ["KeyS", "KeyI", "KeyL", "KeyL", "KeyY"]],
];

export function matchCheatSequence(codes: readonly string[]): CheatId | null {
  for (const [id, sequence] of cheats) {
    const start = codes.length - sequence.length;
    if (start >= 0 && sequence.every((code, i) => codes[start + i] === code)) return id;
  }
  return null;
}

// Reserve pause and radio only when they continue a code.
export function continuesCheat(codes: readonly string[]): boolean {
  const last = codes.at(-1);
  if (last !== "KeyP" && last !== "KeyR") return false;
  return cheats.some(([, sequence]) => {
    const end = sequence.indexOf(last);
    return end > 0 && sequence.slice(0, end + 1).every((code, i) => codes.at(i - end - 1) === code);
  });
}
