import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, Crosshair, Globe, Orbit } from 'lucide-react';
import { bodyPositionAuElliptic } from '../engine/orbits';
import {
  AU_M,
  buildSystemGravityMap,
  getBodyHelioStateSI,
  getBodyStateInParent,
  getShipHelioStateSI,
  sampleOrbitPath,
  stateToKeplerElements,
  vNorm,
  type InterplanetaryPlan,
  type OrbitAdjustPlan,
} from '../engine/orbitalPhysics';
import { getBodyAtmosphereVisual, getBodyRings } from '../engine/trueScale';
import { shipAudio } from '../engine/sound';
import type { CelestialBody, GameState, StarNode, StarSystemData, Vec3 } from '../types/game';

export interface TacticalOrbitMapProps {
  state: GameState;
  star: StarNode;
  system: StarSystemData;
  selectedBodyId: string;
  scaleMode: 'LOG' | 'LINEAR';
  onChangeScaleMode: (mode: 'LOG' | 'LINEAR') => void;
  onSelectBody: (bodyId: string) => void;
  onSlewToBody?: (bodyId: string) => void;
  orbitPreview?: OrbitAdjustPlan | null;
  transferPreview?: InterplanetaryPlan | null;
  className?: string;
}

type MapScope = 'SYSTEM' | 'SOI';

function shortBodyName(name: string): string {
  return name
    .replace(' (спутник Юпитера)', '')
    .replace(' (спутник Сатурна)', '')
    .replace(' (орбита сбора)', '')
    .replace(' (Колыбель)', '')
    .replace(' (центр наблюдения)', '');
}

function formatAltShortKm(altKm: number): string {
  if (!Number.isFinite(altKm)) return '∞';
  if (Math.abs(altKm) >= 1_000_000) return `${(altKm / 1_000_000).toFixed(2)}M км`;
  if (Math.abs(altKm) >= 10_000) return `${Math.round(altKm / 1000)}k км`;
  return `${Math.round(altKm)} км`;
}

export const TacticalOrbitMap: React.FC<TacticalOrbitMapProps> = ({
  state,
  star,
  system,
  selectedBodyId,
  scaleMode,
  onChangeScaleMode,
  onSelectBody,
  onSlewToBody,
  orbitPreview = null,
  transferPreview = null,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [scope, setScope] = useState<MapScope>('SYSTEM');
  const [zoom, setZoom] = useState<number>(1.0);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    moved: boolean;
  } | null>(null);

  const gravMap = useMemo(() => buildSystemGravityMap(star, system), [star, system]);

  // Reset pan/zoom when entering a new star system or toggling scope
  useEffect(() => {
    setZoom(1.0);
    setPan({ x: 0, y: 0 });
  }, [star.id, scope]);

  const maxOrbitAu = useMemo(() => {
    let m = 2;
    for (const b of system.bodies) {
      if (b.parentBodyId && system.bodies.find((p) => p.id === b.parentBodyId)?.kind !== 'STAR') {
        continue;
      }
      const apo = (b.eccentricity ?? 0) >= 0.08 ? b.orbitAu * (1 + (b.eccentricity ?? 0)) : b.orbitAu;
      if (apo > m) m = apo;
    }
    return m;
  }, [system.bodies]);

  const currentBody = useMemo(
    () => system.bodies.find((b) => b.id === state.currentBodyId) || system.bodies[0],
    [system.bodies, state.currentBodyId]
  );

  const orbital = state.orbital && state.orbital.starId === star.id ? state.orbital : null;

  // Ship heliocentric position in AU (ecliptic X, Z)
  const shipPosAu = useMemo(() => {
    if (orbital && state.orbitRegime !== 'SURFACE') {
      const h = getShipHelioStateSI(orbital, state.systemDay, star, gravMap);
      return { x: h.r.x / AU_M, y: h.r.z / AU_M };
    }
    const bh = getBodyHelioStateSI(currentBody.id, state.systemDay, star, gravMap);
    return { x: bh.r.x / AU_M, y: bh.r.z / AU_M };
  }, [orbital, state.orbitRegime, state.systemDay, star, gravMap, currentBody]);

  const mapRadius = (au: number, basePx: number): number => {
    if (au <= 0.001) return 0;
    if (scaleMode === 'LINEAR') {
      return (au / (maxOrbitAu * 1.08)) * basePx * zoom;
    }
    const k = 12;
    return (Math.log(1 + au * k) / Math.log(1 + maxOrbitAu * 1.12 * k)) * basePx * zoom;
  };

  // Screen projection cache for click hit-testing
  const screenNodesRef = useRef<{ id: string; sx: number; sy: number }[]>([]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = cv.getBoundingClientRect();
    const cw = Math.max(260, Math.floor(rect.width));
    const ch = Math.max(260, Math.floor(rect.height));
    if (cv.width !== cw * dpr || cv.height !== ch * dpr) {
      cv.width = cw * dpr;
      cv.height = ch * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // Pure KSP/Orbiter obsidian vector field
    ctx.fillStyle = '#04060a';
    ctx.fillRect(0, 0, cw, ch);

    const cx = cw / 2 + pan.x;
    const cy = ch / 2 + pan.y;
    const basePx = Math.min(cw, ch) * 0.44;
    const outerGridR = Math.max(cw, ch) * 1.25;

    // Subtle radial azimuth lines (every 45°)
    ctx.strokeStyle = 'rgba(28, 39, 58, 0.35)';
    ctx.lineWidth = 0.75;
    for (let deg = 0; deg < 180; deg += 45) {
      const rad = (deg * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(rad) * outerGridR, cy - Math.sin(rad) * outerGridR);
      ctx.lineTo(cx + Math.cos(rad) * outerGridR, cy + Math.sin(rad) * outerGridR);
      ctx.stroke();
    }

    const drawChevron = (sx: number, sy: number, att: Vec3 | null, burning: boolean) => {
      const rot = att ? Math.atan2(att.z, att.x) + Math.PI / 2 : 0;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(rot);
      if (burning) {
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(-2.6, 4.5);
        ctx.lineTo(0, 11);
        ctx.lineTo(2.6, 4.5);
        ctx.closePath();
        ctx.fill();
      }
      ctx.strokeStyle = '#38bdf8';
      ctx.fillStyle = '#04060a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(5.5, 4.5);
      ctx.lineTo(0, 2);
      ctx.lineTo(-5.5, 4.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };

    const hitNodes: { id: string; sx: number; sy: number }[] = [];

    if (scope === 'SOI') {
      // --- LOCAL SOI VIEW (meters -> linear px around active parent body) ---
      const focusId = orbital ? orbital.parentId : state.currentBodyId;
      const focusInfo = gravMap.get(focusId) || Array.from(gravMap.values())[0];

      const shipEl =
        orbital && focusInfo
          ? stateToKeplerElements(orbital.r, orbital.v, focusInfo.mu, focusInfo.radiusM)
          : null;

      let refRadiusM = focusInfo.radiusM * 6;
      if (orbital) {
        refRadiusM = Math.max(refRadiusM, vNorm(orbital.r) * 1.45);
      }
      if (shipEl && shipEl.e < 0.92 && Number.isFinite(shipEl.rAp)) {
        refRadiusM = Math.max(refRadiusM, shipEl.rAp * 1.18);
      } else if (Number.isFinite(focusInfo.rSoi)) {
        refRadiusM = Math.max(refRadiusM, Math.min(focusInfo.rSoi * 0.55, focusInfo.radiusM * 45));
      }
      if (orbitPreview?.valid) {
        refRadiusM = Math.max(refRadiusM, focusInfo.radiusM + orbitPreview.targetApKm * 1000 * 1.18);
      }
      if (
        transferPreview?.valid &&
        transferPreview.isMoonTransfer &&
        transferPreview.centralBodyId === focusInfo.id
      ) {
        const legTgt = gravMap.get(transferPreview.legTargetId);
        if (legTgt && legTgt.orbitM > 0) {
          refRadiusM = Math.max(refRadiusM, legTgt.orbitM * 1.2);
        }
      }
      for (const cid of focusInfo.childIds) {
        const chInfo = gravMap.get(cid);
        if (chInfo && chInfo.orbitM > 0 && chInfo.orbitM < refRadiusM * 2.5) {
          refRadiusM = Math.max(refRadiusM, chInfo.orbitM * 1.15);
        }
      }

      const pxPerM = (basePx * zoom) / Math.max(1000, refRadiusM);
      const mToScr = (xM: number, zM: number) => ({
        sx: cx + xM * pxPerM,
        sy: cy + zM * pxPerM,
      });

      // Reference altitude rings
      const stepKm =
        refRadiusM / 1000 > 400_000
          ? 100_000
          : refRadiusM / 1000 > 80_000
            ? 25_000
            : refRadiusM / 1000 > 15_000
              ? 5_000
              : 1_000;
      ctx.font = '9.5px "JetBrains Mono", monospace';
      for (let mul = 1; mul <= 6; mul++) {
        const radM = focusInfo.radiusM + mul * stepKm * 1000;
        const rPx = radM * pxPerM;
        if (rPx < 18 || rPx > outerGridR) continue;
        ctx.strokeStyle = 'rgba(28, 39, 58, 0.42)';
        ctx.lineWidth = 0.65;
        ctx.beginPath();
        ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(88, 108, 134, 0.72)';
        ctx.fillText(`+${formatAltShortKm(mul * stepKm)}`, cx + 4, cy - rPx + 10);
      }

      // SOI boundary circle
      if (Number.isFinite(focusInfo.rSoi)) {
        const soiPx = focusInfo.rSoi * pxPerM;
        if (soiPx >= 12 && soiPx < outerGridR * 2) {
          ctx.save();
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.36)';
          ctx.lineWidth = 1.0;
          ctx.setLineDash([5, 5]);
          ctx.beginPath();
          ctx.arc(cx, cy, soiPx, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = 'rgba(52, 211, 153, 0.75)';
          ctx.fillText(`SOI ${(focusInfo.rSoi / 1000).toFixed(0)} км`, cx + 6, cy - Math.min(soiPx, basePx * 1.05) + 12);
          ctx.restore();
        }
      }

      // Central body disk (+ rings/atmo hint)
      const bodyRpx = Math.max(5.5, focusInfo.radiusM * pxPerM);
      const atmo = getBodyAtmosphereVisual(focusInfo.body);
      if (atmo.color && bodyRpx > 6) {
        ctx.strokeStyle = `rgba(${atmo.color[0]},${atmo.color[1]},${atmo.color[2]},0.38)`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, bodyRpx + 1.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      const ringSpec = getBodyRings(focusInfo.body);
      if (ringSpec && bodyRpx > 5) {
        ctx.strokeStyle = 'rgba(216,197,158,0.28)';
        ctx.lineWidth = Math.max(1.5, (ringSpec.outerR - ringSpec.innerR) * bodyRpx * 0.45);
        ctx.beginPath();
        ctx.arc(cx, cy, ((ringSpec.innerR + ringSpec.outerR) * 0.5) * bodyRpx, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = focusInfo.body.color;
      ctx.beginPath();
      ctx.arc(cx, cy, bodyRpx, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(226,236,250,0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#e2ecfa';
      ctx.fillText(shortBodyName(focusInfo.name), cx + bodyRpx + 6, cy + 4);
      hitNodes.push({ id: focusInfo.id, sx: cx, sy: cy });

      // Child moons inside this SOI
      for (const childId of focusInfo.childIds) {
        const cInfo = gravMap.get(childId);
        if (!cInfo || cInfo.orbitM <= 0) continue;
        const orbPx = cInfo.orbitM * pxPerM;
        if (orbPx > outerGridR * 2 || orbPx < 10) continue;
        const isSel = childId === selectedBodyId;
        ctx.strokeStyle = isSel ? 'rgba(56,189,248,0.6)' : 'rgba(71,85,105,0.45)';
        ctx.lineWidth = isSel ? 1.2 : 0.75;
        ctx.beginPath();
        ctx.arc(cx, cy, orbPx, 0, Math.PI * 2);
        ctx.stroke();

        const cState = getBodyStateInParent(childId, state.systemDay, star, gravMap);
        const cScr = mToScr(cState.r.x, cState.r.z);
        const cr = Math.max(3, cInfo.radiusM * pxPerM);
        ctx.fillStyle = cInfo.body.color;
        ctx.beginPath();
        ctx.arc(cScr.sx, cScr.sy, cr, 0, Math.PI * 2);
        ctx.fill();
        if (isSel) {
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(cScr.sx, cScr.sy, cr + 4, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = isSel ? '#bae6fd' : '#94a3b8';
        ctx.fillText(shortBodyName(cInfo.name), cScr.sx + cr + 5, cScr.sy + 3);
        hitNodes.push({ id: childId, sx: cScr.sx, sy: cScr.sy });
      }

      // Moon-leg transfer preview arc (when inside planet SOI transferring to moon)
      if (
        transferPreview?.valid &&
        transferPreview.isMoonTransfer &&
        transferPreview.centralBodyId === focusInfo.id &&
        transferPreview.transferArcPoints.length > 1
      ) {
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = transferPreview.engineMode === 'LIQUID' ? '#f59e0b' : '#38bdf8';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        transferPreview.transferArcPoints.forEach((pt, idx) => {
          const pScr = mToScr(pt.x, pt.z);
          if (idx === 0) ctx.moveTo(pScr.sx, pScr.sy);
          else ctx.lineTo(pScr.sx, pScr.sy);
        });
        ctx.stroke();
        const intScr = mToScr(transferPreview.interceptPos.x, transferPreview.interceptPos.z);
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(intScr.sx - 4.5, intScr.sy - 4.5);
        ctx.lineTo(intScr.sx + 4.5, intScr.sy + 4.5);
        ctx.moveTo(intScr.sx + 4.5, intScr.sy - 4.5);
        ctx.lineTo(intScr.sx - 4.5, intScr.sy + 4.5);
        ctx.stroke();
        ctx.restore();
      }

      // Ship's current Keplerian orbit curve + Pe/Ap nodes
      if (orbital && orbital.parentId === focusInfo.id && state.orbitRegime !== 'SURFACE') {
        const orbPath = sampleOrbitPath(
          orbital.r,
          orbital.v,
          focusInfo.mu,
          focusInfo.radiusM,
          focusInfo.rSoi,
          100
        );
        if (orbPath.points.length > 1) {
          ctx.save();
          ctx.strokeStyle = orbital.throttle > 0.01 ? '#7dd3fc' : 'rgba(56,189,248,0.82)';
          ctx.lineWidth = 1.35;
          ctx.beginPath();
          orbPath.points.forEach((pt, idx) => {
            const p = mToScr(pt.x, pt.z);
            if (idx === 0) ctx.moveTo(p.sx, p.sy);
            else ctx.lineTo(p.sx, p.sy);
          });
          if (orbPath.closed) ctx.closePath();
          ctx.stroke();
          ctx.restore();
        }

        // Pe & Ap markers
        if (shipEl) {
          const peScr = mToScr(orbPath.rPePos.x, orbPath.rPePos.z);
          ctx.fillStyle = '#34d399';
          ctx.fillRect(peScr.sx - 2.5, peScr.sy - 2.5, 5, 5);
          ctx.fillText(`Pe ${formatAltShortKm(shipEl.altPeKm)}`, peScr.sx + 6, peScr.sy - 4);

          if (orbPath.rApPos && Number.isFinite(shipEl.altApKm)) {
            const apScr = mToScr(orbPath.rApPos.x, orbPath.rApPos.z);
            ctx.fillStyle = '#38bdf8';
            ctx.fillRect(apScr.sx - 2.5, apScr.sy - 2.5, 5, 5);
            ctx.fillText(`Ap ${formatAltShortKm(shipEl.altApKm)}`, apScr.sx + 6, apScr.sy + 10);
          }
        }

        // Mode A: Target orbit dashed preview + maneuver node
        if (orbitPreview?.valid && orbitPreview.previewPoints.length > 1) {
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = orbitPreview.engineMode === 'LIQUID' ? '#f59e0b' : '#a855f7';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          orbitPreview.previewPoints.forEach((pt, idx) => {
            const p = mToScr(pt.x, pt.z);
            if (idx === 0) ctx.moveTo(p.sx, p.sy);
            else ctx.lineTo(p.sx, p.sy);
          });
          ctx.closePath();
          ctx.stroke();

          // Maneuver node marker
          const nScr = mToScr(orbitPreview.nodePos.x, orbitPreview.nodePos.z);
          ctx.setLineDash([]);
          ctx.strokeStyle = '#fde68a';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.arc(nScr.sx, nScr.sy, 5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#fde68a';
          ctx.fillText(`Узел Δv ${Math.round(orbitPreview.totalDvMps)} м/с`, nScr.sx + 7, nScr.sy - 5);
          ctx.restore();
        }

        const shipScr = mToScr(orbital.r.x, orbital.r.z);
        drawChevron(shipScr.sx, shipScr.sy, orbital.attitude, orbital.throttle > 0.01);
      } else {
        // Landed or viewing another body
        const parkScr = mToScr(focusInfo.radiusM * 1.05, 0);
        drawChevron(parkScr.sx, parkScr.sy, null, false);
      }

      screenNodesRef.current = hitNodes;
      ctx.restore();
      return;
    }

    // --- SYSTEM VIEW (Heliocentric AU: Log or Linear) ---
    const auToScreen = (x: number, y: number) => {
      const rAu = Math.hypot(x, y);
      if (rAu < 1e-6) return { sx: cx, sy: cy };
      const rPx = mapRadius(rAu, basePx);
      return {
        sx: cx + (x / rAu) * rPx,
        sy: cy + (y / rAu) * rPx,
      };
    };

    // Habitable Zone (HZ) vector annulus
    const hzInPx = mapRadius(system.hzInnerAu, basePx);
    const hzOutPx = mapRadius(system.hzOuterAu, basePx);
    if (hzOutPx > hzInPx + 1.5) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, hzOutPx, 0, Math.PI * 2);
      ctx.arc(cx, cy, hzInPx, 0, Math.PI * 2, true);
      ctx.fillStyle = 'rgba(52, 211, 153, 0.065)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.28)';
      ctx.lineWidth = 0.9;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, hzInPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, hzOutPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Reference AU distance rings
    const refAus =
      scaleMode === 'LOG'
        ? [0.25, 0.5, 1, 2, 5, 10, 20, 40]
        : [maxOrbitAu * 0.25, maxOrbitAu * 0.5, maxOrbitAu * 0.75, maxOrbitAu];
    ctx.font = '9.5px "JetBrains Mono", monospace';
    for (const rAu of refAus) {
      if (rAu > maxOrbitAu * 1.1) continue;
      const rPx = mapRadius(rAu, basePx);
      if (rPx < 16 || rPx > outerGridR) continue;
      ctx.strokeStyle = 'rgba(28, 39, 58, 0.42)';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(88, 108, 134, 0.72)';
      ctx.fillText(
        `${rAu >= 10 ? Math.round(rAu) : rAu.toFixed(rAu < 1 ? 2 : 1)} а.е.`,
        cx + 4,
        cy - rPx + 10
      );
    }

    const bodyById = new Map<string, CelestialBody>();
    const childrenByParent = new Map<string, CelestialBody[]>();
    for (const b of system.bodies) {
      bodyById.set(b.id, b);
      if (b.parentBodyId) {
        const arr = childrenByParent.get(b.parentBodyId) ?? [];
        arr.push(b);
        childrenByParent.set(b.parentBodyId, arr);
      }
    }

    const starBody = system.bodies.find((b) => b.kind === 'STAR') || system.bodies[0];
    const isInDeepCruise = Boolean(
      orbital && orbital.parentId === starBody.id && orbital.autopilot?.kind === 'INTERPLANETARY'
    );

    // Precompute screen positions of all primary / star-orbiting bodies (and Star B sub-system bodies)
    const primaryScreen = new Map<string, { sx: number; sy: number; xAu: number; yAu: number }>();
    const isPlanetChild = (b: CelestialBody): boolean => {
      if (!b.parentBodyId) return false;
      const p = bodyById.get(b.parentBodyId);
      return Boolean(p && p.kind !== 'STAR');
    };

    for (const b of system.bodies) {
      if (isPlanetChild(b)) continue;
      const bh = getBodyHelioStateSI(b.id, state.systemDay, star, gravMap);
      const xAu = bh.r.x / AU_M;
      const yAu = bh.r.z / AU_M;
      const p = auToScreen(xAu, yAu);
      primaryScreen.set(b.id, { sx: p.sx, sy: p.sy, xAu, yAu });
    }

    // Decide which planet satellite systems are expanded on the 2D system map:
    // Expanded if zoom >= 2.0, OR if the planet or any of its children is selected or holds the ship!
    const activeParentIds = new Set<string>();
    const selObj = bodyById.get(selectedBodyId);
    const curObj = bodyById.get(state.currentBodyId);
    if (selObj) {
      activeParentIds.add(selObj.id);
      if (selObj.parentBodyId) activeParentIds.add(selObj.parentBodyId);
    }
    if (curObj) {
      activeParentIds.add(curObj.id);
      if (curObj.parentBodyId) activeParentIds.add(curObj.parentBodyId);
    }
    if (orbital?.parentId) activeParentIds.add(orbital.parentId);

    // Draw vector orbit lines & minimalist KSP-style body nodes
    for (const b of system.bodies) {
      const isChildOfPlanet = isPlanetChild(b);
      if (isChildOfPlanet && b.parentBodyId) {
        const expanded = zoom >= 2.0 || activeParentIds.has(b.parentBodyId);
        if (!expanded) continue;
      }

      const isSelected = b.id === selectedBodyId;
      const isCurrent =
        b.id === state.currentBodyId &&
        !isInDeepCruise &&
        (!orbital || orbital.parentId === b.id);
      const exp = state.bodyExploration[b.id];

      // 1. Orbit curves for non-planet-child bodies (planets, dwarf planets, comets, belts, Star B & its planets)
      if (!isChildOfPlanet) {
        const parentStar = b.parentBodyId ? bodyById.get(b.parentBodyId) : undefined;
        const centerAu = parentStar && primaryScreen.has(parentStar.id)
          ? { x: primaryScreen.get(parentStar.id)!.xAu, y: primaryScreen.get(parentStar.id)!.yAu }
          : { x: 0, y: 0 };
        const centerScr = parentStar && primaryScreen.has(parentStar.id)
          ? primaryScreen.get(parentStar.id)!
          : { sx: cx, sy: cy };
        const ecc = b.eccentricity ?? 0;

        if (b.kind === 'ASTEROID_BELT' || b.kind === 'ICE_BELT') {
          if (parentStar) {
            const pEdge = auToScreen(centerAu.x + b.orbitAu, centerAu.y);
            const rPx = Math.max(8, Math.hypot(pEdge.sx - centerScr.sx, pEdge.sy - centerScr.sy));
            ctx.save();
            ctx.strokeStyle =
              b.kind === 'ICE_BELT' ? 'rgba(125,211,252,0.22)' : 'rgba(148,163,184,0.22)';
            ctx.lineWidth = Math.max(2.5, Math.min(6, 3 * Math.sqrt(zoom)));
            ctx.setLineDash([1.5, 5]);
            ctx.beginPath();
            ctx.arc(centerScr.sx, centerScr.sy, rPx, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          } else {
            const rPx = mapRadius(b.orbitAu, basePx);
            ctx.save();
            ctx.strokeStyle =
              b.kind === 'ICE_BELT' ? 'rgba(125,211,252,0.24)' : 'rgba(148,163,184,0.22)';
            ctx.lineWidth = Math.max(3, Math.min(7, 3.5 * Math.sqrt(zoom)));
            ctx.setLineDash([1.5, 5]);
            ctx.beginPath();
            ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        } else if (b.orbitAu > 0.001 && ecc >= 0.08) {
          // True Keplerian ellipse (Comets, Pluto, Eris)
          const samples = 64;
          const argPeri = b.argPeriRad ?? 0;
          ctx.save();
          ctx.strokeStyle = isSelected
            ? 'rgba(56,189,248,0.78)'
            : b.kind === 'COMET'
              ? 'rgba(125,211,252,0.34)'
              : 'rgba(100,116,139,0.45)';
          ctx.lineWidth = isSelected ? 1.3 : 0.85;
          if (b.kind === 'COMET') ctx.setLineDash([3, 3]);
          ctx.beginPath();
          for (let i = 0; i <= samples; i++) {
            const M = (i / samples) * Math.PI * 2;
            const pos = bodyPositionAuElliptic(b.orbitAu, ecc, M, argPeri, 1, 0);
            const pt = auToScreen(centerAu.x + pos.x, centerAu.y + pos.y);
            if (i === 0) ctx.moveTo(pt.sx, pt.sy);
            else ctx.lineTo(pt.sx, pt.sy);
          }
          ctx.closePath();
          ctx.stroke();
          ctx.restore();
        } else if (b.orbitAu > 0.001) {
          if (parentStar) {
            const pEdge = auToScreen(centerAu.x + b.orbitAu, centerAu.y);
            const rPx = Math.max(6, Math.hypot(pEdge.sx - centerScr.sx, pEdge.sy - centerScr.sy));
            ctx.strokeStyle = isSelected
              ? 'rgba(56,189,248,0.72)'
              : isCurrent
                ? 'rgba(52,211,153,0.42)'
                : 'rgba(51,65,85,0.46)';
            ctx.lineWidth = isSelected ? 1.2 : 0.75;
            ctx.beginPath();
            ctx.arc(centerScr.sx, centerScr.sy, rPx, 0, Math.PI * 2);
            ctx.stroke();
          } else {
            const rPx = mapRadius(b.orbitAu, basePx);
            ctx.strokeStyle = isSelected
              ? 'rgba(56,189,248,0.72)'
              : isCurrent
                ? 'rgba(52,211,153,0.42)'
                : 'rgba(51,65,85,0.52)';
            ctx.lineWidth = isSelected ? 1.3 : 0.8;
            ctx.beginPath();
            ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }

      // 2. Screen coordinates
      let sx: number;
      let sy: number;
      if (isChildOfPlanet && b.parentBodyId && primaryScreen.has(b.parentBodyId)) {
        const pScr = primaryScreen.get(b.parentBodyId)!;
        const siblings = childrenByParent.get(b.parentBodyId) ?? [b];
        const sibIdx = Math.max(0, siblings.findIndex((s) => s.id === b.id));
        const mLocal = getBodyStateInParent(b.id, state.systemDay, star, gravMap);
        const mAng = Math.atan2(mLocal.r.z, mLocal.r.x);
        const stepPx = Math.max(6.5, Math.min(13, 6.5 * Math.sqrt(zoom)));
        const mRadPx = b.kind === 'RING' ? Math.max(8, stepPx * 0.95) : 9 + sibIdx * stepPx;

        ctx.save();
        ctx.strokeStyle =
          b.kind === 'RING'
            ? isSelected
              ? 'rgba(253,230,138,0.85)'
              : 'rgba(216,197,158,0.5)'
            : isSelected
              ? 'rgba(56,189,248,0.65)'
              : 'rgba(71,85,105,0.42)';
        ctx.lineWidth = b.kind === 'RING' ? 2.2 : 0.65;
        if (b.kind === 'RING') ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.arc(pScr.sx, pScr.sy, mRadPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        sx = pScr.sx + Math.cos(mAng) * mRadPx;
        sy = pScr.sy + Math.sin(mAng) * mRadPx;
      } else {
        const cached = primaryScreen.get(b.id);
        if (cached) {
          sx = cached.sx;
          sy = cached.sy;
        } else {
          const bh = getBodyHelioStateSI(b.id, state.systemDay, star, gravMap);
          const p = auToScreen(bh.r.x / AU_M, bh.r.z / AU_M);
          sx = p.sx;
          sy = p.sy;
        }
      }

      hitNodes.push({ id: b.id, sx, sy });

      // 3. Draw node icon
      if (b.kind === 'STAR') {
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(sx, sy, 5.2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(sx, sy, 2.3, 0, Math.PI * 2);
        ctx.fill();
      } else if (b.kind === 'RING') {
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
        ctx.stroke();
      } else if (b.kind === 'COMET') {
        // Comet nucleus + short anti-solar tail vector
        const dx = sx - cx;
        const dy = sy - cy;
        const dLen = Math.hypot(dx, dy) || 1;
        ctx.strokeStyle = 'rgba(125,211,252,0.75)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + (dx / dLen) * 10, sy + (dy / dLen) * 10);
        ctx.stroke();
        ctx.fillStyle = '#e0f2fe';
        ctx.beginPath();
        ctx.arc(sx, sy, 2.3, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const rNode =
          b.kind === 'GAS_GIANT'
            ? 4.4
            : b.kind === 'ICE_GIANT'
              ? 3.7
              : b.kind === 'TERRESTRIAL'
                ? 3.4
                : b.kind === 'DWARF_PLANET'
                  ? 2.4
                  : b.kind === 'ICE_MOON' || b.kind === 'ROCKY_MOON'
                    ? 2.2
                    : 2.8;

        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.arc(sx, sy, rNode, 0, Math.PI * 2);
        ctx.fill();

        if (exp?.certified) {
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(sx, sy, rNode + 3.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      if (isSelected) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.2;
        const rr = 9;
        ctx.beginPath();
        ctx.moveTo(sx, sy - rr);
        ctx.lineTo(sx + rr, sy);
        ctx.lineTo(sx, sy + rr);
        ctx.lineTo(sx - rr, sy);
        ctx.closePath();
        ctx.stroke();
      }

      const label = shortBodyName(b.name);
      const kids = b.kind !== 'STAR' ? childrenByParent.get(b.id) : undefined;
      const collapsedKidsCount =
        kids && kids.length > 0 && zoom < 2.0 && !activeParentIds.has(b.id) ? kids.length : 0;

      ctx.font = isSelected
        ? '600 10.5px "JetBrains Mono", monospace'
        : '9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = isSelected ? '#e0f2fe' : isCurrent ? '#a7f3d0' : '#8ba0bc';
      ctx.fillText(label, sx + 9, sy + 3);

      if (collapsedKidsCount > 0) {
        const textW = ctx.measureText(label).width;
        ctx.fillStyle = '#38bdf8';
        ctx.font = '600 9px "JetBrains Mono", monospace';
        ctx.fillText(`+${collapsedKidsCount}`, sx + 12 + textW, sy + 3);
      }
    }

    screenNodesRef.current = hitNodes;

    // If ship is currently in heliocentric orbit (e.g. during interplanetary transfer), draw its live conic trajectory!
    if (orbital && orbital.parentId === starBody.id && state.orbitRegime !== 'SURFACE') {
      const starInfo = gravMap.get(starBody.id)!;
      const shipConic = sampleOrbitPath(
        orbital.r,
        orbital.v,
        starInfo.mu,
        starInfo.radiusM,
        Infinity,
        96
      );
      if (shipConic.points.length > 1) {
        ctx.save();
        ctx.strokeStyle = orbital.throttle > 0.01 ? '#fde68a' : 'rgba(56,189,248,0.85)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        shipConic.points.forEach((pt, idx) => {
          const sPt = auToScreen(pt.x / AU_M, pt.z / AU_M);
          if (idx === 0) ctx.moveTo(sPt.sx, sPt.sy);
          else ctx.lineTo(sPt.sx, sPt.sy);
        });
        if (shipConic.closed) ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
    }

    // Mode B: Lambert Transfer Preview Conic Arc + Intercept Marker
    const shipScr = auToScreen(shipPosAu.x, shipPosAu.y);
    if (
      transferPreview?.valid &&
      !transferPreview.isMoonTransfer &&
      transferPreview.transferArcPoints.length > 1
    ) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = transferPreview.engineMode === 'LIQUID' ? '#f59e0b' : '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      transferPreview.transferArcPoints.forEach((pt, idx) => {
        const sPt = auToScreen(pt.x / AU_M, pt.z / AU_M);
        if (idx === 0) ctx.moveTo(sPt.sx, sPt.sy);
        else ctx.lineTo(sPt.sx, sPt.sy);
      });
      ctx.stroke();

      // Target intercept ghost circle + X marker
      const intAuX = transferPreview.interceptPos.x / AU_M;
      const intAuZ = transferPreview.interceptPos.z / AU_M;
      const intScr = auToScreen(intAuX, intAuZ);
      ctx.setLineDash([]);
      ctx.strokeStyle = transferPreview.engineMode === 'LIQUID' ? '#fde68a' : '#7dd3fc';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(intScr.sx, intScr.sy, 6.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(intScr.sx - 4, intScr.sy - 4);
      ctx.lineTo(intScr.sx + 4, intScr.sy + 4);
      ctx.moveTo(intScr.sx + 4, intScr.sy - 4);
      ctx.lineTo(intScr.sx - 4, intScr.sy + 4);
      ctx.stroke();
      ctx.font = '9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = '#fde68a';
      ctx.fillText(
        `Перехват (${(transferPreview.waitDays + transferPreview.tofDays).toFixed(1)} дн.)`,
        intScr.sx + 9,
        intScr.sy - 5
      );
      ctx.restore();
    } else if (orbital?.autopilot?.kind === 'INTERPLANETARY') {
      // Active Autopilot intercept prediction at scheduled arrivalDay
      const tgtHelio = getBodyHelioStateSI(
        orbital.autopilot.targetBodyId,
        orbital.autopilot.arrivalDay,
        star,
        gravMap
      );
      const intScr = auToScreen(tgtHelio.r.x / AU_M, tgtHelio.r.z / AU_M);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(245,158,11,0.65)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(shipScr.sx, shipScr.sy);
      ctx.lineTo(intScr.sx, intScr.sy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(intScr.sx, intScr.sy, 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else if (selectedBodyId !== state.currentBodyId) {
      const selNode = hitNodes.find((n) => n.id === selectedBodyId);
      if (selNode) {
        ctx.save();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = 'rgba(56,189,248,0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(shipScr.sx, shipScr.sy);
        ctx.lineTo(selNode.sx, selNode.sy);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Minimalist EXODUS-1 ship vector chevron rotated to ship attitude
    drawChevron(shipScr.sx, shipScr.sy, orbital?.attitude ?? null, (orbital?.throttle ?? 0) > 0.01);

    ctx.restore();
  }, [
    system,
    star,
    gravMap,
    orbital,
    orbitPreview,
    transferPreview,
    scope,
    state.systemDay,
    state.orbitRegime,
    state.currentBodyId,
    state.bodyExploration,
    selectedBodyId,
    shipPosAu,
    scaleMode,
    maxOrbitAu,
    zoom,
    pan,
  ]);

  const findHitBody = (e: React.MouseEvent<HTMLCanvasElement> | React.PointerEvent<HTMLCanvasElement>): string | null => {
    const cv = canvasRef.current;
    if (!cv) return null;
    const rect = cv.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let bestId: string | null = null;
    let bestD = 22;
    for (const node of screenNodesRef.current) {
      const d = Math.hypot(x - node.sx, y - node.sy);
      if (d < bestD) {
        bestD = d;
        bestId = node.id;
      }
    }
    return bestId;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
      moved: false,
    };
    canvasRef.current?.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (!dragRef.current.moved && Math.hypot(dx, dy) > 4) {
      dragRef.current.moved = true;
    }
    if (dragRef.current.moved) {
      setPan({ x: dragRef.current.origPanX + dx, y: dragRef.current.origPanY + dy });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.moved) return;
    const hitId = findHitBody(e);
    if (hitId) {
      shipAudio.play('click');
      onSelectBody(hitId);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const hitId = findHitBody(e);
    if (hitId) {
      shipAudio.play('click');
      onSelectBody(hitId);
      onSlewToBody?.(hitId);
    }
  };

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rawDelta =
        e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 120 : e.deltaY;
      const clampedDelta = Math.max(-110, Math.min(110, rawDelta));
      setZoom((prev) => Math.max(0.35, Math.min(24, prev * Math.exp(-clampedDelta * 0.001))));
    };
    cv.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => cv.removeEventListener('wheel', onNativeWheel);
  }, []);

  const centerOnShip = () => {
    shipAudio.play('click');
    if (scope === 'SOI') {
      setPan({ x: 0, y: 0 });
      return;
    }
    const cv = canvasRef.current;
    if (!cv) return;
    const rect = cv.getBoundingClientRect();
    const basePx = Math.min(rect.width, rect.height) * 0.44;
    const rAu = Math.hypot(shipPosAu.x, shipPosAu.y);
    if (rAu < 1e-6) {
      setPan({ x: 0, y: 0 });
      return;
    }
    const rPx = mapRadius(rAu, basePx);
    setPan({
      x: -((shipPosAu.x / rAu) * rPx),
      y: -((shipPosAu.y / rAu) * rPx),
    });
  };

  return (
    <div className={`flex flex-col bg-[#04060a] border border-[#1c273a] overflow-hidden ${className}`}>
      {/* Tactical Vector Map Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#080d16] border-b border-[#1c273a] px-3 py-1.5 text-xs">
        <div className="flex items-center gap-2 text-[11px]">
          <span className="text-[#e2ecfa] font-semibold whitespace-nowrap">КАРТА ОРБИТ</span>
          <span className="text-[#586c86]">·</span>
          <span className="text-[#34d399] whitespace-nowrap">
            HZ {system.hzInnerAu}–{system.hzOuterAu} а.е.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* SYSTEM vs LOCAL SOI Scope Toggle */}
          <div className="flex border border-[#1c273a] bg-[#04060a]">
            <button
              onClick={() => {
                shipAudio.play('click');
                setScope('SYSTEM');
              }}
              className={`px-2 py-0.5 text-[11px] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                scope === 'SYSTEM'
                  ? 'bg-[#0e263d] text-[#7dd3fc] font-semibold'
                  : 'text-[#7c8ea6] hover:text-white'
              }`}
              title="Гелиоцентрическая карта всей звёздной системы"
            >
              <Globe className="w-3 h-3" />
              Система
            </button>
            <button
              onClick={() => {
                shipAudio.play('click');
                setScope('SOI');
              }}
              className={`px-2 py-0.5 text-[11px] inline-flex items-center gap-1 border-l border-[#1c273a] cursor-pointer whitespace-nowrap ${
                scope === 'SOI'
                  ? 'bg-[#0e263d] text-[#34d399] font-semibold'
                  : 'text-[#7c8ea6] hover:text-white'
              }`}
              title="Локальная орбита внутри текущей сферы влияния (SOI)"
            >
              <Orbit className="w-3 h-3" />
              Орбита SOI
            </button>
          </div>

          {/* Log / Linear Toggle (only in System scope) */}
          {scope === 'SYSTEM' && (
            <div className="flex border border-[#1c273a] bg-[#04060a]">
              <button
                onClick={() => {
                  shipAudio.play('click');
                  onChangeScaleMode('LOG');
                }}
                className={`px-2 py-0.5 text-[11px] cursor-pointer whitespace-nowrap ${
                  scaleMode === 'LOG'
                    ? 'bg-[#17304d] text-[#7dd3fc] font-semibold'
                    : 'text-[#7c8ea6] hover:text-white'
                }`}
              >
                Лог
              </button>
              <button
                onClick={() => {
                  shipAudio.play('click');
                  onChangeScaleMode('LINEAR');
                }}
                className={`px-2 py-0.5 text-[11px] cursor-pointer whitespace-nowrap ${
                  scaleMode === 'LINEAR'
                    ? 'bg-[#17304d] text-[#7dd3fc] font-semibold'
                    : 'text-[#7c8ea6] hover:text-white'
                }`}
              >
                Лин
              </button>
            </div>
          )}

          <div className="flex items-center border border-[#1c273a] bg-[#04060a]">
            <button
              onClick={() => setZoom((z) => Math.min(24, z * 1.35))}
              className="p-1 text-[#8ba0bc] hover:text-white cursor-pointer"
              title="Приблизить карту"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setZoom((z) => Math.max(0.35, z / 1.35))}
              className="p-1 text-[#8ba0bc] hover:text-white border-x border-[#1c273a] cursor-pointer"
              title="Отдалить карту"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={centerOnShip}
              className="p-1 text-[#8ba0bc] hover:text-[#38bdf8] border-r border-[#1c273a] cursor-pointer"
              title="Центрировать на корабле EXODUS-1"
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => {
                shipAudio.play('click');
                setZoom(1.0);
                setPan({ x: 0, y: 0 });
              }}
              className="p-1 text-[#8ba0bc] hover:text-white cursor-pointer"
              title="Сбросить масштаб и позицию"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Pure 2D Vector Canvas */}
      <div className="relative flex-1 min-h-[280px]">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={handleDoubleClick}
          className="w-full h-full block cursor-crosshair active:cursor-grabbing touch-none"
        />
        <div className="absolute bottom-2 left-3 right-3 flex justify-between text-[10px] text-[#7c8ea6] pointer-events-none">
          <span>
            {scope === 'SOI'
              ? `SOI: ${shortBodyName(gravMap.get(orbital?.parentId ?? state.currentBodyId)?.name ?? '')} · Pe/Ap и маневровый узел`
              : 'Клик — выбор · 2×клик — навести визор · Колесо — зум'}
          </span>
          <span>▲ EXODUS-1 · {zoom.toFixed(1)}×</span>
        </div>
      </div>
    </div>
  );
};
