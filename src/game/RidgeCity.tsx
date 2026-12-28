import { computeDriftMeterFill, computeDriftMeterState } from "./driving";
import { createHoldTracker, type HoldTracker } from "./touchHold";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import {
  Map as MapIcon,
  Radio,
  Settings,
  Users,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { createGame, type GameApi } from "./engine";
import type { HudSnapshot } from "./types";
import { CATALOG, DISTRICTS } from "./world";
import { hasSave, saveStamp } from "./save";
import { generateRoomCode, isValidRoomCode, parseJoinRoomParam } from "./worldMp";

const emptyHud: HudSnapshot = {
  driftCharge: 0,
  boostLeft: 0,
  turboMode: false,
  sillyMode: false,
  spotted: false,
  cash: 0,
  vehicle: "ON FOOT",
  vehicleOwned: false,
  wanted: 0,
  jobId: "meet",
  jobText: "Find Mack behind the garage on the south side.",
  toast: "",
  hint: "",
  speed: 0,
  heat: 0,
  hour: 16,
  district: "Harbor Docks",
  control: 0,
  controlledDistricts: [],
  dispatchFlavor: "",
  intel: "Tide",
  envelopes: 0,
  envelopesTotal: 12,
  radioName: "RIDGE FM",
  paused: false,
  screen: "start",
  bustDetail: "Caught. Walk from lockup.",
  respect: 0,
  hasSave: false,
  ownedCount: 0,
  shake: true,
  muted: false,
  music: true,
  navDist: null,
  navAngle: 0,
  jobLabel: "JOB",
  onClock: true,
  mackNext: "Find Mack",
  heatPct: 0,
  escapeProgress: 0,
  cooling: false,
  saveNote: "",
  mpStatus: "offline",
  mpRoom: "",
  mpLastRoom: "PUBLIC",
  mpHumans: 1,
  heatTier: 0,
  heatLabel: "",
  missionTimer: null,
  missionTier: "",
};

function clockLabel(hour: number) {
  const h = Math.floor(hour) % 24;
  const m = Math.floor((hour % 1) * 60);
  const ap = h >= 12 ? "PM" : "AM";
  const hr = h % 12 || 12;
  return `${hr}:${m.toString().padStart(2, "0")} ${ap}`;
}

function padHold(
  game: RefObject<GameApi | null>,
  code: string,
  tracker: RefObject<HoldTracker>,
) {
  const down = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!tracker.current.press(code, e.pointerId)) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* untrusted pointer */
    }
    e.currentTarget.dataset.pressed = "true";
    game.current?.hold(code, true);
  };
  const up = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!tracker.current.release(code, e.pointerId)) return;
    delete e.currentTarget.dataset.pressed;
    game.current?.hold(code, false);
  };
  return {
    "data-hold-code": code,
    onPointerDown: down,
    onPointerUp: up,
    onPointerCancel: up,
    onLostPointerCapture: up,
  };
}

function Stick({ game }: { game: RefObject<GameApi | null> }) {
  const zone = useRef<HTMLDivElement>(null);
  const pid = useRef(-1);
  const origin = useRef({ x: 0, y: 0 });
  const [knob, setKnob] = useState({ x: 0, y: 0, show: false, ox: 0, oy: 0 });

  useEffect(() => {
    const clearStick = () => {
      if (pid.current === -1) return;
      pid.current = -1;
      setKnob((k) => ({ ...k, x: 0, y: 0, show: false }));
      game.current?.setStick(0, 0, false);
    };
    const onPointerEnd = (e: PointerEvent) => {
      if (e.pointerId === pid.current) clearStick();
    };
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);
    window.addEventListener("blur", clearStick);
    return () => {
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      window.removeEventListener("blur", clearStick);
      pid.current = -1;
      game.current?.setStick(0, 0, false);
    };
  }, [game]);

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pid.current !== -1) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* untrusted pointer */
    }
    const rect = e.currentTarget.getBoundingClientRect();
    pid.current = e.pointerId;
    origin.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    setKnob({ x: 0, y: 0, show: true, ox: origin.current.x, oy: origin.current.y });
    game.current?.setStick(0, 0, true);
  };

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pid.current || !zone.current) return;
    e.preventDefault();
    const rect = zone.current.getBoundingClientRect();
    const dx = e.clientX - rect.left - origin.current.x;
    const dy = e.clientY - rect.top - origin.current.y;
    const max = 58;
    const mag = Math.hypot(dx, dy) || 1;
    const clamped = Math.min(max, mag);
    const kx = (dx / mag) * clamped;
    const ky = (dy / mag) * clamped;
    setKnob({ x: kx, y: ky, show: true, ox: origin.current.x, oy: origin.current.y });
    const nx = kx / max;
    const ny = ky / max;
    const m = Math.hypot(nx, ny);
    if (m < 0.18) game.current?.setStick(0, 0, true);
    else {
      const s = (m - 0.18) / 0.82 / m;
      game.current?.setStick(nx * s, ny * s, true);
    }
  };

  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pid.current) return;
    pid.current = -1;
    setKnob((k) => ({ ...k, x: 0, y: 0, show: false }));
    game.current?.setStick(0, 0, false);
  };

  return (
    <div
      ref={zone}
      className="stick-zone"
      aria-label="Steer"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
    >
      {!knob.show && <div className="stick idle" />}
      {knob.show && (
        <div className="stick" style={{ left: knob.ox, top: knob.oy }}>
          <div className="stick-knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
        </div>
      )}
    </div>
  );
}

export function RidgeCity() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<GameApi | null>(null);
  const holdTracker = useRef<HoldTracker>(createHoldTracker());
  const [stamp] = useState(() => saveStamp());
  const [hud, setHud] = useState<HudSnapshot>({ ...emptyHud, hasSave: hasSave() });
  const [mpCopied, setMpCopied] = useState(false);
  const [mpInviteFallback, setMpInviteFallback] = useState<string | null>(null);
  const [joinInput, setJoinInput] = useState("");
  const mpCopyTimer = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const game = createGame(canvas, setHud);
    gameRef.current = game;
    return () => {
      mountedRef.current = false;
      if (mpCopyTimer.current !== null) window.clearTimeout(mpCopyTimer.current);
      game.destroy();
      gameRef.current = null;
    };
  }, []);

  useEffect(() => {
    const clearDomPressed = (codes?: string[]) => {
      wrapRef.current?.querySelectorAll<HTMLElement>("[data-pressed]").forEach((el) => {
        if (!codes || (el.dataset.holdCode && codes.includes(el.dataset.holdCode))) {
          delete el.dataset.pressed;
        }
      });
    };
    const onWindowPointerEnd = (e: PointerEvent) => {
      const released = holdTracker.current.releaseByPointer(e.pointerId);
      if (released.length === 0) return;
      for (const code of released) gameRef.current?.hold(code, false);
      clearDomPressed(released);
    };
    const onWindowBlur = () => {
      const released = holdTracker.current.clearAll();
      for (const code of released) gameRef.current?.hold(code, false);
      clearDomPressed();
    };
    window.addEventListener("pointerup", onWindowPointerEnd);
    window.addEventListener("pointercancel", onWindowPointerEnd);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("pointerup", onWindowPointerEnd);
      window.removeEventListener("pointercancel", onWindowPointerEnd);
      window.removeEventListener("blur", onWindowBlur);
      onWindowBlur();
    };
  }, []);

  useEffect(() => {
    if (hud.screen === "play") return;
    for (const code of holdTracker.current.clearAll()) {
      gameRef.current?.hold(code, false);
    }
    wrapRef.current?.querySelectorAll<HTMLElement>("[data-pressed]").forEach((el) => {
      delete el.dataset.pressed;
    });
  }, [hud.screen]);

  useEffect(() => {
    if (hud.mpStatus !== "online") setMpInviteFallback(null);
  }, [hud.mpStatus]);

  const g = gameRef;
  const driftFill = computeDriftMeterFill(hud.driftCharge, hud.boostLeft, hud.turboMode);
  const driftState = computeDriftMeterState(hud.driftCharge, hud.boostLeft);
  const pursuitState = hud.cooling ? "cooling" : hud.spotted ? "spotted" : "escaping";
  const pursuitLabel = hud.cooling ? "COOLING" : hud.spotted ? "SPOTTED" : "ESCAPING";
  const pursuitPct = hud.cooling
    ? hud.heatPct
    : hud.spotted
      ? hud.heatPct
      : Math.round(hud.escapeProgress * 100);
  const playing = hud.screen !== "start" && hud.screen !== "settings";
  const hudActive = hud.screen === "play";

  const handleMpPillClick = () => {
    if (hud.mpStatus === "connecting") return;
    if (hud.mpStatus === "online" && hud.mpRoom) {
      const invite = `${window.location.origin}${window.location.pathname}?join=${encodeURIComponent(hud.mpRoom)}`;
      const flashCopied = () => {
        if (!mountedRef.current) return;
        if (mpCopyTimer.current !== null) window.clearTimeout(mpCopyTimer.current);
        setMpCopied(true);
        g.current?.mpNotifyCopy(hud.mpRoom);
        mpCopyTimer.current = window.setTimeout(() => {
          mpCopyTimer.current = null;
          if (mountedRef.current) setMpCopied(false);
        }, 1500);
      };
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(invite).then(
          () => {
            if (!mountedRef.current) return;
            setMpInviteFallback(null);
            flashCopied();
          },
          () => {
            if (!mountedRef.current) return;
            setMpInviteFallback(invite);
          },
        );
      } else {
        setMpInviteFallback(invite);
      }
      return;
    }
    if (hud.mpStatus === "fallback") {
      g.current?.mpReconnect();
      return;
    }
    const urlJoin = parseJoinRoomParam(window.location.search);
    g.current?.mpConnect(urlJoin || "PUBLIC");
  };

  const mpPillLabel = mpCopied
    ? "Copied!"
    : hud.mpStatus === "online"
      ? `Online · ${hud.mpRoom} (${hud.mpHumans}/32)`
      : hud.mpStatus === "connecting"
        ? `Joining ${hud.mpRoom || "PUBLIC"}...`
        : hud.mpStatus === "fallback"
          ? `Reconnect · ${hud.mpLastRoom || "PUBLIC"}`
          : "Solo";

  return (
    <div ref={wrapRef} className="game-root">
      <canvas ref={canvasRef} id="game" width={960} height={540} />

      {playing && hud.screen !== "map" && (
        <div
          className={hudActive ? "hud" : "hud hud-inactive"}
          aria-hidden={!hudActive}
          inert={!hudActive ? true : undefined}
        >
          <div className="hud-left">
            <div className="hud-chips-row">
              <div className="hud-chip cash">
                ${hud.cash}
              </div>
              <div className="hud-chip">{hud.vehicle}</div>
              <button
                type="button"
                className={`mp-pill ${hud.mpStatus}`}
                onClick={handleMpPillClick}
                title={
                  hud.mpStatus === "online"
                    ? "Copy ?join invite link"
                    : hud.mpStatus === "fallback"
                      ? `Reconnect to ${hud.mpLastRoom || "PUBLIC"}`
                      : "Join 32-player world room"
                }
              >
                <span className="mp-dot" aria-hidden="true" />
                <span>{mpPillLabel}</span>
              </button>
              {hud.mpStatus === "online" && (
                <button
                  type="button"
                  className="mp-leave"
                  aria-label="Leave multiplayer room"
                  title="Switch to Solo"
                  onClick={() => {
                    setMpInviteFallback(null);
                    g.current?.mpDisconnect();
                  }}
                >
                  ×
                </button>
              )}
            </div>
            {mpInviteFallback && hud.mpStatus === "online" && (
              <div className="mp-invite-fallback">
                <input
                  type="text"
                  readOnly
                  value={mpInviteFallback}
                  aria-label="Invite link"
                  onFocus={(e) => e.currentTarget.select()}
                  onClick={(e) => e.currentTarget.select()}
                />
                <button
                  type="button"
                  aria-label="Close invite link"
                  onClick={() => setMpInviteFallback(null)}
                >
                  ×
                </button>
              </div>
            )}
            <div className="wanted" aria-label="wanted level">
              {Array.from({ length: 5 }, (_, i) => (
                <span key={i} className={i < hud.wanted ? "star on" : "star"} />
              ))}
              {hud.wanted > 0 && hud.heatLabel && (
                <span className="heat-tier-tag">{hud.heatLabel}</span>
              )}
            </div>
            {hud.wanted > 0 && (
              <div className={`heat-meter ${pursuitState}`}>
                <span>{pursuitLabel}</span>
                <div className="heat-track">
                  <div className="heat-fill" style={{ width: `${pursuitPct}%` }} />
                </div>
              </div>
            )}
            {hud.screen === "play" && (hud.driftCharge > 0.05 || hud.boostLeft > 0) && (
              <div className={"drift-meter" + (driftState !== "DRIFT" ? " ready" : "")}>
                {driftState}
                <div>
                  <span style={{ transform: `scaleX(${driftFill})` }} />
                </div>
              </div>
            )}
            {(hud.turboMode || hud.sillyMode) && (
              <div className="mode-badges">
                {hud.turboMode && <span className="badge-turbo">TURBO</span>}
                {hud.sillyMode && <span className="badge-silly">SILLY</span>}
              </div>
            )}
            <div style={{ fontSize: "clamp(9px, 1vw, 12px)", fontWeight: 700 }}>
              Ridge City · Greater Mayhem District
            </div>
            <div className="hud-meta">
              <span style={{ color: DISTRICTS.find(d => d.name === hud.district)?.neon }}>{hud.district}</span>
              <span>{clockLabel(hud.hour)}</span>
              <span>{Math.round(hud.speed)} MPH</span>
            </div>
          </div>
          <div className="hud-mission">
            <div className={"mission-label" + (hud.jobLabel === "FREE" ? " free" : "")}>{hud.jobLabel}</div>
            {hud.dispatchFlavor && (
              <div className="hud-meta" style={{ marginTop: 2 }}>{hud.dispatchFlavor}</div>
            )}
            <div className="mission-text">{hud.jobText}</div>
            {hud.navDist != null && hud.screen === "play" && hud.onClock && (
              <div className="nav-line">
                <span className={`nav-arrow${hud.jobText?.includes("Mack") || hud.mackNext?.includes("Mack") ? " nav-pulse" : ""}`} style={{ transform: `rotate(${hud.navAngle + Math.PI / 2}rad)` }} />
                <span>{hud.navDist} m</span>
              </div>
            )}
            <div className="hud-meta tight">
              <span>District Control {hud.control}/{DISTRICTS.length}</span>
              <span>District Intel · {hud.intel}</span>
            </div>
            <div role="progressbar" aria-label="District control" aria-valuenow={hud.control}
              aria-valuemin={0} aria-valuemax={DISTRICTS.length}
              style={{ display: "flex", gap: 3, marginTop: 4 }}>
              {DISTRICTS.map((d) => {
                const owned = hud.controlledDistricts.includes(d.name);
                const active = hud.district === d.name;
                return (
                  <span
                    key={d.name}
                    title={`${d.name} (${d.crew})`}
                    style={{
                      flex: 1,
                      height: 4,
                      background: owned ? d.neon : active ? `${d.neon}66` : "#536175",
                    }}
                  />
                );
              })}
            </div>
          </div>
        </div>
      )}

      {hud.toast && <div className="toast">{hud.toast}</div>}
      {hud.hint && hud.screen === "play" && <div className="hint">{hud.hint}</div>}

      {hud.screen === "play" && (
        <div className="controls-hint">
          <span>WASD, arrows, or the stick</span>
          <span>E jack / bail</span>
          <span>SPACE act</span>
          <span>SHIFT slide</span>
          <span>H horn</span>
          <span>M map</span>
          <span>R radio</span>
        </div>
      )}

      {playing && hud.screen === "play" && (
        <div className="hud-tools">
          <button type="button" className="icon-btn" onClick={() => g.current?.toggleMap()} aria-label="Map">
            <MapIcon size={18} />
          </button>
          <button type="button" className="icon-btn" onClick={() => g.current?.pause()} aria-label="Settings">
            <Settings size={18} />
          </button>
        </div>
      )}

      {hud.screen === "play" && (
        <div className="mobile-controls">
          <Stick game={g} />
          <div className="action-btns">
            <div className="cmd-row">
              <button type="button" className="act sm radio" aria-label="Radio" {...padHold(g, "KeyR", holdTracker)}>
                <Radio size={18} />
                RADIO
              </button>
              <button type="button" className="act sm map" aria-label="Map" {...padHold(g, "KeyM", holdTracker)}>
                <MapIcon size={18} />
                MAP
              </button>
              <button type="button" className="act sm" aria-label="Horn" onClick={() => g.current?.horn()}>
                HORN
              </button>
            </div>
            <div className="cmd-row">
              <button type="button" className="act sm brake" aria-label={hud.vehicle === "ON FOOT" ? "Brake" : "Slide"} {...padHold(g, "ShiftLeft", holdTracker)}>
                {hud.vehicle === "ON FOOT" ? "BRAKE" : "SLIDE"}
              </button>
              <button type="button" className="act jack" aria-label="Jack or bail" {...padHold(g, "KeyE", holdTracker)}>
                JACK
              </button>
            </div>
            <button type="button" className="act go" aria-label="Act" {...padHold(g, "Space", holdTracker)}>
              ACT
            </button>
          </div>
        </div>
      )}

      {hud.screen === "start" && (
        <div className="overlay start">
          <div className="start-card">
            <div className="kicker">Ridge City · Greater Mayhem District</div>
            <h1>RIDGE CITY</h1>
            <p className="tagline">Four districts. One crew.</p>
            <p className="blurb">
              Take the wheel for Mayhem City Dispatch. Run deliveries, shake patrols and
              race the clock to win each district for your crew.
            </p>
            <button className="btn primary dispatch" type="button" onClick={() => g.current?.startDispatch()}>
              Mayhem City Dispatch
            </button>
            <p className="fine">Or meet Mack on foot to start the story.</p>
            <div className="mode-row">
              <button type="button" className="btn ghost" onClick={() => g.current?.start("beginner")}>
                Beginner
              </button>
              <button type="button" className="btn ghost" onClick={() => g.current?.start("experienced")}>
                Experienced
              </button>
              {hud.hasSave && (
                <button type="button" className="btn ghost" onClick={() => g.current?.continue()}>
                  Continue{stamp ? ` · ${stamp}` : ""}
                </button>
              )}
              <button type="button" className="btn ghost" onClick={() => g.current?.openSettings()}>
                Settings
              </button>
            </div>
            <p className="fine">
              WASD / arrows to drive · Shift to drift · Point the stick to steer · Esc to pause
            </p>
            <p className="legal-links">
              <a href="https://icf.games/privacy" target="_blank" rel="noopener noreferrer">
                Privacy
              </a>
              <span aria-hidden="true"> · </span>
              <a href="https://icf.games/tos" target="_blank" rel="noopener noreferrer">
                Terms
              </a>
              <span aria-hidden="true"> · </span>
              <a href="mailto:nick@icf.games">
                Contact
              </a>
            </p>
          </div>
        </div>
      )}

      {hud.screen === "bust" && (
        <div className="overlay">
          <div className="start-card bust">
            <div className="kicker">RIDGE CITY PD</div>
            <h2>ARRESTED</h2>
            <p className="blurb">{hud.bustDetail || "Caught. They kept some of the take."}</p>
            <button type="button" className="btn primary" onClick={() => g.current?.respawn()}>
              Walk from lockup
            </button>
          </div>
        </div>
      )}

      {(hud.screen === "pause" || hud.screen === "settings") && (
        <div className="overlay">
          <div className="start-card">
            <div className="kicker">{hud.screen === "settings" ? "OPTIONS" : "PAUSED"}</div>
            <h2>SETTINGS</h2>
            {hud.screen === "pause" && (
              <>
                <p className="blurb">
                  ${hud.cash} on you · {hud.respect} jobs in · {hud.district}<br />
                  {hud.radioName} · {hud.envelopes}/{hud.envelopesTotal} envelopes
                </p>
                <div className="jobs-strip">
                  <div>
                    <span>NOW</span> {hud.jobLabel} · {hud.jobText}
                  </div>
                  <div>
                    <span>MACK</span> {hud.mackNext}
                  </div>
                  {hud.saveNote && (
                    <div>
                      <span>FILE</span> {hud.saveNote}
                    </div>
                  )}
                </div>
                <div className="mp-pause-box">
                  <div className="mp-pause-head">
                    <span className="set-label">
                      <Users size={15} />
                      WORLD MULTIPLAYER (32-PLAYER)
                    </span>
                    <span className="mp-pause-status">
                      {hud.mpStatus === "online"
                        ? `${hud.mpRoom} · ${hud.mpHumans}/32`
                        : hud.mpStatus === "connecting"
                          ? `JOINING ${hud.mpRoom || "PUBLIC"}...`
                          : hud.mpStatus === "fallback"
                            ? `DISCONNECTED · ${hud.mpLastRoom || "PUBLIC"}`
                            : "SOLO"}
                    </span>
                  </div>
                  <div className="mp-pause-actions">
                    {hud.mpStatus === "fallback" && (
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => g.current?.mpReconnect()}
                      >
                        Reconnect {hud.mpLastRoom || "PUBLIC"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => g.current?.mpConnect("PUBLIC")}
                    >
                      Public Room
                    </button>
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => g.current?.mpConnect(generateRoomCode())}
                    >
                      New Private Room
                    </button>
                    {hud.mpStatus === "online" && (
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => g.current?.mpDisconnect()}
                      >
                        Go Solo
                      </button>
                    )}
                  </div>
                  <div className="mp-join-row">
                    <input
                      type="text"
                      maxLength={10}
                      value={joinInput}
                      onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
                      placeholder="ROOM CODE"
                      aria-label="Room code"
                      className="mp-code-input"
                    />
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => {
                        const code = joinInput.trim().toUpperCase();
                        if (isValidRoomCode(code)) {
                          g.current?.mpConnect(code);
                          setJoinInput("");
                        }
                      }}
                    >
                      Join Code
                    </button>
                  </div>
                </div>
              </>
            )}
            {hud.screen === "settings" && <p className="blurb">Sound and radio start on. Turn them off here; the choice is saved.</p>}
            <div className="settings-list">
              <button type="button" className="set-row" onClick={() => g.current?.setMuted(!hud.muted)}>
                <span className="set-label">
                  {hud.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                  Sound
                </span>
                <span className={hud.muted ? "set-val off" : "set-val on"}>{hud.muted ? "Off" : "On"}</span>
              </button>
              <button type="button" className="set-row" onClick={() => g.current?.setMusic(!hud.music)}>
                <span className="set-label">
                  <Volume1 size={16} />
                  Radio
                </span>
                <span className={!hud.music ? "set-val off" : "set-val on"}>{hud.music ? "On" : "Off"}</span>
              </button>
              <button type="button" className="set-row" onClick={() => g.current?.setShake(!hud.shake)}>
                <span className="set-label">Camera shake</span>
                <span className={hud.shake ? "set-val on" : "set-val off"}>{hud.shake ? "On" : "Off"}</span>
              </button>
            </div>
            <div className="mode-row">
              {hud.screen === "pause" ? (
                <>
                  <button type="button" className="btn primary" onClick={() => g.current?.pause()}>
                    Resume
                  </button>
                  <button type="button" className="btn ghost" onClick={() => g.current?.saveGame()}>
                    Save game
                  </button>
                  <button type="button" className="btn ghost" onClick={() => g.current?.toggleMap()}>
                    Map
                  </button>
                </>
              ) : (
                <button type="button" className="btn primary" onClick={() => g.current?.openSettings()}>
                  Back
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {hud.screen === "garage" && (
        <div className="overlay">
          <div className="start-card">
            <div className="kicker">MACK'S LOT</div>
            <h2>GARAGE</h2>
            <p className="blurb">Duck in to lose heat. Buy a beater, paint the one you're in, or get back on the street.</p>
            <div className="catalog">
              {CATALOG.map((c) => {
                // Dim cars you can't afford yet and say how much more you need.
                // A tap still reaches buyCar, which shows the NOT ENOUGH toast.
                const short = c.price - hud.cash;
                return (
                  <button
                    key={c.type}
                    type="button"
                    className={short > 0 ? "cat-row cant" : "cat-row"}
                    aria-disabled={short > 0 ? true : undefined}
                    aria-label={short > 0 ? `${c.type}, $${c.price}, need $${short} more` : undefined}
                    onClick={() => g.current?.buyCar(c.type)}
                  >
                    <span>{c.type.toUpperCase()}</span>
                    <span className="cat-price">
                      {short > 0 && <span className="cat-need">Need ${short} more</span>}
                      <span>${c.price}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="mode-row">
              <button
                type="button"
                className={hud.cash < 80 ? "btn ghost cant" : "btn ghost"}
                aria-disabled={hud.cash < 80 ? true : undefined}
                onClick={() => g.current?.paintCar()}
              >
                Paint $80
              </button>
              <button type="button" className="btn primary" onClick={() => g.current?.closeOverlay()}>
                Back
              </button>
            </div>
          </div>
        </div>
      )}

      {hud.screen === "map" && (
        <button type="button" className="map-close" onClick={() => g.current?.closeOverlay()}>
          Close map
        </button>
      )}
    </div>
  );
}
