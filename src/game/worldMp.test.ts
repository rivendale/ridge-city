import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_WORLD_RELAY_URL,
  MAX_HUMANS_PER_ROOM,
  PROTO_VERSION,
  WORLD_SNAPSHOT_HEADER_BYTES,
  WORLD_SNAPSHOT_MAX_BYTES,
  WORLD_SNAPSHOT_PLAYER_BYTES,
  WorldMpClient,
  WorldMpPresenceGate,
  WorldSnapshotInterpolator,
  carColorToColorIdx,
  carTypeToVehicleKind,
  colorIdxToCarColor,
  decodeWorldSnapshot,
  encodeWorldSnapshot,
  generateRoomCode,
  isCompatibleWelcomeRoom,
  isSafeCallsign,
  isValidRoomCode,
  lerpAngle,
  parseJoinRoomParam,
  sanitizeHandle,
  vehicleKindToCarType,
} from "./worldMp.ts";

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 1;
  binaryType = "arraybuffer";
  sent: string[] = [];
  url: string;
  closedWith: { code?: number; reason?: string } | null = null;
  private listeners = new Map<string, Array<(ev: unknown) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }
  addEventListener(type: string, cb: (ev: unknown) => void): void {
    const arr = this.listeners.get(type) ?? [];
    arr.push(cb);
    this.listeners.set(type, arr);
  }
  emit(type: string, ev: unknown = {}): void {
    for (const cb of this.listeners.get(type) ?? []) cb(ev);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    if (code !== undefined && code !== 1000 && (code < 3000 || code > 4999)) {
      throw new DOMException(`Invalid WebSocket close code: ${code}`, "InvalidAccessError");
    }
    this.readyState = 3;
    this.closedWith = { code, reason };
  }
}

describe("Ridge City worldMp 32-player protocol & client", () => {
  it("encodes and decodes 0..32 player binary snapshots within 907 bytes", () => {
    assert.equal(PROTO_VERSION, 1);
    assert.equal(MAX_HUMANS_PER_ROOM, 32);
    assert.equal(WORLD_SNAPSHOT_HEADER_BYTES, 11);
    assert.equal(WORLD_SNAPSHOT_PLAYER_BYTES, 28);
    assert.equal(WORLD_SNAPSHOT_MAX_BYTES, 907);

    const empty = encodeWorldSnapshot({ tick: 1, serverTime: 0.05, players: [] });
    assert.equal(empty.byteLength, 11);
    assert.deepEqual(decodeWorldSnapshot(empty), { tick: 1, serverTime: 0.05000000074505806, players: [] });

    const players = Array.from({ length: 32 }, (_, i) => ({
      slotId: i,
      x: 100 + i * 40,
      y: i % 2 === 0 ? 0 : 12,
      z: 200 + i * 30,
      yaw: (i * 0.2) - Math.PI,
      speed: 120 + i * 3,
      mode: i % 2,
      vehicleKind: i % 7,
      colorIdx: i % 16,
      flags: i % 4,
    }));
    const full = encodeWorldSnapshot({ tick: 42, serverTime: 2.1, players });
    assert.equal(full.byteLength, 907);
    const dec = decodeWorldSnapshot(full);
    assert.ok(dec);
    assert.equal(dec.tick, 42);
    assert.equal(dec.players.length, 32);
    assert.equal(dec.players[5].slotId, 5);
    assert.equal(dec.players[5].x, 300);
    assert.equal(dec.players[5].z, 350);
    assert.equal(dec.players[5].vehicleKind, 5);
  });

  it("rejects malformed, truncated, trailing-byte, duplicate-slot, and out-of-range frames", () => {
    const valid = encodeWorldSnapshot({
      tick: 7,
      serverTime: 1.0,
      players: [{ slotId: 0, x: 500, y: 0, z: 600, yaw: 0.5, speed: 90, mode: 1, vehicleKind: 4, colorIdx: 2, flags: 1 }],
    });

    // Truncated header & truncated player payload
    assert.equal(decodeWorldSnapshot(new ArrayBuffer(10)), null);
    assert.equal(decodeWorldSnapshot(valid.slice(0, valid.byteLength - 1)), null);

    // Trailing garbage byte
    const trailing = new Uint8Array(valid.byteLength + 1);
    trailing.set(new Uint8Array(valid));
    assert.equal(decodeWorldSnapshot(trailing.buffer), null);

    // Wrong magic byte & wrong proto version
    const badMagic = new Uint8Array(valid.slice(0));
    badMagic[0] = 0x58;
    assert.equal(decodeWorldSnapshot(badMagic.buffer), null);

    const badProto = new Uint8Array(valid.slice(0));
    badProto[1] = 2;
    assert.equal(decodeWorldSnapshot(badProto.buffer), null);

    // Negative serverTime
    const negTime = encodeWorldSnapshot({ tick: 1, serverTime: -0.1, players: [] });
    assert.equal(decodeWorldSnapshot(negTime), null);

    // Duplicate slotId
    const dupSlot = encodeWorldSnapshot({
      tick: 2,
      serverTime: 1.0,
      players: [
        { slotId: 3, x: 100, y: 0, z: 100, yaw: 0, speed: 0, mode: 0, vehicleKind: 0, colorIdx: 0, flags: 0 },
        { slotId: 3, x: 200, y: 0, z: 200, yaw: 0, speed: 0, mode: 0, vehicleKind: 0, colorIdx: 0, flags: 0 },
      ],
    });
    assert.equal(decodeWorldSnapshot(dupSlot), null);

    // slotId >= 32
    const badSlot = encodeWorldSnapshot({
      tick: 2,
      serverTime: 1.0,
      players: [{ slotId: 32, x: 100, y: 0, z: 100, yaw: 0, speed: 0, mode: 0, vehicleKind: 0, colorIdx: 0, flags: 0 }],
    });
    assert.equal(decodeWorldSnapshot(badSlot), null);

    // Non-finite float & invalid mode/vehicleKind/colorIdx
    const nanPos = encodeWorldSnapshot({
      tick: 2,
      serverTime: 1.0,
      players: [{ slotId: 0, x: Number.NaN, y: 0, z: 100, yaw: 0, speed: 0, mode: 0, vehicleKind: 0, colorIdx: 0, flags: 0 }],
    });
    assert.equal(decodeWorldSnapshot(nanPos), null);

    const badMode = encodeWorldSnapshot({
      tick: 2,
      serverTime: 1.0,
      players: [{ slotId: 0, x: 100, y: 0, z: 100, yaw: 0, speed: 0, mode: 9, vehicleKind: 0, colorIdx: 0, flags: 0 }],
    });
    assert.equal(decodeWorldSnapshot(badMode), null);
  });

  it("interpolates smoothly at Ridge City pixel speeds and snaps on mode change or teleport", () => {
    const interp = new WorldSnapshotInterpolator();
    const roster = new Map([
      [1, { seatId: "w-1", slotId: 1, name: "Maverick", colorIdx: 10, mode: 1, vehicleKind: 4 }],
    ]);

    // Simulate a fast sport car moving 26 px per 50ms tick (520 px/s)
    for (let i = 0; i < 6; i++) {
      interp.push(
        {
          tick: i + 1,
          serverTime: 10 + i * 0.05,
          players: [
            { slotId: 1, x: 1000 + i * 26, y: 0, z: 2000, yaw: 0.1, speed: 520, mode: 1, vehicleKind: 4, colorIdx: 10, flags: 2 },
          ],
        },
        1000 + i * 50,
      );
    }

    let lastX = -Infinity;
    for (let t = 1250; t <= 1360; t += 16) {
      const rem = interp.sample(t, 0, roster);
      assert.equal(rem.length, 1);
      assert.equal(rem[0].name, "Maverick");
      assert.ok(rem[0].x >= lastX - 1e-6, "monotonic forward motion without snap-back");
      lastX = rem[0].x;
    }
    // Verify intermediate value was smoothly interpolated between 1000 and 1130
    assert.ok(lastX > 1050 && lastX <= 1160);

    // Mode change (1 -> 0) snaps immediately
    interp.push(
      {
        tick: 8,
        serverTime: 10.35,
        players: [{ slotId: 1, x: 1180, y: 0, z: 2010, yaw: 1.5, speed: 0, mode: 0, vehicleKind: 0, colorIdx: 10, flags: 0 }],
      },
      1500,
    );
    const bailed = interp.sample(1520, 0, roster);
    assert.equal(bailed[0].mode, 0);
    assert.ok(Math.abs(bailed[0].x - 1180) < 1e-3);

    // Large teleport (>260px) snaps immediately instead of smearing across the map
    interp.push(
      {
        tick: 9,
        serverTime: 10.40,
        players: [{ slotId: 1, x: 3500, y: 0, z: 500, yaw: 0, speed: 0, mode: 0, vehicleKind: 0, colorIdx: 10, flags: 0 }],
      },
      1550,
    );
    const warped = interp.sample(1570, 0, roster);
    assert.ok(Math.abs(warped[0].x - 3500) < 1e-3);

    // Angle lerp wraps across -PI/+PI cleanly
    const midYaw = lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
    assert.ok(Math.abs(Math.abs(midYaw) - Math.PI) < 0.05);
  });

  it("validates room codes, generates codes, and sanitizes callsigns", () => {
    assert.equal(isValidRoomCode("PUBLIC"), true);
    assert.equal(isValidRoomCode("PUBLIC-2"), true);
    assert.equal(isValidRoomCode("PUBLIC-16"), true);
    assert.equal(isValidRoomCode("PUBLIC-17"), false);
    assert.equal(isValidRoomCode("ABC234"), true);
    assert.equal(isValidRoomCode("O0I1LL"), false);
    assert.equal(isValidRoomCode("SHORT"), false);

    const code = generateRoomCode(new Uint8Array([0, 1, 2, 3, 4, 5]));
    assert.equal(code.length, 6);
    assert.equal(isValidRoomCode(code), true);

    assert.equal(parseJoinRoomParam("?join=abc234"), "ABC234");
    assert.equal(parseJoinRoomParam("?join=public"), "PUBLIC");
    assert.equal(parseJoinRoomParam("?join=BAD01O"), null);

    assert.equal(isSafeCallsign("Driver_01"), true);
    assert.equal(isSafeCallsign("https://spam.com"), false);
    assert.equal(isSafeCallsign("mail[at]site"), false);
    assert.equal(isSafeCallsign("1234567"), false);
    assert.equal(sanitizeHandle("  \u200BNeon_Kid  "), "Neon_Kid");
    assert.equal(sanitizeHandle("bad.com", "Driver"), "Driver");
    assert.equal(sanitizeHandle(123, "Driver"), "Driver");
  });

  it("connects, rate-limits 20Hz state sends, handles offline fallback cleanly, and maps vehicles", () => {
    assert.equal(carTypeToVehicleKind("sport"), 4);
    assert.equal(vehicleKindToCarType(4), "sport");
    assert.equal(vehicleKindToCarType(99), "compact");
    const cIdx = carColorToColorIdx("#2c4a7a");
    assert.equal(cIdx, 1);
    assert.equal(carColorToColorIdx("#123456"), undefined);
    assert.equal(carColorToColorIdx(null), undefined);
    assert.equal(colorIdxToCarColor(1), "#2c4a7a");

    assert.equal(isCompatibleWelcomeRoom("PUBLIC", "PUBLIC"), true);
    assert.equal(isCompatibleWelcomeRoom("PUBLIC", "PUBLIC-4"), true);
    assert.equal(isCompatibleWelcomeRoom("PUBLIC", "ABC234"), false);
    assert.equal(isCompatibleWelcomeRoom("ABC234", "ABC234"), true);
    assert.equal(isCompatibleWelcomeRoom("ABC234", "XYZ789"), false);

    const prevWs = (globalThis as Record<string, unknown>).WebSocket;
    const prevNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    FakeWebSocket.instances = [];
    (globalThis as Record<string, unknown>).WebSocket = FakeWebSocket;

    try {
      const client = new WorldMpClient("ridgecity");
      assert.equal(client.game, "ridgecity");

      const statusLog: string[] = [];
      client.onStatus = (s) => statusLog.push(s);

      client.connect("ABC234", "Ace Driver");
      assert.equal(client.status, "connecting");
      const ws = FakeWebSocket.instances[0];
      assert.equal(ws.url, `${DEFAULT_WORLD_RELAY_URL.replace(/^http/, "ws")}/ws?game=ridgecity&room=ABC234`);

      ws.emit("open");
      const hello = JSON.parse(ws.sent[0]);
      assert.equal(hello.t, "hello");
      assert.equal(hello.proto, 1);
      assert.equal(hello.game, "ridgecity");
      assert.equal(hello.roomCode, "ABC234");
      assert.equal(hello.name, "Ace Driver");

      ws.emit("message", {
        data: JSON.stringify({
          t: "welcome",
          proto: 1,
          game: "ridgecity",
          roomCode: "ABC234",
          seatId: "seat-0",
          slotId: 0,
          name: "Ace Driver",
          colorIdx: 1,
          rejoinKey: "rk-123",
          maxHumans: 32,
          roster: [
            { seatId: "seat-0", slotId: 0, name: "Ace Driver", colorIdx: 1, mode: 1, vehicleKind: 1 },
            { seatId: "seat-1", slotId: 1, name: "https://bad.io", colorIdx: 2, mode: 1, vehicleKind: 4 },
          ],
        }),
      });
      assert.equal(client.status, "online");
      assert.equal(client.humans, 2);
      assert.equal(client.roster.get(1)?.name, "Driver 2");

      // 20 Hz rate limiting
      client.sendState({ x: 100, y: 0, z: 200, yaw: Math.PI * 3, speed: 120, mode: 1, vehicleKind: 1, flags: 1 }, 1000);
      client.sendState({ x: 110, y: 0, z: 200, yaw: 0, speed: 120, mode: 1, vehicleKind: 1, flags: 1 }, 1020); // skipped (<50ms)
      client.sendState({ x: 120, y: 0, z: 200, yaw: 0, speed: 120, mode: 1, vehicleKind: 1, flags: 1 }, 1055);
      const stateMsgs = ws.sent.slice(1).map((s) => JSON.parse(s));
      assert.equal(stateMsgs.length, 2);
      assert.equal(stateMsgs[0].t, "state");
      assert.ok(Math.abs(Math.abs(stateMsgs[0].yaw) - Math.PI) < 0.01);

      let emoteSeen = "";
      client.onEmote = (ev) => {
        emoteSeen = `${ev.slotId}:${ev.kind}:${ev.name}`;
      };
      ws.emit("message", { data: JSON.stringify({ t: "emote", slotId: 1, name: "Rival", kind: "horn", x: 300, z: 400 }) });
      assert.equal(emoteSeen, "1:horn:Rival");

      client.sendEmote("horn", 120, 200);
      client.sendAway();
      assert.equal(JSON.parse(ws.sent[ws.sent.length - 2]).t, "emote");
      assert.equal(JSON.parse(ws.sent[ws.sent.length - 1]).t, "away");

      // Non-finite state values are dropped safely
      const beforeNan = ws.sent.length;
      client.sendState({ x: Number.NaN, y: 0, z: 200, yaw: 0, speed: 0, mode: 1, vehicleKind: 1 }, 2000);
      assert.equal(ws.sent.length, beforeNan);

      // Presence gate: paused ticks emit 0 state messages and at most 1 away message
      const gate = new WorldMpPresenceGate();
      const beforeGate = ws.sent.length;
      for (let i = 0; i < 30; i++) {
        gate.tick(client, false, { x: 120, y: 0, z: 200, yaw: 0, speed: 0, mode: 1, vehicleKind: 1 }, 3000 + i * 50);
      }
      const pausedMsgs = ws.sent.slice(beforeGate).map((s) => JSON.parse(s));
      assert.equal(pausedMsgs.filter((m) => m.t === "state").length, 0);
      assert.equal(pausedMsgs.filter((m) => m.t === "away").length, 1);

      // Resuming emits state again and resets the away latch
      gate.tick(client, true, { x: 140, y: 0, z: 210, yaw: 0, speed: 80, mode: 1, vehicleKind: 1 }, 5000);
      gate.tick(client, false);
      const afterResume = ws.sent.slice(beforeGate + 1).map((s) => JSON.parse(s));
      assert.equal(afterResume[0].t, "state");
      assert.equal(afterResume[1].t, "away");

      client.disconnect();
      assert.equal(client.status, "offline");
      assert.deepEqual(ws.closedWith, { code: 1000, reason: "client_exit" });

      // Offline browser falls back immediately without opening a WebSocket
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: false } });
      const countBefore = FakeWebSocket.instances.length;
      client.connect("PUBLIC", "OfflineDriver");
      assert.equal(FakeWebSocket.instances.length, countBefore);
      assert.equal(client.status, "fallback");
    } finally {
      (globalThis as Record<string, unknown>).WebSocket = prevWs;
      if (prevNav) Object.defineProperty(globalThis, "navigator", prevNav);
      else delete (globalThis as Record<string, unknown>).navigator;
    }
  });

  it("rejects incompatible welcome proto, game, or roomCode without storing rejoinKey and reconnects to lastRequestedRoom", () => {
    const prevWs = (globalThis as Record<string, unknown>).WebSocket;
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
      },
    });
    FakeWebSocket.instances = [];
    (globalThis as Record<string, unknown>).WebSocket = FakeWebSocket;

    try {
      const client = new WorldMpClient("ridgecity");

      // Bad proto
      client.connect("ABC234", "Ace");
      const ws1 = FakeWebSocket.instances[0];
      ws1.emit("message", {
        data: JSON.stringify({ t: "welcome", proto: 2, game: "ridgecity", roomCode: "ABC234", slotId: 0, rejoinKey: "bad1", roster: [] }),
      });
      assert.equal(client.status, "fallback");
      assert.equal(ws1.closedWith?.code, 4002);
      assert.equal(store.size, 0);

      // Wrong game
      client.connect("ABC234", "Ace");
      const ws2 = FakeWebSocket.instances[1];
      ws2.emit("message", {
        data: JSON.stringify({ t: "welcome", proto: 1, game: "harbortown", roomCode: "ABC234", slotId: 0, rejoinKey: "bad2", roster: [] }),
      });
      assert.equal(client.status, "fallback");
      assert.equal(ws2.closedWith?.code, 4002);
      assert.equal(store.size, 0);

      // Mismatched private room
      client.connect("ABC234", "Ace");
      const ws3 = FakeWebSocket.instances[2];
      ws3.emit("message", {
        data: JSON.stringify({ t: "welcome", proto: 1, game: "ridgecity", roomCode: "XYZ789", slotId: 0, rejoinKey: "bad3", roster: [] }),
      });
      assert.equal(client.status, "fallback");
      assert.equal(ws3.closedWith?.code, 4002);
      assert.equal(store.size, 0);

      // PUBLIC overflow shard is accepted
      client.connect("PUBLIC", "Ace");
      const ws4 = FakeWebSocket.instances[3];
      ws4.emit("message", {
        data: JSON.stringify({ t: "welcome", proto: 1, game: "ridgecity", roomCode: "PUBLIC-3", slotId: 1, rejoinKey: "ok-shard", roster: [] }),
      });
      assert.equal(client.status, "online");
      assert.equal(client.roomCode, "PUBLIC-3");
      assert.equal(store.get("icf_world_rejoin_ridgecity_PUBLIC-3"), "ok-shard");

      // Reconnect targets lastRequestedRoom ("XYZ789")
      client.connect("XYZ789", "Ace");
      const ws5 = FakeWebSocket.instances[4];
      ws5.emit("close");
      assert.equal(client.status, "fallback");
      assert.equal(client.lastRequestedRoom, "XYZ789");
      client.reconnect();
      const ws6 = FakeWebSocket.instances[5];
      assert.ok(ws6.url.endsWith("room=XYZ789"));
      client.disconnect();
    } finally {
      (globalThis as Record<string, unknown>).WebSocket = prevWs;
      if (prevStorage) Object.defineProperty(globalThis, "sessionStorage", prevStorage);
      else delete (globalThis as Record<string, unknown>).sessionStorage;
    }
  });
});
