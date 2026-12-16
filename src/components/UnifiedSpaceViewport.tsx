import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  RotateCcw,
  Telescope,
  Compass,
  Flame,
  Zap,
  Thermometer,
} from 'lucide-react';
import {
  NT,
  LT0,
  DLT,
  bbL,
  bbR,
  bbG,
  bbB,
  lumAt,
  colAt,
  tm,
  f3,
} from '../engine/blackbody';
import { mulberry32 } from '../engine/prng';
import {
  evaluateHybridShipAt,
  R_SUN_LY,
  type FlightPhaseId,
} from '../engine/relativity';
import { getSectorStars, generateStarSystem } from '../engine/galaxyGen';
import {
  DAY_SEC,
  MU_SUN_SI,
  buildSystemGravityMap,
  stateToKeplerElements,
  universalKeplerPropagate,
  vNorm,
  vNormalize,
} from '../engine/orbitalPhysics';
import {
  computeTrueScaleSnapshot,
  formatAngularDiameter,
  formatDistanceKm,
  type TrueScaleBody,
} from '../engine/trueScale';
import {
  computePointPlanetSplat,
  projectSphereBounds,
  renderCometTail,
  renderResolvedPlanet,
  renderTrueScaleStar,
  type CameraBasis,
  type VisorRenderMode,
} from '../engine/planetRenderer';
import { shipAudio } from '../engine/sound';
import type {
  ActiveInterstellarFlight,
  EngineMode,
  GameState,
  OrbitalControlMode,
  OrbitalShipState,
  SasMode,
} from '../types/game';

export interface UnifiedSpaceViewportProps {
  state: GameState;
  mode: 'system' | 'interstellar';
  selectedBodyId?: string;
  onSelectBody?: (bodyId: string) => void;
  /** Incrementing this counter triggers a smooth camera slew onto selectedBodyId */
  slewNonce?: number;
  /** Optional interstellar callbacks (used in [2] ПЕРЕЛЁТ) */
  onUpdateFlight?: (updater: (flight: ActiveInterstellarFlight) => ActiveInterstellarFlight) => void;
  onArrive?: () => void;
  onTriggerIncident?: (beta: number, tau: number) => void;
  /** Optional en-route dark-space rogue proximity check during interstellar flight */
  onEnRouteRogueCheck?: (progressFrac: number, currentTau: number) => void;
  /** Optional orbital manual flight controls (used in [3] СИСТЕМА) */
  onSetControlMode?: (mode: OrbitalControlMode) => void;
  onSetSasMode?: (sas: SasMode) => void;
  onSetEngineMode?: (engine: EngineMode) => void;
  onSetThrottle?: (throttle: number) => void;
  onManualAttitude?: (dPitchRad: number, dYawRad: number) => void;
  /** Optional external tau ref shared with RelativisticViewport HUD */
  liveTauRef?: React.MutableRefObject<number>;
  /** Optional callback ticked at ~8Hz during interstellar flight for React HUD sync */
  onFlightHudTick?: () => void;
  /** Optional floating top-left labels (rendered directly over space, no panel) */
  topLeftOverlay?: React.ReactNode;
  /** Optional floating top-right primary action button(s) (rendered directly over space) */
  topRightAction?: React.ReactNode;
  /** Optional floating bottom overlay (rendered directly over space) */
  bottomOverlay?: React.ReactNode;
  /** When true, omits outer border for full-bleed edge-to-edge space window */
  frameless?: boolean;
  /** Optional class name for the outer container */
  className?: string;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const BASE_FOV_DEG = 90;
const BASE_FOV_RAD = BASE_FOV_DEG * DEG2RAD;
const MIN_FOV_RAD = 0.05 * DEG2RAD; // 0.05° telescope extreme zoom (~2292×)
const MAX_FOV_RAD = 110 * DEG2RAD; // 110° wide window view
const ZOOM_PRESETS = [1, 10, 100, 500] as const;

const BASEV = 2;
const BASEB = 1;
const BG32 = 0xff0a0504; // #04050a in ABGR
const BG32_IR = 0xff160805; // deep cool dark-navy IR background in ABGR

interface StarFieldBuffers {
  N: number;
  sx: Float32Array;
  sy: Float32Array;
  sz: Float32Array;
  sU: Float32Array;
  sL0: Float32Array;
  sLum: Float32Array;
  sK: Float32Array;
  r0: number;
}

interface ScreenHitTarget {
  id: string;
  sx: number;
  sy: number;
  hitR: number;
}

function wrapAngleRad(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

function formatShortBodyName(name: string): string {
  return name
    .replace(' (спутник Юпитера)', '')
    .replace(' (спутник Сатурна)', '')
    .replace(' (орбита сбора)', '')
    .replace(' (Колыбель)', '')
    .replace(' (центр наблюдения)', '');
}

function formatFovDeg(fovDeg: number): string {
  if (fovDeg >= 10) return `${fovDeg.toFixed(1)}°`;
  if (fovDeg >= 1) return `${fovDeg.toFixed(2)}°`;
  return `${fovDeg.toFixed(3)}°`;
}

function formatMag(mag: number): string {
  if (mag >= 100) return `${Math.round(mag)}×`;
  if (mag >= 10) return `${mag.toFixed(0)}×`;
  return `${mag.toFixed(1)}×`;
}

function formatSpeedKms(kms: number): string {
  if (kms >= 10000) return `${Math.round(kms).toLocaleString('ru-RU')} км/с`;
  if (kms >= 100) return `${kms.toFixed(0)} км/с`;
  return `${kms.toFixed(2)} км/с`;
}

export const UnifiedSpaceViewport: React.FC<UnifiedSpaceViewportProps> = ({
  state,
  mode,
  selectedBodyId,
  onSelectBody,
  slewNonce = 0,
  onUpdateFlight,
  onArrive,
  onTriggerIncident,
  onEnRouteRogueCheck,
  onSetControlMode,
  onSetSasMode,
  onSetEngineMode,
  onSetThrottle,
  onManualAttitude,
  liveTauRef: externalTauRef,
  onFlightHudTick,
  topLeftOverlay,
  topRightAction,
  bottomOverlay,
  frameless = false,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 1280, h: 720 });
  const W = canvasSize.w;
  const H = canvasSize.h;
  const VW = W;
  const VH = H;

  const [starCount, setStarCount] = useState<number>(10000);
  const [bolometric, setBolometric] = useState<boolean>(false);
  const [visorMode, setVisorMode] = useState<VisorRenderMode>('OPTICAL');
  const [showHud, setShowHud] = useState<boolean>(true);
  const [camMode, setCamMode] = useState<'TRACK' | 'NOSE' | 'FREE'>(
    mode === 'system' ? 'TRACK' : 'FREE'
  );
  const trackTarget = camMode === 'TRACK';
  const [hudReadout, setHudReadout] = useState<{
    fovDeg: number;
    mag: number;
    line1: string;
    line2: string;
    hint: string;
  }>({
    fovDeg: BASE_FOV_DEG,
    mag: 1,
    line1: '',
    line2: '',
    hint: 'Мышь — обзор · Колесо — зум (110°–0.05°) · Клик — выбор · 2×клик — навести',
  });

  // Dynamically match canvas pixel buffer to full container dimensions (zero letterboxing)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      const nextW = Math.max(320, Math.min(1920, Math.round(rect.width)));
      const nextH = Math.max(240, Math.min(1200, Math.round(rect.height)));
      setCanvasSize((prev) =>
        Math.abs(prev.w - nextW) > 1 || Math.abs(prev.h - nextH) > 1
          ? { w: nextW, h: nextH }
          : prev
      );
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Camera state kept in refs for zero-GC 60 FPS rendering
  const camRef = useRef({
    yaw: 0,
    pitch: 0,
    hfov: BASE_FOV_RAD,
    targetYaw: null as number | null,
    targetPitch: null as number | null,
    targetHfov: null as number | null,
  });
  const dragRef = useRef<{ x: number; y: number; startX: number; startY: number; moved: boolean } | null>(null);
  const hitTargetsRef = useRef<ScreenHitTarget[]>([]);

  // Reusable ImageData & Uint32Array buffers
  const imgBufRef = useRef<{
    w: number;
    h: number;
    img: ImageData;
    buf: Uint8ClampedArray;
    b32: Uint32Array;
  } | null>(null);

  const starsRef = useRef<StarFieldBuffers | null>(null);

  const internalTauRef = useRef<number>(state.interstellarFlight?.tau ?? 0);
  const tauRef = externalTauRef ?? internalTauRef;

  const stars = useMemo(() => getSectorStars(), []);
  const currentStar = useMemo(
    () => stars.find((s) => s.id === state.currentStarId) || stars[0],
    [stars, state.currentStarId]
  );
  const currentSystem = useMemo(() => generateStarSystem(currentStar), [currentStar]);
  const gravMap = useMemo(
    () => buildSystemGravityMap(currentStar, currentSystem),
    [currentStar, currentSystem]
  );

  // Sub-frame interpolation timestamp for silky 60 FPS analytical Kepler coasting
  const lastStateMsRef = useRef<number>(performance.now());
  useEffect(() => {
    lastStateMsRef.current = performance.now();
  }, [state.systemDay, state.orbital]);

  // Live refs for RAF loop
  const liveRef = useRef({
    state,
    mode,
    selectedBodyId: selectedBodyId ?? state.currentBodyId,
    currentStar,
    currentSystem,
    gravMap,
    bolometric,
    visorMode,
    showHud,
    camMode,
    onSelectBody,
    onUpdateFlight,
    onArrive,
    onTriggerIncident,
    onEnRouteRogueCheck,
    onFlightHudTick,
  });
  liveRef.current = {
    state,
    mode,
    selectedBodyId: selectedBodyId ?? state.currentBodyId,
    currentStar,
    currentSystem,
    gravMap,
    bolometric,
    visorMode,
    showHud,
    camMode,
    onSelectBody,
    onUpdateFlight,
    onArrive,
    onTriggerIncident,
    onEnRouteRogueCheck,
    onFlightHudTick,
  };

  const flightKey = state.interstellarFlight
    ? `${state.interstellarFlight.fromStarId}->${state.interstellarFlight.toStarId}`
    : `sys-${state.currentStarId}`;

  useEffect(() => {
    tauRef.current = state.interstellarFlight?.tau ?? 0;
  }, [flightKey, tauRef]);

  // Helper: compute exact world direction (yaw, pitch) from ship to a body in the current system
  const computeAimAnglesForBody = useCallback((targetId: string): { yaw: number; pitch: number } | null => {
    const { state: st, currentStar: cStar, currentSystem: cSys } = liveRef.current;
    if (st.interstellarFlight) {
      return { yaw: 0, pitch: 0 };
    }
    const snap = computeTrueScaleSnapshot(
      cStar,
      cSys,
      st.systemDay,
      st.currentBodyId,
      st.orbitRegime,
      st.intraTransfer,
      st.orbital
    );
    const entry = snap.byId.get(targetId) || snap.byId.get(st.currentBodyId);
    if (!entry) return null;
    const dx = entry.xKm - snap.shipXKm;
    const dy = entry.yKm - snap.shipYKm;
    const dz = entry.zKm - snap.shipZKm;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return null;
    const yaw = Math.atan2(dx / len, dz / len);
    const pitch = Math.asin(Math.max(-1, Math.min(1, dy / len)));
    return { yaw, pitch };
  }, []);

  // On initial mount or system change in system mode, aim directly at the current orbited body
  const initialAimKey = `${mode}-${state.currentStarId}-${Boolean(state.interstellarFlight)}`;
  useEffect(() => {
    if (state.interstellarFlight) {
      camRef.current.yaw = 0;
      camRef.current.pitch = 0;
      camRef.current.targetYaw = null;
      camRef.current.targetPitch = null;
      return;
    }
    const aim = computeAimAnglesForBody(selectedBodyId ?? state.currentBodyId);
    if (aim) {
      camRef.current.yaw = aim.yaw;
      camRef.current.pitch = aim.pitch;
      camRef.current.targetYaw = null;
      camRef.current.targetPitch = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAimKey]);

  // Smooth slew when parent increments slewNonce
  const prevSlewRef = useRef<number>(slewNonce);
  useEffect(() => {
    if (slewNonce !== prevSlewRef.current) {
      prevSlewRef.current = slewNonce;
      const aim = computeAimAnglesForBody(selectedBodyId ?? state.currentBodyId);
      if (aim) {
        camRef.current.targetYaw = aim.yaw;
        camRef.current.targetPitch = aim.pitch;
        setCamMode('TRACK');
      }
    }
  }, [slewNonce, selectedBodyId, state.currentBodyId, computeAimAnglesForBody]);

  // Manual flight keyboard shortcuts (W/S/A/D pitch/yaw, Shift/Ctrl throttle, X cutoff)
  useEffect(() => {
    if (mode !== 'system' || state.interstellarFlight || state.orbitRegime === 'SURFACE') return;
    if (state.orbital?.controlMode !== 'MANUAL') return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (k === 'w' || e.key === 'ArrowUp') {
        e.preventDefault();
        onManualAttitude?.(0.06, 0);
      } else if (k === 's' || e.key === 'ArrowDown') {
        e.preventDefault();
        onManualAttitude?.(-0.06, 0);
      } else if (k === 'a' || e.key === 'ArrowLeft') {
        e.preventDefault();
        onManualAttitude?.(0, -0.06);
      } else if (k === 'd' || e.key === 'ArrowRight') {
        e.preventDefault();
        onManualAttitude?.(0, 0.06);
      } else if (e.key === 'Shift') {
        onSetThrottle?.(Math.min(1, (state.orbital?.throttle ?? 0) + 0.1));
      } else if (e.key === 'Control') {
        onSetThrottle?.(Math.max(0, (state.orbital?.throttle ?? 0) - 0.1));
      } else if (k === 'x') {
        onSetThrottle?.(0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    mode,
    state.interstellarFlight,
    state.orbitRegime,
    state.orbital?.controlMode,
    state.orbital?.throttle,
    onManualAttitude,
    onSetThrottle,
  ]);

  // Generate 3D starfield (Milky Way + field + real sector stars)
  useEffect(() => {
    const flight = state.interstellarFlight;
    const fromStar =
      stars.find((s) => s.id === (flight?.fromStarId ?? state.currentStarId)) || stars[0];
    const toStar = flight ? stars.find((s) => s.id === flight.toStarId) : null;

    const L = flight ? flight.plan.L : 10;
    const T_T = flight ? flight.targetTempK : fromStar.tempK;
    const U_T = (Math.log(Math.max(300, T_T)) - LT0) / DLT;
    const L0_T = lumAt(U_T);

    // Orthonormal flight/system basis
    let ezx = 0;
    let ezy = 0;
    let ezz = 1;
    if (toStar && fromStar && toStar.id !== fromStar.id) {
      const dx = toStar.x - fromStar.x;
      const dy = toStar.y - fromStar.y;
      const dz = toStar.z - fromStar.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      ezx = dx / len;
      ezy = dy / len;
      ezz = dz / len;
    }
    const upx = Math.abs(ezz) < 0.9 ? 0 : 1;
    const upy = 0;
    const upz = Math.abs(ezz) < 0.9 ? 1 : 0;
    let exx = upy * ezz - upz * ezy;
    let exy = upz * ezx - upx * ezz;
    let exz = upx * ezy - upy * ezx;
    const exLen = Math.hypot(exx, exy, exz) || 1;
    exx /= exLen;
    exy /= exLen;
    exz /= exLen;
    const eyx = ezy * exz - ezz * exy;
    const eyy = ezz * exx - ezx * exz;
    const eyz = ezx * exy - ezy * exx;

    const realOthers = stars.filter(
      (s) => s.id !== fromStar.id && (!toStar || s.id !== toStar.id)
    );

    const N = starCount;
    const Rc = 40;
    const zm = 40;
    const band = 0.28;
    const c40 = Math.cos(0.7);
    const s40 = Math.sin(0.7);
    const nDens = (N * (1 - band)) / (Math.PI * Rc * Rc * (L + 2 * zm));
    const r0 = Math.cbrt(45 / (Math.PI * nDens));

    const sx = new Float32Array(N);
    const sy = new Float32Array(N);
    const sz = new Float32Array(N);
    const sU = new Float32Array(N);
    const sL0 = new Float32Array(N);
    const sLum = new Float32Array(N);
    const sK = new Float32Array(N);

    const rnd = mulberry32(2024 ^ (toStar?.seed ?? fromStar.seed));
    const gauss = () => {
      let u = 0;
      for (let k = 0; k < 6; k++) u += rnd();
      return (u - 3) * 1.41421356;
    };

    const realCount = Math.min(realOthers.length, N);
    for (let i = 0; i < realCount; i++) {
      const s = realOthers[i];
      const rx = s.x - fromStar.x;
      const ry = s.y - fromStar.y;
      const rz = s.z - fromStar.z;
      sx[i] = rx * exx + ry * exy + rz * exz;
      sy[i] = rx * eyx + ry * eyy + rz * eyz;
      sz[i] = rx * ezx + ry * ezy + rz * ezz;
      const T = Math.max(2500, s.tempK);
      const u = (Math.log(T) - LT0) / DLT;
      sU[i] = u;
      sL0[i] = lumAt(u);
      sLum[i] = Math.min(3.5, 0.45 + 0.65 * Math.pow(Math.max(0.01, s.luminositySolar), 0.25));
      sK[i] = Math.pow(T / T_T, 4) * Math.exp(L0_T - sL0[i]) * BASEB;
    }

    for (let i = realCount; i < N; i++) {
      if (rnd() < band) {
        const u = (rnd() * 2 - 1) * Rc;
        const d = 3 * gauss();
        sx[i] = u * c40 - d * s40;
        sy[i] = u * s40 + d * c40;
      } else {
        const rr = Rc * Math.sqrt(rnd());
        const ph = 6.2832 * rnd();
        sx[i] = rr * Math.cos(ph);
        sy[i] = rr * Math.sin(ph);
      }
      sz[i] = -zm + rnd() * (L + 2 * zm);
      const T = 3000 + 18000 * Math.pow(rnd(), 2.2);
      const u = (Math.log(T) - LT0) / DLT;
      sU[i] = u;
      sL0[i] = lumAt(u);
      sLum[i] = 0.12 + 0.88 * Math.pow(rnd(), 2.5);
      sK[i] = Math.pow(T / T_T, 4) * Math.exp(L0_T - sL0[i]) * BASEB;
    }

    starsRef.current = { N, sx, sy, sz, sU, sL0, sLum, sK, r0 };
  }, [starCount, flightKey, stars, state.currentStarId, state.interstellarFlight]);

  // Main unified 60 FPS Canvas 2D render & simulation loop
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    if (!imgBufRef.current || imgBufRef.current.w !== W || imgBufRef.current.h !== H) {
      const img = ctx.createImageData(W, H);
      const buf = img.data;
      const b32 = new Uint32Array(buf.buffer);
      imgBufRef.current = { w: W, h: H, img, buf, b32 };
    }

    const { img, buf, b32 } = imgBufRef.current;

    function splat(
      x: number,
      y: number,
      rc: number,
      r: number,
      g: number,
      b: number,
      rh: number,
      ah: number,
      xmax: number,
      ymax: number
    ) {
      const R = rh > 0 ? rh : rc + 0.5;
      const x0 = Math.max(0, Math.floor(x - R - 0.5));
      const x1 = Math.min(xmax, Math.ceil(x + R - 0.5));
      const y0 = Math.max(0, Math.floor(y - R - 0.5));
      const y1 = Math.min(ymax, Math.ceil(y + R - 0.5));
      if (x0 > x1 || y0 > y1) return;
      const e = rc + 0.5;
      const rh2 = rh * rh;
      for (let yy = y0; yy <= y1; yy++) {
        const dy = yy + 0.5 - y;
        const dy2 = dy * dy;
        let idx = (yy * W + x0) * 4;
        for (let xx = x0; xx <= x1; xx++, idx += 4) {
          const dx = xx + 0.5 - x;
          const d2 = dx * dx + dy2;
          let w = e - Math.sqrt(d2);
          if (w > 1) w = 1;
          if (rh > 0 && d2 < rh2) {
            const q = 1 - d2 / rh2;
            w += ah * q * q;
          }
          if (w <= 0) continue;
          buf[idx] += r * w;
          buf[idx + 1] += g * w;
          buf[idx + 2] += b * w;
        }
      }
    }

    function drawCornerBrackets(
      c: CanvasRenderingContext2D,
      cx: number,
      cy: number,
      halfSize: number,
      armLen: number,
      color: string,
      lineWidth: number
    ) {
      const hs = halfSize;
      const a = Math.min(armLen, hs * 0.75);
      c.strokeStyle = color;
      c.lineWidth = lineWidth;
      c.beginPath();
      // Top-left
      c.moveTo(cx - hs, cy - hs + a);
      c.lineTo(cx - hs, cy - hs);
      c.lineTo(cx - hs + a, cy - hs);
      // Top-right
      c.moveTo(cx + hs - a, cy - hs);
      c.lineTo(cx + hs, cy - hs);
      c.lineTo(cx + hs, cy - hs + a);
      // Bottom-right
      c.moveTo(cx + hs, cy + hs - a);
      c.lineTo(cx + hs, cy + hs);
      c.lineTo(cx + hs - a, cy + hs);
      // Bottom-left
      c.moveTo(cx - hs + a, cy + hs);
      c.lineTo(cx - hs, cy + hs);
      c.lineTo(cx - hs, cy + hs - a);
      c.stroke();
    }

    let rafId = 0;
    let lastTs = 0;
    let lastReactSync = 0;
    let lastZoomSync = 0;
    let lastRogueCheck = 0;
    let arrivedNotified = false;

    function drawFrame(dtSec: number) {
      const sf = starsRef.current;
      if (!sf || !ctx) return;

      const {
        state: st,
        selectedBodyId: selId,
        currentStar: cStar,
        currentSystem: cSys,
        gravMap: gMap,
        bolometric: bol,
        visorMode: vMode,
        showHud: hudOn,
        camMode: cMode,
      } = liveRef.current;

      const flight = st.interstellarFlight;
      const isInterstellarActive = Boolean(flight);

      // Analytical sub-frame Kepler smoothing (0 drift, silky 60 FPS motion between 25 Hz state ticks)
      let visualDay = st.systemDay;
      let visualOrbital: OrbitalShipState | null = st.orbital;
      if (
        !isInterstellarActive &&
        st.systemTimeSpeed > 0 &&
        !st.activeIncident &&
        st.orbitRegime !== 'SURFACE' &&
        st.orbital &&
        st.orbital.throttle === 0 &&
        !st.orbital.autopilot
      ) {
        const subSec = Math.min(0.08, Math.max(0, (performance.now() - lastStateMsRef.current) / 1000));
        const subDays = subSec * st.systemTimeSpeed;
        if (subDays > 0) {
          visualDay += subDays;
          const pMu = gMap.get(st.orbital.parentId)?.mu ?? MU_SUN_SI;
          const prop = universalKeplerPropagate(st.orbital.r, st.orbital.v, subDays * DAY_SEC, pMu);
          visualOrbital = { ...st.orbital, r: prop.r, v: prop.v };
        }
      }

      // Compute true-scale star system snapshot when NOT in interstellar warp
      const sysSnap = !isInterstellarActive
        ? computeTrueScaleSnapshot(
            cStar,
            cSys,
            visualDay,
            st.currentBodyId,
            st.orbitRegime,
            st.intraTransfer,
            visualOrbital
          )
        : null;

      // Smooth camera slew & active target/nose tracking
      const cam = camRef.current;
      if (!isInterstellarActive && !dragRef.current) {
        if (cMode === 'NOSE' && visualOrbital) {
          const att = vNormalize(visualOrbital.attitude);
          cam.targetYaw = Math.atan2(att.x, att.z);
          cam.targetPitch = Math.asin(Math.max(-1, Math.min(1, att.y)));
        } else if (cMode === 'TRACK' && sysSnap) {
          const tBody = sysSnap.byId.get(selId) || sysSnap.byId.get(st.currentBodyId);
          if (tBody) {
            const dx = tBody.xKm - sysSnap.shipXKm;
            const dy = tBody.yKm - sysSnap.shipYKm;
            const dz = tBody.zKm - sysSnap.shipZKm;
            const dist = Math.hypot(dx, dy, dz);
            if (dist > 1e-6) {
              cam.targetYaw = Math.atan2(dx / dist, dz / dist);
              cam.targetPitch = Math.asin(Math.max(-1, Math.min(1, dy / dist)));
            }
          }
        }
      }

      const slewRate = 1 - Math.exp(-dtSec * 9.5);
      if (cam.targetYaw !== null && cam.targetPitch !== null && !dragRef.current) {
        const dyaw = wrapAngleRad(cam.targetYaw - cam.yaw);
        const dpitch = cam.targetPitch - cam.pitch;
        if (Math.abs(dyaw) < 1e-5 && Math.abs(dpitch) < 1e-5) {
          cam.yaw = cam.targetYaw;
          cam.pitch = cam.targetPitch;
          if (cMode === 'FREE') {
            cam.targetYaw = null;
            cam.targetPitch = null;
          }
        } else {
          cam.yaw = wrapAngleRad(cam.yaw + dyaw * slewRate);
          cam.pitch = Math.max(-1.54, Math.min(1.54, cam.pitch + dpitch * slewRate));
        }
      }
      if (cam.targetHfov !== null) {
        const logCur = Math.log(cam.hfov);
        const logTgt = Math.log(cam.targetHfov);
        if (Math.abs(logTgt - logCur) < 1e-4) {
          cam.hfov = cam.targetHfov;
          cam.targetHfov = null;
        } else {
          cam.hfov = Math.exp(logCur + (logTgt - logCur) * slewRate);
        }
      }

      const { yaw, pitch, hfov } = cam;

      // Relativistic kinematics (interstellar OR in-system)
      const kin = flight
        ? evaluateHybridShipAt(flight.plan, tauRef.current)
        : {
            tau: 0,
            beta: sysSnap ? sysSnap.beta : 0,
            gamma: sysSnap ? 1 / Math.sqrt(Math.max(1e-9, 1 - sysSnap.beta * sysSnap.beta)) : 1,
            z: 0,
            t: 0,
            phase: 'ARRIVED' as FlightPhaseId,
            phaseLabel: visualOrbital?.autopilot
              ? visualOrbital.autopilot.statusLabel
              : 'ОРБИТАЛЬНОЕ ДВИЖЕНИЕ',
            liqFuelSpentFrac: 0,
            ionFuelSpentFrac: 0,
          };

      const beta = kin.beta;
      const gam = kin.gamma;
      const z = kin.z;
      const D0 = Math.sqrt((1 + beta) / (1 - beta));

      // Velocity unit vector (for aberration/Doppler in-system when beta > 0)
      let vux = 0;
      let vuy = 0;
      let vuz = 1;
      if (!isInterstellarActive && sysSnap && sysSnap.speedKms > 1e-4) {
        vux = sysSnap.shipVxKms / sysSnap.speedKms;
        vuy = sysSnap.shipVyKms / sysSnap.speedKms;
        vuz = sysSnap.shipVzKms / sysSnap.speedKms;
      }

      // Fast 32-bit full-screen background clear
      b32.fill(vMode === 'IR_THERMAL' ? BG32_IR : BG32);

      // Camera orthonormal basis
      const F = VW / 2 / Math.tan(hfov / 2);
      const mcx = VW / 2;
      const mcy = VH / 2;
      const cyw = Math.cos(yaw);
      const syw = Math.sin(yaw);
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);

      const basis: CameraBasis = {
        fx: syw * cp,
        fy: sp,
        fz: cyw * cp,
        rx: -cyw,
        ry: 0,
        rz: syw,
        ux: -syw * sp,
        uy: cp,
        uz: -cyw * sp,
      };
      const { fx, fy, fz, rx, rz, ux, uy, uz } = basis;

      const { N, sx, sy, sz, sU, sL0, sLum, sK, r0 } = sf;
      const r02 = r0 * r0;
      const rs2 = 0.16;
      const r02T = r02 * Math.pow(N / 10000, 2 / 3);

      // Zoom-aware star radius clamp so deep telescope zoom keeps pinpoint stars
      const zoomTighten = hfov < 0.25 ? Math.max(0.55, Math.sqrt(hfov / 0.25)) : 1;

      // 1. Background starfield pass (CIE 1931 + Lorentz aberration + Doppler shift)
      const useGeneralVel = !isInterstellarActive && beta > 1e-5;
      for (let i = 0; i < N; i++) {
        const dx = sx[i];
        const dy = sy[i];
        const dz = sz[i] - z;
        const r2 = dx * dx + dy * dy + dz * dz;
        const r = Math.sqrt(r2);
        if (r < 1e-6) continue;

        let nx: number;
        let ny: number;
        let nz: number;
        let D: number;

        if (isInterstellarActive) {
          // Exact relativistic +Z aberration from RelativisticViewport
          const c = dz / r;
          D = gam * (1 + beta * c);
          nz = (c + beta) / (1 + beta * c);
          const k = 1 / (r * D);
          nx = dx * k;
          ny = dy * k;
        } else if (useGeneralVel) {
          // General 3D Lorentz aberration along instantaneous in-system velocity vector
          const ox = dx / r;
          const oy = dy / r;
          const oz = dz / r;
          const vdot = ox * vux + oy * vuy + oz * vuz;
          const denom = 1 + beta * vdot;
          D = gam * denom;
          const parScale = (vdot + beta) / denom - vdot / (gam * denom);
          const invGD = 1 / (gam * denom);
          nx = ox * invGD + vux * parScale;
          ny = oy * invGD + vuy * parScale;
          nz = oz * invGD + vuz * parScale;
        } else {
          const invR = 1 / r;
          nx = dx * invR;
          ny = dy * invR;
          nz = dz * invR;
          D = 1;
        }

        const geo = (sLum[i] * r02) / (r2 + rs2);
        const u = sU[i] + (D === 1 ? 0 : Math.log(D) / DLT);

        let raw: number;
        if (bol) {
          raw = geo * D * D * sK[i];
        } else {
          if (u <= 0) continue;
          let lr: number;
          if (u >= NT - 1) lr = bbL[NT - 1] + (u - NT + 1) * DLT;
          else {
            const i0 = u | 0;
            lr = bbL[i0] + (bbL[i0 + 1] - bbL[i0]) * (u - i0);
          }
          raw = ((geo * Math.exp(lr - sL0[i])) / (D * D)) * BASEV;
        }

        const t = tm(raw);
        if (t < 0.03) continue;
        const ci = u <= 0.5 ? 0 : u >= NT - 1 ? NT - 1 : (u + 0.5) | 0;
        const cr = bbR[ci];
        const cg = bbG[ci];
        const cb = bbB[ci];

        // Optical viewport pinhole projection
        const dep = nx * fx + ny * fy + nz * fz;
        if (dep > 0.02) {
          const X = mcx + (F * (nx * rx + nz * rz)) / dep;
          const Y = mcy - (F * (nx * ux + ny * uy + nz * uz)) / dep;
          if (X <= 0 || X >= VW || Y <= 0 || Y >= VH) continue;
          let rc = 0.7 * zoomTighten;
          let a = Math.min(1, t * 1.5);
          let rh = 0;
          let ah = 0;
          if (t >= 0.4) {
            rc =
              Math.min(3.4, 0.8 + 1.8 * t * t * t * t + 0.5 * Math.max(0, Math.log10(raw) - 1)) *
              zoomTighten;
            a = Math.min(1, 0.55 + (t - 0.4) * 1.5);
            if (t > 0.75) {
              rh = rc * 2.3;
              ah = (t - 0.75) * 0.48;
            }
          }
          if (vMode === 'IR_THERMAL') {
            splat(X, Y, rc, cr * a * 0.24, cg * a * 0.44, cb * a * 0.86, rh * 0.7, ah * 0.45, VW - 1, VH - 1);
          } else {
            splat(X, Y, rc, cr * a, cg * a, cb * a, rh, ah, VW - 1, VH - 1);
          }
        }
      }

      // 2. Pre-pass for unresolved planets/moons (rPx < 1.5) -> splat directly into ImageData!
      interface ProjectedSystemBody {
        entry: TrueScaleBody;
        sx: number;
        sy: number;
        dep: number;
        rho: number;
        alphaRad: number;
        rPx: number;
        rPxScreen: number;
        inFront: boolean;
        onScreen: boolean;
        dirX: number;
        dirY: number;
        dirZ: number;
      }

      const projectedBodies: ProjectedSystemBody[] = [];

      const starEntries = sysSnap
        ? sysSnap.bodiesFarToNear.filter((b) => b.body.kind === 'STAR')
        : [];

      const getPrimaryLightFor = (entry: TrueScaleBody) => {
        if (starEntries.length === 0) {
          // Starless rogue giant / super-Earth system: pure dark space in optical mode!
          return {
            lx: 0,
            ly: 0,
            lz: 1,
            lumSolar: 0,
            intensity: 0,
            starX: 0,
            starY: 0,
            starZ: 0,
          };
        }
        let best = starEntries[0];
        let bestFlux = -1;
        for (const se of starEntries) {
          const dx = se.xKm - entry.xKm;
          const dy = se.yKm - entry.yKm;
          const dz = se.zKm - entry.zKm;
          const d2 = Math.max(1e6, dx * dx + dy * dy + dz * dz);
          const lum = se.body.starLuminositySolar ?? cStar.luminositySolar;
          const flux = Math.max(1e-6, lum) / d2;
          if (flux > bestFlux) {
            bestFlux = flux;
            best = se;
          }
        }
        const lx = best.xKm - entry.xKm;
        const ly = best.yKm - entry.yKm;
        const lz = best.zKm - entry.zKm;
        const lLen = Math.hypot(lx, ly, lz) || 1;
        const lum = best.body.starLuminositySolar ?? cStar.luminositySolar;
        const starT = best.body.starTempK ?? cStar.tempK;
        const intensity =
          starT < 900 ? 0.08 : starT < 1600 ? 0.2 : starT < 2350 ? 0.38 : 1.0;
        return {
          lx: lx / lLen,
          ly: ly / lLen,
          lz: lz / lLen,
          lumSolar: lum,
          intensity,
          starX: best.xKm,
          starY: best.yKm,
          starZ: best.zKm,
        };
      };

      if (sysSnap) {
        for (const entry of sysSnap.bodiesFarToNear) {
          const dx = entry.xKm - sysSnap.shipXKm;
          const dy = entry.yKm - sysSnap.shipYKm;
          const dz = entry.zKm - sysSnap.shipZKm;
          const d = Math.max(1e-3, entry.distShipKm);
          const dirX = dx / d;
          const dirY = dy / d;
          const dirZ = dz / d;

          const dep = dirX * fx + dirY * fy + dirZ * fz;
          const rho = Math.min(0.992, entry.radiusKm / Math.max(entry.radiusKm, d));
          const alphaRad = Math.asin(rho);
          const rPx = F * Math.tan(Math.min(Math.PI * 0.485, alphaRad));

          let px = -9999;
          let py = -9999;
          const inFront = dep > 0.015;
          if (inFront) {
            px = mcx + (F * (dirX * rx + dirZ * rz)) / dep;
            py = mcy - (F * (dirX * ux + dirY * uy + dirZ * uz)) / dep;
          }

          const outerRho = entry.rings
            ? Math.min(0.996, rho * entry.rings.outerR)
            : entry.atmoColor
              ? Math.min(0.996, rho * 1.12)
              : rho;
          const bounds = projectSphereBounds(dirX, dirY, dirZ, outerRho, basis, F, mcx, mcy, VW, VH);
          const rPxScreen = inFront && dep > 0.08 ? rPx / Math.max(0.28, dep) : rPx;
          const onScreen =
            bounds !== null ||
            entry.body.kind === 'COMET' ||
            (inFront &&
              px + rPxScreen + 24 >= 0 &&
              px - rPxScreen - 24 <= VW &&
              py + rPxScreen + 24 >= 0 &&
              py - rPxScreen - 24 <= VH);

          projectedBodies.push({
            entry,
            sx: px,
            sy: py,
            dep,
            rho,
            alphaRad,
            rPx,
            rPxScreen,
            inFront,
            onScreen,
            dirX,
            dirY,
            dirZ,
          });

          // Unresolved planet/moon/comet (rPx < 1.5) -> point-source splat with exact phase photometry
          if (
            entry.body.kind !== 'STAR' &&
            entry.body.kind !== 'RING' &&
            inFront &&
            onScreen &&
            rPx < 1.5 &&
            px >= 1 &&
            px < VW - 1 &&
            py >= 1 &&
            py < VH - 1
          ) {
            const lit = getPrimaryLightFor(entry);
            const cosPhase = lit.lx * -dirX + lit.ly * -dirY + lit.lz * -dirZ;
            const spPt = computePointPlanetSplat(entry, lit.lumSolar, cosPhase, vMode, lit.intensity);
            splat(px, py, spPt.rc, spPt.r, spPt.g, spPt.b, spPt.rh, spPt.ah, VW - 1, VH - 1);
          }
        }
      }

      // Blit ImageData (stars + unresolved planets + all-sky map)
      ctx.putImageData(img, 0, 0);

      // 3. Clip to optical viewport [0..VW, 0..VH] and draw resolved celestial bodies (FAR -> NEAR)
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, VW, VH);
      ctx.clip();

      const newHits: ScreenHitTarget[] = [];

      if (sysSnap) {
        for (const p of projectedBodies) {
          if (!p.onScreen) continue;
          const { entry, sx: px, sy: py, rPx, rPxScreen, rho, dirX, dirY, dirZ } = p;

          if (entry.body.kind === 'STAR') {
            if (!p.inFront) continue;
            const dopStar =
              beta > 1e-5 ? gam * (1 + beta * (dirX * vux + dirY * vuy + dirZ * vuz)) : 1;
            renderTrueScaleStar(
              ctx,
              px,
              py,
              rPxScreen,
              cStar,
              entry.distShipKm,
              dopStar,
              VW,
              VH,
              entry.body.starTempK ?? cStar.tempK,
              entry.body.starLuminositySolar ?? cStar.luminositySolar,
              vMode
            );
          } else if (entry.body.kind === 'RING') {
            // Planetary ring geometry is rendered by its parent planet; keep hit target clickable
          } else {
            const lit = getPrimaryLightFor(entry);

            // Procedural ion + dust tails for comets when approaching a star
            if (entry.body.kind === 'COMET' && starEntries.length > 0) {
              renderCometTail(
                ctx,
                entry,
                lit.starX,
                lit.starY,
                lit.starZ,
                sysSnap.shipXKm,
                sysSnap.shipYKm,
                sysSnap.shipZKm,
                basis,
                F,
                mcx,
                mcy,
                VW,
                VH,
                vMode
              );
            }

            if (rPx >= 1.5) {
              const lightWorld: [number, number, number] = [lit.lx, lit.ly, lit.lz];
              const toCamWorld: [number, number, number] = [-dirX, -dirY, -dirZ];
              renderResolvedPlanet(
                ctx,
                entry,
                dirX,
                dirY,
                dirZ,
                rho,
                rPxScreen,
                basis,
                F,
                mcx,
                mcy,
                lightWorld,
                toCamWorld,
                VW,
                VH,
                vMode,
                lit.intensity
              );
            }
          }

          if (p.inFront && px >= -20 && px <= VW + 20 && py >= -20 && py <= VH + 20) {
            newHits.push({
              id: entry.body.id,
              sx: px,
              sy: py,
              hitR: Math.max(16, Math.min(80, rPxScreen + 8)),
            });
          }
        }
      }

      hitTargetsRef.current = newHits;

      // 4. Interstellar Target Star ahead along +Z (when interstellar flight is active)
      const L = flight ? flight.plan.L : 4.37;
      const T_T = flight ? flight.targetTempK : cStar.tempK;
      const targetName = flight ? flight.targetName : cStar.name;
      const targetRadSolar = flight ? flight.targetRadiusSolar : cStar.radiusSolar;
      const U_T = (Math.log(Math.max(300, T_T)) - LT0) / DLT;
      const L0_T = lumAt(U_T);
      const rT = Math.max(0.005, L - z);
      const du = Math.log(D0) / DLT;
      const uT = U_T + du;

      let rawT = 1;
      if (flight) {
        if (bol) {
          rawT = (r02T / (rT * rT)) * D0 * D0 * BASEB;
        } else {
          let lr: number;
          if (uT >= NT - 1) lr = bbL[NT - 1] + (uT - NT + 1) * DLT;
          else {
            const i0 = uT | 0;
            lr = bbL[i0] + (bbL[i0 + 1] - bbL[i0]) * (uT - i0);
          }
          rawT = ((r02T / (rT * rT)) * Math.exp(lr - L0_T)) / (D0 * D0) * BASEV;
        }

        if (fz > 0.03) {
          const X = mcx + (F * rz) / fz;
          const Y = mcy - (F * uz) / fz;
          // Physical angular radius of target star (relativistic aberration shrinks by D0)
          const trueAlphaT = (R_SUN_LY * targetRadSolar) / (rT * D0);
          const physR = F * Math.tan(Math.min(Math.PI * 0.45, trueAlphaT));
          const rad = Math.max(
            physR * 1.4,
            Math.max(3.5, Math.min(72, 3.5 + 4.2 * Math.log10(1 + rawT)))
          );
          const gr = ctx.createRadialGradient(X, Y, 0, X, Y, rad);
          gr.addColorStop(0, '#fff');
          gr.addColorStop(0.22, colAt(uT));
          gr.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = Math.max(0.35, tm(rawT));
          ctx.fillStyle = gr;
          ctx.beginPath();
          ctx.arc(X, Y, rad, 0, Math.PI * 2);
          ctx.fill();

          if (hudOn) {
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = 1;
            const rr = Math.max(12, rad + 7);
            drawCornerBrackets(ctx, X, Y, rr, 9, 'rgba(52,211,153,0.9)', 1.2);
            ctx.font = '11px "JetBrains Mono", monospace';
            ctx.fillStyle = 'rgba(110,231,183,0.95)';
            ctx.fillText(targetName.toUpperCase(), X + rr + 9, Y - 2);
            ctx.fillStyle = 'rgba(203,213,225,0.85)';
            ctx.fillText(
              `${rT.toFixed(3)} св.л · Ø ${formatAngularDiameter(trueAlphaT * 2)}`,
              X + rr + 9,
              Y + 12
            );
          }
        }
      }

      // 5. Toggleable Tactical HUD Overlay (Brackets, Off-screen Pointer, Prograde, Telemetry)
      if (hudOn) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;

        if (sysSnap) {
          // Track labeled positions to prevent overlapping moon labels at low zoom
          const placedLabels: { x: number; y: number }[] = [];

          // Draw tactical brackets from NEAR -> FAR priority for clean labels
          const orderedForHud = [...projectedBodies].reverse();
          for (const p of orderedForHud) {
            const { entry, sx: px, sy: py, rPx, alphaRad } = p;
            const b = entry.body;
            const isSelected = b.id === selId;
            const isCurrent = b.id === st.currentBodyId && !st.intraTransfer;
            const isTransferTgt = st.intraTransfer?.targetBodyId === b.id;

            // Off-screen chevron indicator for the SELECTED body
            if (isSelected && (!p.inFront || px < 14 || px > VW - 14 || py < 56 || py > VH - 32)) {
              // Direction in camera plane
              const camRight = p.dirX * rx + p.dirZ * rz;
              const camUp = p.dirX * ux + p.dirY * uy + p.dirZ * uz;
              const ang = Math.atan2(-camUp, camRight);
              const padX = 36;
              const padY = 66;
              const rxMax = VW / 2 - padX;
              const ryMax = VH / 2 - padY;
              const cosA = Math.cos(ang);
              const sinA = Math.sin(ang);
              const tEdge = Math.min(
                Math.abs(cosA) > 1e-4 ? rxMax / Math.abs(cosA) : 1e6,
                Math.abs(sinA) > 1e-4 ? ryMax / Math.abs(sinA) : 1e6
              );
              const ex = mcx + cosA * tEdge;
              const ey = mcy + sinA * tEdge;

              ctx.save();
              ctx.translate(ex, ey);
              ctx.rotate(ang);
              ctx.strokeStyle = '#38bdf8';
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.moveTo(9, 0);
              ctx.lineTo(-5, -6);
              ctx.lineTo(-2, 0);
              ctx.lineTo(-5, 6);
              ctx.closePath();
              ctx.stroke();
              ctx.restore();

              const sepDeg = Math.acos(Math.max(-1, Math.min(1, p.dep))) * RAD2DEG;
              ctx.font = '10.5px "JetBrains Mono", monospace';
              const lbl = `${formatShortBodyName(b.name)} (${sepDeg.toFixed(0)}°)`;
              const tw = ctx.measureText(lbl).width;
              const lx = Math.max(12, Math.min(VW - tw - 12, ex - tw / 2));
              const ly = Math.max(66, Math.min(VH - 34, ey + (sinA > 0 ? -12 : 18)));
              ctx.fillStyle = 'rgba(4,6,10,0.75)';
              ctx.fillRect(lx - 4, ly - 10, tw + 8, 14);
              ctx.fillStyle = '#7dd3fc';
              ctx.fillText(lbl, lx, ly);
              continue;
            }

            if (!p.inFront || px < -10 || px > VW + 10 || py < -10 || py > VH + 10) continue;

            // Skip cluttered secondary moons if sitting right on top of parent when zoomed out
            const isPriority = isSelected || isCurrent || isTransferTgt || b.kind === 'STAR';
            if (!isPriority && b.parentBodyId) {
              const tooClose = placedLabels.some(
                (pt) => Math.hypot(pt.x - px, pt.y - py) < 28
              );
              if (tooClose) continue;
            }

            // Don't draw giant box around a body filling almost the entire screen
            const rHud = p.rPxScreen;
            const boxHalf = Math.max(11, Math.min(Math.min(VW, VH) * 0.44, rHud + 6));
            const bracketColor = isSelected
              ? 'rgba(56,189,248,0.92)'
              : isTransferTgt
                ? 'rgba(245,158,11,0.9)'
                : isCurrent
                  ? 'rgba(52,211,153,0.82)'
                  : b.kind === 'STAR'
                    ? 'rgba(253,224,71,0.55)'
                    : 'rgba(148,163,184,0.42)';

            if (rHud < Math.min(VW, VH) * 0.42) {
              drawCornerBrackets(
                ctx,
                px,
                py,
                boxHalf,
                isPriority ? 8 : 5,
                bracketColor,
                isSelected ? 1.4 : 1.0
              );
            }

            // Avoid label overlap for non-priority minor bodies
            const labelCollision =
              !isPriority &&
              placedLabels.some((pt) => Math.abs(pt.x - px) < 76 && Math.abs(pt.y - py) < 22);
            if (labelCollision) continue;

            placedLabels.push({ x: px, y: py });

            const shortName = formatShortBodyName(b.name);
            const distStr = formatDistanceKm(entry.distShipKm);
            const angStr = formatAngularDiameter(alphaRad * 2);

            const lx =
              rPx > Math.min(VW, VH) * 0.35
                ? Math.max(16, Math.min(VW - 170, mcx + 18))
                : px + boxHalf + 6;
            const ly =
              rPx > Math.min(VW, VH) * 0.35
                ? Math.max(70, Math.min(VH - 48, mcy - 18))
                : Math.max(64, Math.min(VH - 38, py - 2));

            ctx.font = isSelected
              ? '600 11px "JetBrains Mono", monospace'
              : '10px "JetBrains Mono", monospace';
            const line1 = isSelected
              ? `${shortName}${isCurrent ? ' [ОРБИТА]' : ''}`
              : shortName;
            const line2 = `${distStr} · Ø ${angStr}`;

            const w1 = ctx.measureText(line1).width;
            const w2 = ctx.measureText(line2).width;
            const boxW = Math.max(w1, w2) + 8;

            ctx.fillStyle = 'rgba(4,6,10,0.62)';
            ctx.fillRect(lx - 3, ly - 10, boxW, isPriority || rPx >= 1.5 ? 24 : 13);

            ctx.fillStyle = isSelected
              ? '#bae6fd'
              : isTransferTgt
                ? '#fde68a'
                : isCurrent
                  ? '#a7f3d0'
                  : '#cbd5e1';
            ctx.fillText(line1, lx, ly);

            if (isPriority || rPx >= 1.5) {
              ctx.font = '9.5px "JetBrains Mono", monospace';
              ctx.fillStyle = 'rgba(148,163,184,0.88)';
              ctx.fillText(line2, lx, ly + 11);
            }
          }

          // Orbital Navigation HUD Markers: PROGRADE (◯), RETROGRADE (⊗), SHIP NOSE (▲)
          const projectMarker = (vx: number, vy: number, vz: number) => {
            const dep = vx * fx + vy * fy + vz * fz;
            if (dep <= 0.04) return null;
            const sx = mcx + (F * (vx * rx + vz * rz)) / dep;
            const sy = mcy - (F * (vx * ux + vy * uy + vz * uz)) / dep;
            if (sx < 18 || sx > VW - 18 || sy < 48 || sy > VH - 28) return null;
            return { sx, sy };
          };

          const proVec = visualOrbital
            ? vNormalize(visualOrbital.v)
            : { x: vux, y: vuy, z: vuz };
          if (visualOrbital || sysSnap.speedKms > 0.5) {
            const pm = projectMarker(proVec.x, proVec.y, proVec.z);
            if (pm) {
              ctx.strokeStyle = 'rgba(52,211,153,0.85)';
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.arc(pm.sx, pm.sy, 5.5, 0, Math.PI * 2);
              ctx.moveTo(pm.sx - 9, pm.sy);
              ctx.lineTo(pm.sx - 5.5, pm.sy);
              ctx.moveTo(pm.sx + 5.5, pm.sy);
              ctx.lineTo(pm.sx + 9, pm.sy);
              ctx.moveTo(pm.sx, pm.sy - 9);
              ctx.lineTo(pm.sx, pm.sy - 5.5);
              ctx.stroke();
              ctx.font = '9.5px "JetBrains Mono", monospace';
              ctx.fillStyle = 'rgba(52,211,153,0.9)';
              ctx.fillText('PRO', pm.sx + 11, pm.sy + 3);
            }

            if (visualOrbital) {
              const rm = projectMarker(-proVec.x, -proVec.y, -proVec.z);
              if (rm) {
                ctx.strokeStyle = 'rgba(245,158,11,0.85)';
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.arc(rm.sx, rm.sy, 5.5, 0, Math.PI * 2);
                ctx.moveTo(rm.sx - 4, rm.sy - 4);
                ctx.lineTo(rm.sx + 4, rm.sy + 4);
                ctx.moveTo(rm.sx + 4, rm.sy - 4);
                ctx.lineTo(rm.sx - 4, rm.sy + 4);
                ctx.stroke();
                ctx.font = '9.5px "JetBrains Mono", monospace';
                ctx.fillStyle = 'rgba(245,158,11,0.9)';
                ctx.fillText('RET', rm.sx + 10, rm.sy + 3);
              }

              const att = vNormalize(visualOrbital.attitude);
              const nm = projectMarker(att.x, att.y, att.z);
              if (nm) {
                ctx.strokeStyle = visualOrbital.throttle > 0.01 ? '#fde68a' : '#38bdf8';
                ctx.lineWidth = 1.4;
                ctx.beginPath();
                ctx.moveTo(nm.sx, nm.sy - 7);
                ctx.lineTo(nm.sx + 6, nm.sy + 5);
                ctx.lineTo(nm.sx, nm.sy + 2);
                ctx.lineTo(nm.sx - 6, nm.sy + 5);
                ctx.closePath();
                ctx.stroke();
                ctx.font = '9.5px "JetBrains Mono", monospace';
                ctx.fillStyle = visualOrbital.throttle > 0.01 ? '#fde68a' : '#7dd3fc';
                ctx.fillText(
                  visualOrbital.throttle > 0.01
                    ? `НОС ${(visualOrbital.throttle * 100).toFixed(0)}%`
                    : 'НОС',
                  nm.sx + 9,
                  nm.sy + 3
                );
              }
            }
          }
        }

        // Optical center crosshair
        ctx.strokeStyle = 'rgba(255,255,255,0.28)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(mcx - 8, mcy);
        ctx.lineTo(mcx - 3, mcy);
        ctx.moveTo(mcx + 3, mcy);
        ctx.lineTo(mcx + 8, mcy);
        ctx.moveTo(mcx, mcy - 8);
        ctx.lineTo(mcx, mcy - 3);
        ctx.moveTo(mcx, mcy + 3);
        ctx.lineTo(mcx, mcy + 8);
        ctx.stroke();
      }

      ctx.restore();

      // Update floating HUD telemetry text at ~6 Hz (no canvas panels/bars!)
      if (hudTickPending) {
        hudTickPending = false;
        const fovDeg = hfov * RAD2DEG;
        const mag = 1 / Math.tan(hfov / 2);
        let line1 = '';
        let line2 = '';
        if (flight) {
          line1 = `τ = ${kin.tau.toFixed(2)}/${flight.plan.tauEnd.toFixed(2)} л · β = ${beta.toFixed(4)} · γ = ${gam.toFixed(2)} · D = ${f3(D0)}`;
          line2 = `${kin.phaseLabel} · до ${targetName}: ${rT.toFixed(3)} св.л (СО корабля ${(rT / gam).toFixed(3)})`;
        } else if (sysSnap) {
          const pInfo = visualOrbital ? gMap.get(visualOrbital.parentId) : null;
          if (visualOrbital && pInfo && st.orbitRegime !== 'SURFACE') {
            const el = stateToKeplerElements(visualOrbital.r, visualOrbital.v, pInfo.mu, pInfo.radiusM);
            const altKm = Math.max(0, vNorm(visualOrbital.r) - pInfo.radiusM) / 1000;
            const vOrbKms = vNorm(visualOrbital.v) / 1000;
            const peStr = Number.isFinite(el.altPeKm) ? `${Math.round(el.altPeKm).toLocaleString('ru-RU')} км` : '—';
            const apStr = Number.isFinite(el.altApKm) ? `${Math.round(el.altApKm).toLocaleString('ru-RU')} км` : '∞ (уход)';
            line1 = `SOI: ${formatShortBodyName(pInfo.name)} · H ${formatDistanceKm(altKm)} · v_орб ${vOrbKms.toFixed(2)} км/с · e ${el.e.toFixed(3)} · Inc ${((el.iRad * 180) / Math.PI).toFixed(1)}°`;
            const modeTag = visualOrbital.autopilot
              ? `АП: ${visualOrbital.autopilot.statusLabel}`
              : `РУЧНОЙ [${visualOrbital.sasMode}]`;
            line2 = `Pe ${peStr} · Ap ${apStr} · ${modeTag}`;
          } else {
            const vStr = formatSpeedKms(sysSnap.speedKms);
            const betaStr =
              sysSnap.beta >= 0.0001 ? sysSnap.beta.toFixed(5) : sysSnap.beta.toExponential(2);
            line1 = `${cStar.name.toUpperCase()} · v = ${vStr} (β = ${betaStr})`;
            const selEntry = sysSnap.byId.get(selId);
            if (selEntry) {
              const angDiam =
                Math.asin(Math.min(1, selEntry.radiusKm / Math.max(selEntry.radiusKm, selEntry.distShipKm))) * 2;
              line2 = `Цель: ${formatShortBodyName(selEntry.body.name)} · ${formatDistanceKm(selEntry.distShipKm)} · Ø ${formatAngularDiameter(angDiam)}`;
            }
          }
        }
        const Dv = 1 / (gam * (1 - beta * fz));
        let hint =
          'Мышь — обзор · Колесо — оптический зум (110°–0.05°) · Клик — выбор · 2×клик — навести';
        if (flight && !bol && Dv < 0.7) {
          hint = `D ≈ ${f3(Dv)}: звёзды сместились в ИК-диапазон. Включите «Болометрия».`;
        } else if (flight && !bol && Dv > 10) {
          hint = `D ≈ ${f3(Dv)}: передняя полусфера сжата в конус ${f3((Math.acos(beta) * 180) / Math.PI)}°. Колесо мыши — приблизить.`;
        } else if (!flight && st.orbital?.controlMode === 'MANUAL' && st.orbitRegime !== 'SURFACE') {
          hint = 'РУЧНОЕ УПРАВЛЕНИЕ: W/S/A/D — ориентация · Shift/Ctrl — тяга · X — стоп двигателей';
        }
        setHudReadout((prev) =>
          Math.abs(prev.fovDeg - fovDeg) > 0.004 ||
          prev.line1 !== line1 ||
          prev.line2 !== line2 ||
          prev.hint !== hint
            ? { fovDeg, mag, line1, line2, hint }
            : prev
        );
      }
    }

    let hudTickPending = true;

    function loop(ts: number) {
      if (!lastTs) lastTs = ts;
      const dt = Math.min(0.1, (ts - lastTs) / 1000);
      lastTs = ts;

      const {
        state: st,
        onUpdateFlight: updFlight,
        onArrive: arriveCb,
        onTriggerIncident: incCb,
        onFlightHudTick: tickCb,
      } = liveRef.current;

      const flight = st.interstellarFlight;
      if (flight && !flight.paused && !st.activeIncident && updFlight) {
        const baseDurationSec = 42;
        const dTau = ((dt * Math.max(0.05, flight.plan.tauEnd)) / baseDurationSec) * flight.speedMult;
        tauRef.current = Math.min(flight.plan.tauEnd, tauRef.current + dTau);

        if (
          flight.nextIncidentTau !== null &&
          tauRef.current >= flight.nextIncidentTau &&
          tauRef.current < flight.plan.tauEnd * 0.92 &&
          incCb
        ) {
          const k = evaluateHybridShipAt(flight.plan, tauRef.current);
          const curTau = tauRef.current;
          updFlight((f) => ({
            ...f,
            tau: curTau,
            paused: true,
            incidentsTriggered: f.incidentsTriggered + 1,
            nextIncidentTau: null,
          }));
          incCb(k.beta, curTau);
        }

        if (ts - lastReactSync > 120) {
          lastReactSync = ts;
          const curTau = tauRef.current;
          updFlight((f) => ({ ...f, tau: curTau }));
          tickCb?.();
        }

        const rogueCheckCb = liveRef.current.onEnRouteRogueCheck;
        if (rogueCheckCb && ts - lastRogueCheck > 380 && flight.plan.L > 0.2) {
          lastRogueCheck = ts;
          const k = evaluateHybridShipAt(flight.plan, tauRef.current);
          const frac = Math.max(0, Math.min(1, k.z / flight.plan.L));
          rogueCheckCb(frac, tauRef.current);
        }

        if (tauRef.current >= flight.plan.tauEnd && !arrivedNotified && arriveCb) {
          arrivedNotified = true;
          arriveCb();
        }
      }

      if (ts - lastZoomSync > 160) {
        lastZoomSync = ts;
        hudTickPending = true;
      }

      drawFrame(dt);
      rafId = requestAnimationFrame(loop);
    }

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [W, H, VW, VH, flightKey, tauRef]);

  // Pointer & wheel interaction
  const getCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement> | React.PointerEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current;
    if (!cv) return { cx: 0, cy: 0, scale: 1 };
    const rect = cv.getBoundingClientRect();
    const scaleX = cv.width / Math.max(1, rect.width);
    const scaleY = cv.height / Math.max(1, rect.height);
    return {
      cx: (e.clientX - rect.left) * scaleX,
      cy: (e.clientY - rect.top) * scaleY,
      scale: scaleX,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current;
    if (!cv) return;
    const { cx } = getCanvasCoords(e);
    if (cx >= VW) return;
    dragRef.current = {
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
    cv.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    if (!dragRef.current.moved && Math.hypot(e.clientX - dragRef.current.startX, e.clientY - dragRef.current.startY) > 4) {
      dragRef.current.moved = true;
      setCamMode('FREE');
      camRef.current.targetYaw = null;
      camRef.current.targetPitch = null;
    }
    const F = VW / 2 / Math.tan(camRef.current.hfov / 2);
    const { scale } = getCanvasCoords(e);
    camRef.current.yaw = wrapAngleRad(camRef.current.yaw + (dx * scale) / F);
    camRef.current.pitch = Math.max(
      -1.54,
      Math.min(1.54, camRef.current.pitch + (dy * scale) / F)
    );
    dragRef.current.x = e.clientX;
    dragRef.current.y = e.clientY;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.moved) return;

    // Click-to-select celestial body inside the optical viewport
    if (!liveRef.current.state.interstellarFlight && liveRef.current.onSelectBody) {
      const { cx, cy } = getCanvasCoords(e);
      if (cx >= VW) return;
      let bestId: string | null = null;
      let bestDist = Infinity;
      for (const h of hitTargetsRef.current) {
        const d = Math.hypot(cx - h.sx, cy - h.sy);
        if (d <= h.hitR && d < bestDist) {
          bestDist = d;
          bestId = h.id;
        }
      }
      if (bestId) {
        shipAudio.play('click');
        liveRef.current.onSelectBody(bestId);
      }
    }
  };

  // Native non-passive wheel listener with normalized, clamped smooth optical zoom step
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const onNativeWheel = (e: WheelEvent) => {
      const rect = cv.getBoundingClientRect();
      const scaleX = cv.width / Math.max(1, rect.width);
      const cx = (e.clientX - rect.left) * scaleX;
      if (cx >= VW) return;
      e.preventDefault();
      // Normalize pixel/line/page wheel deltas & cap large OS scroll ticks so FOV steps smoothly (~8% per click)
      const rawDelta =
        e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 120 : e.deltaY;
      const clampedDelta = Math.max(-110, Math.min(110, rawDelta));
      const baseFov = camRef.current.targetHfov ?? camRef.current.hfov;
      camRef.current.targetHfov = Math.max(
        MIN_FOV_RAD,
        Math.min(MAX_FOV_RAD, baseFov * Math.exp(clampedDelta * 0.00085))
      );
    };
    cv.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => cv.removeEventListener('wheel', onNativeWheel);
  }, [VW]);

  const handleZoomPreset = (mag: number) => {
    shipAudio.play('click');
    const targetFov = Math.max(MIN_FOV_RAD, Math.min(MAX_FOV_RAD, 2 * Math.atan(1 / mag)));
    camRef.current.targetHfov = targetFov;
  };

  const handleSlewToSelected = () => {
    shipAudio.play('click');
    if (state.interstellarFlight) {
      camRef.current.targetYaw = 0;
      camRef.current.targetPitch = 0;
      return;
    }
    const aim = computeAimAnglesForBody(selectedBodyId ?? state.currentBodyId);
    if (aim) {
      camRef.current.targetYaw = aim.yaw;
      camRef.current.targetPitch = aim.pitch;
      setCamMode('TRACK');
    }
  };

  const handleResetView = () => {
    shipAudio.play('click');
    camRef.current.targetHfov = BASE_FOV_RAD;
    if (state.interstellarFlight) {
      camRef.current.targetYaw = 0;
      camRef.current.targetPitch = 0;
    } else {
      const aim = computeAimAnglesForBody(state.currentBodyId);
      if (aim) {
        camRef.current.targetYaw = aim.yaw;
        camRef.current.targetPitch = aim.pitch;
        setCamMode('TRACK');
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { cx, cy } = getCanvasCoords(e);
    if (cx >= VW) return;
    if (state.interstellarFlight) {
      handleResetView();
      return;
    }
    // If double-clicked on a body, select & slew onto it; otherwise slew onto current selected body
    let clickedId: string | null = null;
    let bestD = Infinity;
    for (const h of hitTargetsRef.current) {
      const d = Math.hypot(cx - h.sx, cy - h.sy);
      if (d <= h.hitR && d < bestD) {
        bestD = d;
        clickedId = h.id;
      }
    }
    if (clickedId && onSelectBody) {
      onSelectBody(clickedId);
      const aim = computeAimAnglesForBody(clickedId);
      if (aim) {
        camRef.current.targetYaw = aim.yaw;
        camRef.current.targetPitch = aim.pitch;
        setCamMode('TRACK');
      }
    } else {
      handleSlewToSelected();
    }
  };

  return (
    <div
      ref={containerRef}
      className={`relative min-h-0 bg-[#04050a] overflow-hidden select-none ${
        frameless ? '' : 'border border-[#1c273a]'
      } ${className}`}
    >
      {/* Full-Bleed Unified Optical Space Canvas (absolute so intrinsic canvas size never stretches parent) */}
      <canvas
        ref={canvasRef}
        width={W}
        height={H}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        className="absolute inset-0 w-full h-full block cursor-crosshair active:cursor-grabbing touch-none"
      />

      {/* Floating Top Overlay (No Solid Panel — Pure Text Labels & Compact Controls Over Space) */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap items-start justify-between gap-3 px-4 pt-3">
        {/* Top-Left Floating Labels */}
        <div className="flex flex-col gap-0.5 min-w-0 drop-shadow-[0_1px_5px_rgba(0,0,0,0.95)]">
          {topLeftOverlay}
          {showHud && hudReadout.line1 && (
            <div className="text-[11px] font-mono tabular-nums text-[#93c5fd] tracking-tight">
              {hudReadout.line1}
            </div>
          )}
          {showHud && hudReadout.line2 && (
            <div className="text-[10.5px] font-mono tabular-nums text-[#cbd5e1]/85">
              {hudReadout.line2}
            </div>
          )}
        </div>

        {/* Top-Right Floating Action Button(s) + Minimal Optical Controls */}
        <div className="flex flex-col items-end gap-1.5">
          <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
            {topRightAction}

            {/* Floating Optical Zoom Presets */}
            <div className="flex items-center bg-[#04060a]/45 backdrop-blur-[2px] border border-white/12">
              <span className="px-1.5 py-1 text-[10.5px] text-[#8ba0bc] inline-flex items-center gap-1 border-r border-white/10 whitespace-nowrap">
                <Telescope className="w-3 h-3 text-[#38bdf8]" />
              </span>
              {ZOOM_PRESETS.map((m) => {
                const active =
                  Math.abs(Math.log(hudReadout.mag) - Math.log(m)) < 0.22;
                return (
                  <button
                    key={m}
                    onClick={() => handleZoomPreset(m)}
                    className={`px-2 py-1 text-[11px] font-mono tabular-nums transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#17304d]/80 text-[#7dd3fc] font-semibold'
                        : 'text-[#cbd5e1]/80 hover:text-white'
                    }`}
                    title={`Оптическое увеличение ${m}×`}
                  >
                    {m}×
                  </button>
                );
              })}
            </div>

            <button
              onClick={handleSlewToSelected}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-[#04060a]/45 backdrop-blur-[2px] border border-[#38bdf8]/45 text-[#bae6fd] hover:bg-[#0e263d]/75 transition-colors cursor-pointer whitespace-nowrap"
              title="Плавно навести оптический визор на выбранное тело"
            >
              <Crosshair className="w-3 h-3" />
              {state.interstellarFlight ? 'Курс' : 'Навести'}
            </button>

            {!state.interstellarFlight && (
              <>
                <button
                  onClick={() => {
                    shipAudio.play('click');
                    setCamMode((m) => (m === 'TRACK' ? 'FREE' : 'TRACK'));
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] backdrop-blur-[2px] border transition-colors cursor-pointer whitespace-nowrap ${
                    camMode === 'TRACK'
                      ? 'bg-[#09291f]/60 border-[#34d399]/55 text-[#a7f3d0]'
                      : 'bg-[#04060a]/45 border-white/12 text-[#cbd5e1]/75 hover:text-white'
                  }`}
                  title="Автосопровождение выбранного тела"
                >
                  {camMode === 'TRACK' ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  Слеж.
                </button>
                {state.orbital && state.orbitRegime !== 'SURFACE' && (
                  <button
                    onClick={() => {
                      shipAudio.play('click');
                      setCamMode((m) => (m === 'NOSE' ? 'FREE' : 'NOSE'));
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] backdrop-blur-[2px] border transition-colors cursor-pointer whitespace-nowrap ${
                      camMode === 'NOSE'
                        ? 'bg-[#0e263d]/75 border-[#38bdf8]/70 text-[#bae6fd]'
                        : 'bg-[#04060a]/45 border-white/12 text-[#cbd5e1]/75 hover:text-white'
                    }`}
                    title="Взгляд по вектору носа корабля (для ручного пилотирования и наблюдения за работой АП)"
                  >
                    <Compass className="w-3 h-3" />
                    Нос
                  </button>
                )}
              </>
            )}

            <button
              onClick={() => {
                shipAudio.play('click');
                setVisorMode((m) => (m === 'OPTICAL' ? 'IR_THERMAL' : 'OPTICAL'));
              }}
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] backdrop-blur-[2px] border transition-colors cursor-pointer whitespace-nowrap ${
                visorMode === 'IR_THERMAL'
                  ? 'bg-[#361320]/85 border-[#f43f5e] text-[#fecdd3] font-semibold'
                  : 'bg-[#04060a]/45 border-white/18 text-[#e2ecfa] hover:border-[#f43f5e]/60'
              }`}
              title="Переключить спектр визора: Оптика / ИК-тепловизор (для блуждающих гигантов и коричневых карликов)"
            >
              <Thermometer className={`w-3 h-3 ${visorMode === 'IR_THERMAL' ? 'text-[#fb7185]' : 'text-[#f59e0b]'}`} />
              {visorMode === 'IR_THERMAL' ? 'ИК-ВИЗОР' : 'ОПТИКА'}
            </button>

            <button
              onClick={() => {
                shipAudio.play('click');
                setShowHud((v) => !v);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] backdrop-blur-[2px] border transition-colors cursor-pointer whitespace-nowrap ${
                showHud
                  ? 'bg-[#04060a]/45 border-white/18 text-[#e2ecfa]'
                  : 'bg-[#04060a]/35 border-white/10 text-[#64748b] hover:text-[#cbd5e1]'
              }`}
              title="Включить или скрыть тактический HUD"
            >
              {showHud ? <Eye className="w-3 h-3 text-[#38bdf8]" /> : <EyeOff className="w-3 h-3" />}
              HUD
            </button>

            <button
              onClick={handleResetView}
              className="inline-flex items-center px-1.5 py-1 text-[11px] bg-[#04060a]/45 backdrop-blur-[2px] border border-white/12 text-[#cbd5e1]/75 hover:text-white transition-colors cursor-pointer"
              title="Сбросить FOV 90° и ориентацию камеры"
            >
              <RotateCcw className="w-3 h-3" />
            </button>

            <select
              value={starCount}
              onChange={(e) => {
                shipAudio.play('click');
                setStarCount(Number(e.target.value));
              }}
              className="bg-[#04060a]/50 backdrop-blur-[2px] border border-white/12 text-[11px] text-[#cbd5e1] px-1.5 py-1 outline-none cursor-pointer"
              title="Количество фоновых звёзд"
            >
              <option value={5000} className="bg-[#080d16]">5k</option>
              <option value={10000} className="bg-[#080d16]">10k</option>
              <option value={25000} className="bg-[#080d16]">25k</option>
            </select>

            {state.interstellarFlight && (
              <label className="inline-flex items-center gap-1 text-[11px] text-[#cbd5e1] cursor-pointer px-2 py-1 border border-white/12 bg-[#04060a]/45 backdrop-blur-[2px] whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={bolometric}
                  onChange={(e) => {
                    shipAudio.play('click');
                    setBolometric(e.target.checked);
                  }}
                  className="accent-[#38bdf8]"
                />
                Болом.
              </label>
            )}
          </div>

          {/* Unboxed Floating FOV & Mode Readout */}
          {showHud && (
            <div className="flex flex-wrap items-center justify-end gap-2 text-[10.5px] font-mono tabular-nums drop-shadow-[0_1px_5px_rgba(0,0,0,0.95)]">
              {visorMode === 'IR_THERMAL' && (
                <>
                  <span className="text-[#fb7185] font-semibold">ИК-СПЕКТР (ТЕПЛОВИЗОР)</span>
                  <span className="text-white/25">·</span>
                </>
              )}
              {visorMode === 'OPTICAL' && currentStar.isRogue && !state.interstellarFlight && (
                <>
                  <span className="text-[#f59e0b]">ТЁМНЫЙ КОСМОС · ВКЛЮЧИТЕ ИК-ВИЗОР</span>
                  <span className="text-white/25">·</span>
                </>
              )}
              <span className={hudReadout.mag >= 10 ? 'text-[#38bdf8] font-semibold' : 'text-[#cbd5e1]'}>
                FOV {formatFovDeg(hudReadout.fovDeg)} · {formatMag(hudReadout.mag)}
              </span>
              <span className="text-white/25">·</span>
              <span className={camMode !== 'FREE' ? 'text-[#34d399]' : 'text-[#94a3b8]'}>
                {state.interstellarFlight
                  ? 'МЕЖЗВЁЗДНЫЙ'
                  : camMode === 'NOSE'
                    ? 'ПО НОСУ'
                    : camMode === 'TRACK'
                      ? 'СЛЕЖЕНИЕ'
                      : 'СВОБОДНЫЙ ОБЗОР'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Floating Bottom Hint, Custom Overlay, or Compact Manual Flight Strip */}
      {bottomOverlay ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10">
          {bottomOverlay}
        </div>
      ) : mode === 'system' &&
        !state.interstellarFlight &&
        state.orbitRegime !== 'SURFACE' &&
        state.orbital?.controlMode === 'MANUAL' &&
        onSetThrottle &&
        onSetSasMode &&
        onSetEngineMode ? (
        <div className="pointer-events-auto absolute bottom-2 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 bg-[#04060a]/65 backdrop-blur-[2px] border border-white/12 px-2.5 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ['PROGRADE', 'PRO'],
                ['RETROGRADE', 'RET'],
                ['NORMAL', 'NRM'],
                ['ANTI_NORMAL', 'ANM'],
                ['TARGET', 'TGT'],
                ['FREE', 'СВОБ'],
              ] as const
            ).map(([sas, lbl]) => (
              <button
                key={sas}
                onClick={() => {
                  shipAudio.play('click');
                  onSetSasMode(sas);
                }}
                className={`px-1.5 py-0.5 font-mono text-[10.5px] border cursor-pointer ${
                  state.orbital?.sasMode === sas
                    ? 'bg-[#09291f] border-[#34d399] text-[#a7f3d0] font-semibold'
                    : 'bg-[#04060a]/60 border-white/12 text-[#94a3b8] hover:text-white'
                }`}
              >
                {lbl}
              </button>
            ))}
            {onSetControlMode && (
              <button
                onClick={() => onSetControlMode('AUTOPILOT')}
                className="px-1.5 py-0.5 font-mono text-[10.5px] border border-white/12 text-[#7c8ea6] hover:text-white cursor-pointer"
                title="Вернуть управление автопилоту (если задан манёвр)"
              >
                SAS
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                shipAudio.play('click');
                onSetEngineMode(state.orbital?.engineMode === 'LIQUID' ? 'ION' : 'LIQUID');
              }}
              className={`px-2 py-0.5 border text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                state.orbital.engineMode === 'LIQUID'
                  ? 'bg-[#2a1707] border-[#f59e0b]/70 text-[#fde68a]'
                  : 'bg-[#082238] border-[#38bdf8]/70 text-[#bae6fd]'
              }`}
            >
              {state.orbital.engineMode === 'LIQUID' ? (
                <>
                  <Flame className="w-3 h-3 text-[#f59e0b]" /> ЖРД
                </>
              ) : (
                <>
                  <Zap className="w-3 h-3 text-[#38bdf8]" /> ИОН
                </>
              )}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round((state.orbital.throttle ?? 0) * 100)}
              onChange={(e) => onSetThrottle(Number(e.target.value) / 100)}
              className="w-20 accent-[#f59e0b] cursor-pointer"
              title="Тяга (0–100%, Shift/Ctrl)"
            />
            <span className="font-mono text-[#fde68a] w-8 text-right">
              {Math.round((state.orbital.throttle ?? 0) * 100)}%
            </span>
            <button
              onClick={() => {
                shipAudio.play('click');
                onSetThrottle(0);
              }}
              className="px-1.5 py-0.5 border border-[#f87171]/60 bg-[#2a1212] text-[#fca5a5] font-mono text-[10.5px] cursor-pointer"
              title="Стоп двигателей (X)"
            >
              X
            </button>
          </div>
        </div>
      ) : showHud ? (
        <div className="pointer-events-none absolute bottom-2.5 left-4 right-4 z-10 text-[10.5px] font-mono text-[#cbd5e1]/60 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] truncate">
          {hudReadout.hint}
        </div>
      ) : null}
    </div>
  );
};
