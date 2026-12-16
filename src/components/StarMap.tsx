import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Radar,
  Rocket,
  Snowflake,
  AlertTriangle,
  Crosshair,
  ZoomIn,
  ZoomOut,
  Sparkles,
  CheckCircle2,
  Flame,
  Eye,
} from 'lucide-react';
import { getSectorStars, starDistanceLy } from '../engine/galaxyGen';
import { tempToColor } from '../engine/blackbody';
import { computeHybridFlightPlan, PHASE_LABELS } from '../engine/relativity';
import {
  formatDurationDays,
  getDeepIrScanRangeLy,
  getDriveSpecs,
  getEffectiveInterferometerRange,
  getOperationDurations,
  getShipMassBreakdown,
} from '../state/gameState';
import type { GameState, StarNode } from '../types/game';

const IR_HALF_WIDTH_RAD = (13 * Math.PI) / 180; // 26 deg total cone

interface StarMapProps {
  state: GameState;
  onScanStar: (starId: string) => void;
  onStartDeepIrScan: (angleRad: number, rangeLy: number, halfWidthRad: number) => void;
  onPutAllInStasis: () => void;
  onLaunchFlight: (targetStarId: string, betaLiq: number, betaMax: number) => void;
}

export const StarMap: React.FC<StarMapProps> = ({
  state,
  onScanStar,
  onStartDeepIrScan,
  onPutAllInStasis,
  onLaunchFlight,
}) => {
  const stars = useMemo(() => getSectorStars(), []);
  const visibleStars = useMemo(
    () =>
      stars.filter(
        (s) =>
          !s.isRogue ||
          state.discoveredRogueIds.includes(s.id) ||
          state.visitedStarIds.includes(s.id) ||
          s.id === state.currentStarId
      ),
    [stars, state.discoveredRogueIds, state.visitedStarIds, state.currentStarId]
  );

  const currentStar = useMemo(
    () => stars.find((s) => s.id === state.currentStarId) || stars[0],
    [stars, state.currentStarId]
  );

  const [selectedStarId, setSelectedStarId] = useState<string>(() => {
    if (state.currentStarId === 'sol') return 'alpha-cen-a';
    const nearest = visibleStars
      .filter((s) => s.id !== state.currentStarId)
      .sort((a, b) => starDistanceLy(a, currentStar) - starDistanceLy(b, currentStar))[0];
    return nearest?.id ?? 'sol';
  });

  const [mapMode, setMapMode] = useState<'OPTICAL' | 'DEEP_IR'>('OPTICAL');
  const [irAimAngleRad, setIrAimAngleRad] = useState<number>(0.42);
  const [filterMode, setFilterMode] = useState<'ALL' | 'LANDMARKS' | 'ROGUES' | 'SCANNED' | 'HABITABLE' | 'NEAR'>('ALL');
  const [zoom, setZoom] = useState<number>(6.2); // pixels per ly
  const [pan, setPan] = useState<{ x: number; y: number }>({
    x: -currentStar.x,
    y: -currentStar.y,
  });

  const driveSpecs = useMemo(() => getDriveSpecs(state), [state]);
  const mass = useMemo(() => getShipMassBreakdown(state), [state]);
  const durs = useMemo(() => getOperationDurations(state), [state]);
  const scanTask = state.activeTasks.find((t) => t.slot === 'INTERFEROMETER');
  const crewTask = state.activeTasks.find((t) => t.slot === 'CREW');
  const orbitBusy = state.activeTasks.some((t) => t.slot === 'ORBIT');
  const [betaLiq, setBetaLiq] = useState<number>(Math.min(0.05, driveSpecs.maxBetaLiq));
  const [betaMax, setBetaMax] = useState<number>(Math.min(0.32, driveSpecs.maxBetaIon));

  // Keep sliders within upgraded/current module bounds
  useEffect(() => {
    setBetaLiq((prev) => Math.min(prev, driveSpecs.maxBetaLiq));
    setBetaMax((prev) => Math.max(0.05, Math.min(prev, driveSpecs.maxBetaIon)));
  }, [driveSpecs.maxBetaLiq, driveSpecs.maxBetaIon]);

  const selectedStar: StarNode = useMemo(
    () => visibleStars.find((s) => s.id === selectedStarId) || currentStar,
    [visibleStars, selectedStarId, currentStar]
  );

  const distanceLy = useMemo(
    () => starDistanceLy(currentStar, selectedStar),
    [currentStar, selectedStar]
  );

  const scanInfo = state.longRangeScans[selectedStar.id];
  const isCurrent = selectedStar.id === currentStar.id;
  const isVisited = state.visitedStarIds.includes(selectedStar.id);
  const scanRangeLy = getEffectiveInterferometerRange(state);
  const irRangeLy = getDeepIrScanRangeLy(state);
  const inScanRange = distanceLy <= scanRangeLy;
  const landmarkCount = useMemo(() => visibleStars.filter((s) => Boolean(s.landmark)).length, [visibleStars]);
  const discoveredRogueCount = useMemo(
    () => visibleStars.filter((s) => Boolean(s.isRogue)).length,
    [visibleStars]
  );

  const flightPlan = useMemo(() => {
    if (isCurrent) return null;
    return computeHybridFlightPlan(distanceLy, betaLiq, Math.max(betaLiq, betaMax), driveSpecs);
  }, [isCurrent, distanceLy, betaLiq, betaMax, driveSpecs]);

  const awakeHumans = state.crew
    .filter((c) => !c.inStasis)
    .reduce((acc, c) => acc + c.count, 0);

  const totalLiqNeeded = flightPlan ? flightPlan.fuelLiqT + flightPlan.awakeLoxT : 0;
  const totalIonNeeded = flightPlan ? flightPlan.fuelIonT : 0;
  const enoughLiq = state.resources.lh2Lox >= totalLiqNeeded;
  const enoughIon = state.resources.ionFuel >= totalIonNeeded;
  const inOrbitalTransit = Boolean(
    state.orbital &&
      (state.orbital.autopilot?.kind === 'INTERPLANETARY' || state.orbital.parentId !== state.currentBodyId)
  );
  const canLaunch =
    !isCurrent &&
    !state.interstellarFlight &&
    !state.intraTransfer &&
    !inOrbitalTransit &&
    !orbitBusy &&
    state.orbitRegime !== 'SURFACE' &&
    flightPlan !== null &&
    enoughLiq &&
    enoughIon &&
    (betaLiq > 0.005 || betaMax > 0.01);

  // Certified stars lookup
  const certifiedStarIds = useMemo(() => {
    const set = new Set<string>();
    state.radioPackets.forEach((p) => set.add(p.starId));
    return set;
  }, [state.radioPackets]);

  // Filtered stars for highlight / quick list
  const filteredStars = useMemo(() => {
    return visibleStars
      .filter((s) => {
        if (filterMode === 'LANDMARKS') return Boolean(s.landmark);
        if (filterMode === 'ROGUES') return Boolean(s.isRogue);
        if (filterMode === 'SCANNED') return Boolean(state.longRangeScans[s.id]) || state.visitedStarIds.includes(s.id);
        if (filterMode === 'HABITABLE') {
          const sc = state.longRangeScans[s.id];
          return sc?.hzSignature === 'STRONG' || sc?.hzSignature === 'PROMISING' || certifiedStarIds.has(s.id);
        }
        if (filterMode === 'NEAR') return starDistanceLy(s, currentStar) <= 20;
        return true;
      })
      .sort((a, b) => starDistanceLy(a, currentStar) - starDistanceLy(b, currentStar));
  }, [visibleStars, filterMode, state.longRangeScans, state.visitedStarIds, certifiedStarIds, currentStar]);

  // Canvas rendering & interaction
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number; moved: boolean } | null>(null);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = cv.getBoundingClientRect();
    const cw = Math.max(300, Math.floor(rect.width));
    const ch = Math.max(300, Math.floor(rect.height));
    if (cv.width !== cw * dpr || cv.height !== ch * dpr) {
      cv.width = cw * dpr;
      cv.height = ch * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = mapMode === 'DEEP_IR' ? '#08040d' : '#04060a';
    ctx.fillRect(0, 0, cw, ch);

    const cx = cw / 2;
    const cy = ch / 2;
    const toScreen = (x: number, y: number) => ({
      sx: cx + (x + pan.x) * zoom,
      sy: cy - (y + pan.y) * zoom,
    });

    // Subtle coordinate grid around Sol (scales dynamically from Sol sector to 1400 ly deep space)
    const solScreen = toScreen(0, 0);
    ctx.strokeStyle = mapMode === 'DEEP_IR' ? 'rgba(92,35,62,0.45)' : 'rgba(28,39,58,0.65)';
    ctx.lineWidth = 1;
    const rings =
      zoom < 0.85
        ? [100, 300, 600, 1000, 1400]
        : zoom < 2.6
          ? [40, 100, 250, 500, 800]
          : [10, 20, 40, 60, 80];
    for (const rLy of rings) {
      const rPx = rLy * zoom;
      if (rPx < 14) continue;
      ctx.beginPath();
      ctx.arc(solScreen.sx, solScreen.sy, rPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = mapMode === 'DEEP_IR' ? 'rgba(190,110,145,0.75)' : 'rgba(88,108,134,0.85)';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillText(`${rLy} св.л`, solScreen.sx + 4, solScreen.sy - rPx + 12);
    }

    // Current interferometer scan radius ring around ship's current star
    const curScreen = toScreen(currentStar.x, currentStar.y);
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = mapMode === 'DEEP_IR' ? 'rgba(251,113,133,0.34)' : 'rgba(56,189,248,0.28)';
    ctx.beginPath();
    ctx.arc(curScreen.sx, curScreen.sy, (mapMode === 'DEEP_IR' ? irRangeLy : scanRangeLy) * zoom, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Deep IR / Microlensing scan cones (previously completed + active aimable 26° cone)
    if (mapMode === 'DEEP_IR') {
      for (const cone of state.irScanCones) {
        const o = toScreen(cone.originX, cone.originY);
        const rPx = cone.rangeLy * zoom;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(o.sx, o.sy);
        ctx.arc(o.sx, o.sy, rPx, -cone.angleRad - cone.halfWidthRad, -cone.angleRad + cone.halfWidthRad);
        ctx.closePath();
        ctx.fillStyle = 'rgba(244,63,94,0.075)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(244,63,94,0.28)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }

      // Active aimable 26° cone from current ship location
      const activeRPx = irRangeLy * zoom;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(curScreen.sx, curScreen.sy);
      ctx.arc(
        curScreen.sx,
        curScreen.sy,
        activeRPx,
        -irAimAngleRad - IR_HALF_WIDTH_RAD,
        -irAimAngleRad + IR_HALF_WIDTH_RAD
      );
      ctx.closePath();
      const coneGrad = ctx.createRadialGradient(curScreen.sx, curScreen.sy, 4, curScreen.sx, curScreen.sy, activeRPx);
      coneGrad.addColorStop(0, 'rgba(251,113,133,0.26)');
      coneGrad.addColorStop(1, 'rgba(245,158,11,0.06)');
      ctx.fillStyle = coneGrad;
      ctx.fill();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = 'rgba(251,113,133,0.85)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Center aim axis
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = 'rgba(253,164,175,0.55)';
      ctx.beginPath();
      ctx.moveTo(curScreen.sx, curScreen.sy);
      ctx.lineTo(
        curScreen.sx + Math.cos(irAimAngleRad) * activeRPx,
        curScreen.sy - Math.sin(irAimAngleRad) * activeRPx
      );
      ctx.stroke();
      ctx.restore();
    }

    // Route line to selected star
    const selScreen = toScreen(selectedStar.x, selectedStar.y);
    if (!isCurrent) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = canLaunch ? 'rgba(56,189,248,0.8)' : 'rgba(245,158,11,0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(curScreen.sx, curScreen.sy);
      ctx.lineTo(selScreen.sx, selScreen.sy);
      ctx.stroke();
      ctx.restore();

      // Distance midpoint label
      const mx = (curScreen.sx + selScreen.sx) / 2;
      const my = (curScreen.sy + selScreen.sy) / 2;
      ctx.fillStyle = '#04060a';
      ctx.fillRect(mx - 32, my - 9, 64, 16);
      ctx.fillStyle = '#7dd3fc';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${distanceLy.toFixed(2)} св.л`, mx, my + 3);
      ctx.textAlign = 'left';
    }

    // Draw stars (only visible stars — undiscovered rogues remain hidden!)
    const visibleSet = new Set(filteredStars.map((s) => s.id));

    for (const s of visibleStars) {
      const { sx, sy } = toScreen(s.x, s.y);
      if (sx < -40 || sx > cw + 40 || sy < -40 || sy > ch + 40) continue;

      const dimmed = filterMode !== 'ALL' && !visibleSet.has(s.id) && s.id !== currentStar.id && s.id !== selectedStar.id;
      const starCol = s.isRogue ? '#fb7185' : tempToColor(s.tempK);
      const isCur = s.id === currentStar.id;
      const isSel = s.id === selectedStar.id;
      const visited = state.visitedStarIds.includes(s.id);
      const sc = state.longRangeScans[s.id];
      const cert = certifiedStarIds.has(s.id);

      const baseR = s.landmark
        ? 5.2
        : s.spectral === 'B' || s.spectral === 'A'
          ? 4.4
          : s.spectral === 'F' || s.spectral === 'G'
            ? 3.8
            : 3.0;
      const isLandmarkDoc = Boolean(s.landmark && state.documentedLandmarks[s.id]);

      ctx.globalAlpha = dimmed ? 0.14 : 1;

      // Subtle glow (vivid accent halo for Cosmic Landmarks)
      const glowR = s.landmark ? baseR * 4.4 : baseR * 3.2;
      const gr = ctx.createRadialGradient(sx, sy, 0, sx, sy, glowR);
      gr.addColorStop(0, s.landmark ? s.landmark.accentColor : starCol);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(sx, sy, glowR, 0, Math.PI * 2);
      ctx.fill();

      // Star core
      ctx.fillStyle = starCol;
      ctx.beginPath();
      ctx.arc(sx, sy, baseR, 0, Math.PI * 2);
      ctx.fill();

      // Landmark diamond beacon or Dark-Space Rogue IR beacon
      if (s.isRogue) {
        const dR = baseR + 4.8;
        ctx.save();
        ctx.setLineDash([2, 2]);
        ctx.strokeStyle = '#fb7185';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(sx, sy - dR);
        ctx.lineTo(sx + dR, sy);
        ctx.lineTo(sx, sy + dR);
        ctx.lineTo(sx - dR, sy);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      } else if (s.landmark) {
        const dR = baseR + 5.5;
        ctx.strokeStyle = isLandmarkDoc ? '#34d399' : s.landmark.accentColor;
        ctx.lineWidth = isLandmarkDoc ? 1.8 : 1.4;
        ctx.beginPath();
        ctx.moveTo(sx, sy - dR);
        ctx.lineTo(sx + dR, sy);
        ctx.lineTo(sx, sy + dR);
        ctx.lineTo(sx - dR, sy);
        ctx.closePath();
        ctx.stroke();
      } else if (cert) {
        // Habitable / certified ring
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, baseR + 5, 0, Math.PI * 2);
        ctx.stroke();
      } else if (sc?.hzSignature === 'STRONG' || sc?.hzSignature === 'PROMISING') {
        ctx.strokeStyle = sc.hzSignature === 'STRONG' ? 'rgba(52,211,153,0.85)' : 'rgba(245,158,11,0.7)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(sx, sy, baseR + 4.5, 0, Math.PI * 2);
        ctx.stroke();
      } else if (visited) {
        ctx.strokeStyle = 'rgba(148,163,184,0.6)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(sx, sy, baseR + 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Current ship marker
      if (isCur) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, baseR + 8, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Selected crosshair
      if (isSel) {
        const rSel = baseR + 10;
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(sx - rSel - 4, sy);
        ctx.lineTo(sx - rSel + 2, sy);
        ctx.moveTo(sx + rSel - 2, sy);
        ctx.lineTo(sx + rSel + 4, sy);
        ctx.moveTo(sx, sy - rSel - 4);
        ctx.lineTo(sx, sy - rSel + 2);
        ctx.moveTo(sx, sy + rSel - 2);
        ctx.lineTo(sx, sy + rSel + 4);
        ctx.stroke();
      }

      // Labels for close/important/landmark/rogue/zoomed stars
      if (
        isCur ||
        isSel ||
        s.landmark ||
        s.isRogue ||
        (zoom >= 1.8 && s.isReal) ||
        cert ||
        sc?.hzSignature === 'STRONG' ||
        zoom >= 9.5
      ) {
        ctx.fillStyle = isSel
          ? '#f8fafc'
          : isCur
            ? '#7dd3fc'
            : s.isRogue
              ? '#fda4af'
              : s.landmark
                ? isLandmarkDoc
                  ? '#6ee7b7'
                  : '#e9d5ff'
                : '#94a3b8';
        ctx.font =
          isSel || isCur || s.landmark || s.isRogue
            ? '11px "JetBrains Mono", monospace'
            : '10px "JetBrains Mono", monospace';
        ctx.fillText(s.name, sx + baseR + 8, sy + 3);
      }
    }

    ctx.restore();
  }, [
    visibleStars,
    filteredStars,
    filterMode,
    mapMode,
    irAimAngleRad,
    irRangeLy,
    state.irScanCones,
    pan,
    zoom,
    currentStar,
    selectedStar,
    isCurrent,
    canLaunch,
    distanceLy,
    scanRangeLy,
    state.visitedStarIds,
    state.longRangeScans,
    state.documentedLandmarks,
    certifiedStarIds,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
    setPan({
      x: dragRef.current.panX + dx / zoom,
      y: dragRef.current.panY - dy / zoom,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.moved) return;

    const cv = canvasRef.current;
    if (!cv) return;
    const rect = cv.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;
    const cx = rect.width / 2;
    const cy = rect.height / 2;

    let bestStar: StarNode | null = null;
    let bestDistPx = 22;
    for (const s of visibleStars) {
      const sx = cx + (s.x + pan.x) * zoom;
      const sy = cy - (s.y + pan.y) * zoom;
      const d = Math.hypot(clickX - sx, clickY - sy);
      if (d < bestDistPx) {
        bestDistPx = d;
        bestStar = s;
      }
    }
    if (bestStar) {
      setSelectedStarId(bestStar.id);
    } else if (mapMode === 'DEEP_IR') {
      const worldX = (clickX - cx) / zoom - pan.x;
      const worldY = (cy - clickY) / zoom - pan.y;
      setIrAimAngleRad(Math.atan2(worldY - currentStar.y, worldX - currentStar.x));
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    setZoom((z) => Math.max(0.18, Math.min(26, z * Math.exp(-e.deltaY * 0.0012))));
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 max-w-[1440px] mx-auto w-full">
      {/* Left 8 columns: Interactive 2D Sector Star Map */}
      <div className="lg:col-span-8 flex flex-col gap-3">
        <div className="bg-[#0b1018] border border-[#1c273a] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#e2ecfa] font-semibold">ГАЛАКТИЧЕСКИЙ СЕКТОР</span>
            <div className="inline-flex border border-[#243248]">
              <button
                onClick={() => setMapMode('OPTICAL')}
                className={`px-2 py-0.5 text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                  mapMode === 'OPTICAL'
                    ? 'bg-[#0e263d] text-[#bae6fd] font-semibold'
                    : 'bg-[#04060a] text-[#7c8ea6] hover:text-white'
                }`}
              >
                <Eye className="w-3 h-3" /> ОПТИКА
              </button>
              <button
                onClick={() => {
                  setMapMode('DEEP_IR');
                  setPan({ x: -currentStar.x, y: -currentStar.y });
                  if (zoom < 2.2) setZoom(4.5);
                }}
                className={`px-2 py-0.5 text-[11px] inline-flex items-center gap-1 cursor-pointer border-l border-[#243248] ${
                  mapMode === 'DEEP_IR'
                    ? 'bg-[#311020] text-[#fda4af] font-semibold'
                    : 'bg-[#04060a] text-[#7c8ea6] hover:text-[#fda4af]'
                }`}
              >
                <Flame className="w-3 h-3" /> ИК-ПОИСК ТЁМНЫХ ТЕЛ
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['ALL', `Все (${visibleStars.length})`],
                ['ROGUES', `Тёмные (${discoveredRogueCount})`],
                ['LANDMARKS', `Достоприм. (${landmarkCount})`],
                ['NEAR', 'До 20 св.л'],
                ['SCANNED', 'Изученные'],
                ['HABITABLE', 'Кандидаты HZ'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => {
                  setFilterMode(id);
                  if (id === 'LANDMARKS') {
                    setZoom((z) => Math.min(z, 0.34));
                    setPan({ x: 0, y: 0 });
                  } else if (id === 'NEAR') {
                    setZoom((z) => Math.max(z, 5.5));
                    setPan({ x: -currentStar.x, y: -currentStar.y });
                  }
                }}
                className={`px-2.5 py-1 text-xs border transition-colors cursor-pointer whitespace-nowrap ${
                  filterMode === id
                    ? id === 'LANDMARKS'
                      ? 'bg-[#221340] border-[#c084fc] text-[#f3e8ff]'
                      : id === 'ROGUES'
                        ? 'bg-[#311020] border-[#fb7185] text-[#ffe4e6]'
                        : 'bg-[#0e263d] border-[#38bdf8] text-[#bae6fd]'
                    : 'bg-[#04060a] border-[#1c273a] text-[#7c8ea6] hover:text-[#cbd5e1]'
                }`}
              >
                {label}
              </button>
            ))}

            <button
              onClick={() => {
                setPan({ x: -currentStar.x, y: -currentStar.y });
                if (zoom < 1.5) setZoom(4.5);
              }}
              className="p-1.5 bg-[#04060a] border border-[#1c273a] text-[#94a3b8] hover:text-white cursor-pointer"
              title="Центрировать на корабле"
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setZoom((z) => Math.min(26, z * 1.3))}
              className="p-1.5 bg-[#04060a] border border-[#1c273a] text-[#94a3b8] hover:text-white cursor-pointer"
              title="Приблизить"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setZoom((z) => Math.max(0.18, z / 1.35))}
              className="p-1.5 bg-[#04060a] border border-[#1c273a] text-[#94a3b8] hover:text-white cursor-pointer"
              title="Отдалить"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Deep IR / Gravitational Microlensing Sector Scanner Bar */}
        {mapMode === 'DEEP_IR' && (
          <div className="bg-[#160a14] border border-[#fb7185]/55 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[#fda4af] font-semibold inline-flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5 text-[#fb7185]" />
                ГЛУБОКИЙ ИК-ОБЗОР / МИКРОЛИНЗИРОВАНИЕ
              </span>
              <span className="text-[#cbd5e1]">
                Азимут {Math.round(((irAimAngleRad * 180) / Math.PI + 360) % 360)}° · Конус 26° · Дальность{' '}
                <strong className="text-[#fda4af]">{irRangeLy} св.л</strong>
              </span>
              <span className="text-[11px] text-[#94a3b8]">
                (кликните в пустой космос на карте, чтобы навести сектор)
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {!isCurrent && (
                <button
                  onClick={() =>
                    setIrAimAngleRad(Math.atan2(selectedStar.y - currentStar.y, selectedStar.x - currentStar.x))
                  }
                  className="px-2.5 py-1 text-[11px] bg-[#0b1018] border border-[#fb7185]/50 text-[#fecdd3] hover:border-[#fb7185] cursor-pointer"
                >
                  По курсу к {selectedStar.name}
                </button>
              )}
              <button
                onClick={() => onStartDeepIrScan(irAimAngleRad, irRangeLy, IR_HALF_WIDTH_RAD)}
                disabled={
                  Boolean(scanTask) ||
                  Boolean(state.interstellarFlight) ||
                  state.resources.lh2Lox < 3
                }
                className="px-3 py-1 text-[11px] font-semibold bg-[#4c1328] border border-[#fb7185] text-white hover:bg-[#661a36] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                {scanTask
                  ? 'Интерферометр занят...'
                  : state.resources.lh2Lox < 3
                    ? 'Нужно 3т LH2/LOX'
                    : `Сканировать сектор (-3т LH2 · ${formatDurationDays(durs.deepIrScanDays)})`}
              </button>
            </div>
          </div>
        )}

        <div className="relative bg-[#04060a] border border-[#1c273a] h-[460px] lg:h-[520px] overflow-hidden">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onWheel={handleWheel}
            className="w-full h-full block cursor-crosshair touch-none"
          />
          <div className="absolute bottom-2.5 left-3 right-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7c8ea6] pointer-events-none">
            <span>
              {mapMode === 'DEEP_IR'
                ? 'ЛКМ в пустоту — навести ИК-конус 26° · ЛКМ по звезде — выбрать · колесо — масштаб'
                : 'ЛКМ — выбрать звезду · перетаскивание — панорама · колесо — масштаб'}
            </span>
            <span>◯ голубой — корабль · ◇ розовый — блуждающее тело · ◇ фиолетовый — достоприм.</span>
          </div>
        </div>

        {/* Quick star directory strip */}
        <div className="bg-[#0b1018] border border-[#1c273a] p-3">
          <div className="text-[11px] text-[#7c8ea6] mb-2">
            {filterMode === 'LANDMARKS'
              ? `КОСМИЧЕСКИЕ ДОСТОПРИМЕЧАТЕЛЬНОСТИ (${filteredStars.length})`
              : `БЛИЖАЙШИЕ И ОТФИЛЬТРОВАННЫЕ ЗВЁЗДЫ (${filteredStars.length})`}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 max-h-36 overflow-y-auto pr-1">
            {filteredStars.slice(0, 24).map((s) => {
              const d = starDistanceLy(s, currentStar);
              const sc = state.longRangeScans[s.id];
              const isSel = s.id === selectedStar.id;
              const isDoc = Boolean(s.landmark && state.documentedLandmarks[s.id]);
              return (
                <button
                  key={s.id}
                  onClick={() => {
                    setSelectedStarId(s.id);
                    setPan({ x: -s.x, y: -s.y });
                    if (s.distFromSol > 120 && zoom > 2.2) {
                      setZoom(0.65);
                    }
                  }}
                  className={`text-left px-2.5 py-1.5 border text-xs transition-colors cursor-pointer ${
                    isSel
                      ? s.landmark
                        ? 'bg-[#221340] border-[#c084fc] text-white'
                        : 'bg-[#0e263d] border-[#38bdf8] text-white'
                      : s.landmark
                        ? 'bg-[#0b0716] border-[#2e1d54] text-[#e9d5ff] hover:border-[#a855f7]'
                        : 'bg-[#04060a] border-[#182233] text-[#94a3b8] hover:border-[#2b3b56]'
                  }`}
                >
                  <div className="truncate font-medium">{s.name}</div>
                  <div className="text-[10px] text-[#64748b] flex justify-between mt-0.5">
                    <span>{s.spectral}-класс · {d >= 100 ? Math.round(d) : d.toFixed(1)} св.л</span>
                    {isDoc ? (
                      <span className="text-[#34d399]">OK</span>
                    ) : s.landmark ? (
                      <span className="text-[#c084fc]">ЦЕЛЬ</span>
                    ) : sc?.hzSignature === 'STRONG' ? (
                      <span className="text-[#34d399]">HZ+</span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right 4 columns: Target Telemetry, Long-Range Scanner & 5-Phase Hybrid Planner */}
      <div className="lg:col-span-4 flex flex-col gap-3">
        {/* Selected Star Card & Long-Range Scanner */}
        <div className="bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] text-[#7c8ea6]">{selectedStar.catalog}</div>
              <h2 className="text-base font-semibold text-[#f1f5f9] mt-0.5">{selectedStar.name}</h2>
            </div>
            <div className="text-right text-xs">
              <div className="text-[#38bdf8] font-semibold">
                {isCurrent ? 'ТЕКУЩАЯ' : `${distanceLy.toFixed(2)} св.л`}
              </div>
              <div className="text-[11px] text-[#64748b]">от Sol: {selectedStar.distFromSol.toFixed(1)} св.л</div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs border-y border-[#1c273a] py-2.5">
            <div>
              <div className="text-[10px] text-[#64748b]">ТЕМПЕРАТУРА</div>
              <div className="text-[#e2ecfa] font-medium">{selectedStar.tempK} K</div>
            </div>
            <div>
              <div className="text-[10px] text-[#64748b]">СВЕТИМОСТЬ</div>
              <div className="text-[#e2ecfa] font-medium">
                {selectedStar.isRogue ? 'ИК-излучение' : `${selectedStar.luminositySolar} L☉`}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#64748b]">СТАТУС</div>
              <div className={isVisited ? 'text-[#34d399] font-medium' : 'text-[#8ba0bc]'}>
                {isVisited ? 'Посещена' : scanInfo ? `Скан ${scanInfo.confidencePct}%` : 'Не изучена'}
              </div>
            </div>
          </div>

          {/* Binary / Exotic / Dark-Space Rogue Classification Card */}
          {(selectedStar.isRogue ||
            (selectedStar.binaryType && selectedStar.binaryType !== 'SINGLE') ||
            selectedStar.starSubtypeLabel) && (
            <div
              className={`p-2.5 border text-xs flex flex-col gap-1 ${
                selectedStar.isRogue
                  ? 'bg-[#1c0a16] border-[#fb7185]/65 text-[#fecdd3]'
                  : 'bg-[#091322] border-[#263a57] text-[#bae6fd]'
              }`}
            >
              <div className="font-semibold flex items-center justify-between gap-2">
                <span>
                  {selectedStar.isRogue
                    ? selectedStar.rogueKind === 'BROWN_DWARF'
                      ? 'БЛУЖДАЮЩИЙ КОРИЧНЕВЫЙ КАРЛИК'
                      : selectedStar.rogueKind === 'ROGUE_SUPER_EARTH'
                        ? 'БЛУЖДАЮЩАЯ СУПЕРЗЕМЛЯ (ТЁМНЫЙ КОСМОС)'
                        : 'БЛУЖДАЮЩИЙ ГАЗОВЫЙ ГИГАНТ (ТЁМНЫЙ КОСМОС)'
                    : selectedStar.starSubtypeLabel || 'КРАТНАЯ / ЭКЗОТИЧЕСКАЯ СИСТЕМА'}
                </span>
                <span className="text-[10.5px] opacity-80">{selectedStar.spectral}-класс</span>
              </div>
              {selectedStar.binaryType === 'CLOSE_P' && (
                <div className="text-[11px] text-[#94a3b8]">
                  Тесная двойная (P-тип): компаньон {selectedStar.companionSpectral}-класса ({selectedStar.companionTempK} K) на {selectedStar.companionSeparationAu} а.е.
                </div>
              )}
              {selectedStar.binaryType === 'WIDE_S' && (
                <div className="text-[11px] text-[#94a3b8]">
                  Широкая двойная (S-тип): звезда B ({selectedStar.companionSpectral}-класс) на {selectedStar.companionSeparationAu} а.е. с собственной подсистемой.
                </div>
              )}
              {selectedStar.isRogue && (
                <div className="text-[11px] text-[#fda4af]/90 font-sans-tech">
                  Межзвёздная «заправка» без звезды: возможны спутники с подлёдными океанами (хемосинтез), ледяные кольца и изотопы. В визоре доступен ИК-режим.
                </div>
              )}
            </div>
          )}

          {/* Dedicated Cosmic Landmark Card in Selected Star Inspector */}
          {selectedStar.landmark && (
            <div className="bg-[#120b24] border border-[#a855f7]/70 p-3 text-xs flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#c084fc] font-semibold inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  {selectedStar.landmark.subtitle}
                </span>
                {state.documentedLandmarks[selectedStar.id] && (
                  <span className="text-[#34d399] inline-flex items-center gap-1 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Изучено
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#d8b4fe] font-sans-tech leading-snug">
                {selectedStar.landmark.description}
              </p>
              <div className="text-[10.5px] text-[#94a3b8] pt-1 border-t border-[#291a4a] flex justify-between">
                <span>Награда за съёмку:</span>
                <span className="text-[#34d399] font-semibold">
                  +{selectedStar.landmark.scienceReward} Data · +{selectedStar.landmark.isoReward} Iso
                </span>
              </div>
            </div>
          )}

          {/* Long-Range Scan Forecast */}
          {scanInfo ? (
            <div className="bg-[#06090f] border border-[#182233] p-3 text-xs flex flex-col gap-1.5">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#8ba0bc]">ПРОГНОЗ ИНТЕРФЕРОМЕТРА (T{scanInfo.scannedAtTier})</span>
                <span className="text-[#38bdf8] font-semibold">Точность {scanInfo.confidencePct}%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#7c8ea6]">Гиганты (ION):</span>
                <span className="text-[#cbd5e1]">{scanInfo.estimatedGasGiants}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#7c8ea6]">Ледяные тела (LOX):</span>
                <span className="text-[#cbd5e1]">{scanInfo.estimatedIceBodies}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#7c8ea6]">Сигнатуры в HZ:</span>
                <span
                  className={
                    scanInfo.hzSignature === 'STRONG'
                      ? 'text-[#34d399] font-semibold'
                      : scanInfo.hzSignature === 'PROMISING'
                        ? 'text-[#f59e0b] font-semibold'
                        : 'text-[#8ba0bc]'
                  }
                >
                  {scanInfo.hzSignature === 'STRONG'
                    ? `Сильные (ESI ${scanInfo.estimatedEsiMin}–${scanInfo.estimatedEsiMax})`
                    : scanInfo.hzSignature === 'PROMISING'
                      ? `Перспективные (ESI ${scanInfo.estimatedEsiMin}–${scanInfo.estimatedEsiMax})`
                      : scanInfo.hzSignature === 'WEAK'
                        ? `Слабые (ESI ${scanInfo.estimatedEsiMin}–${scanInfo.estimatedEsiMax})`
                        : 'Не выявлены'}
                </span>
              </div>
              <p className="text-[11px] text-[#8ba0bc] font-sans-tech pt-1 border-t border-[#141d2c]">
                {scanInfo.scanNotes}
              </p>
            </div>
          ) : (
            <div className="text-xs text-[#7c8ea6] font-sans-tech bg-[#06090f] border border-[#182233] p-3">
              Данные о планетах отсутствуют. Выполните дальнее интерферометрическое сканирование перед планированием прыжка.
            </div>
          )}

          {scanTask && (
            <div className="bg-[#091a2c] border border-[#38bdf8] px-3 py-2 flex flex-col gap-1 text-xs">
              <div className="flex justify-between text-[#bae6fd]">
                <span className="font-semibold">{scanTask.title}</span>
                <span>
                  ост. {formatDurationDays(Math.max(0, scanTask.durationDays - scanTask.progressDays))}
                </span>
              </div>
              <div className="h-1.5 bg-[#04060a] border border-[#1c273a]">
                <div
                  className="h-full bg-[#38bdf8]"
                  style={{
                    width: `${Math.min(100, (scanTask.progressDays / Math.max(0.001, scanTask.durationDays)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}

          {!isCurrent && (
            <button
              onClick={() => onScanStar(selectedStar.id)}
              disabled={
                !inScanRange ||
                Boolean(scanTask) ||
                Boolean(state.interstellarFlight) ||
                (scanInfo && scanInfo.scannedAtTier >= state.modules.interferometer)
              }
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed bg-[#111826] border-[#2b3b56] text-[#cbd5e1] hover:border-[#38bdf8] hover:text-white"
            >
              <Radar className="w-3.5 h-3.5 text-[#38bdf8]" />
              {!inScanRange
                ? `Вне радиуса сканера (> ${scanRangeLy} св.л)`
                : scanTask
                  ? 'Интерферометр занят...'
                  : scanInfo && scanInfo.scannedAtTier >= state.modules.interferometer
                    ? 'Просканировано на текущем уровне'
                    : scanInfo
                      ? `Уточнить скан T${state.modules.interferometer} (${formatDurationDays(durs.longRangeScanDays(distanceLy))})`
                      : `Дальнее сканирование (${formatDurationDays(durs.longRangeScanDays(distanceLy))})`}
            </button>
          )}
        </div>

        {/* 5-Phase Hybrid Flight Planner */}
        <div className="bg-[#0b1018] border border-[#1c273a] p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#e2ecfa]">ПЛАНИРОВЩИК 5-ФАЗНОГО ПЕРЕЛЁТА</span>
            <span className="text-[11px] text-[#64748b]">
              ЖРД T{state.modules.liquidDrive} · ИОН T{state.modules.ionDrive}
            </span>
          </div>

          {isCurrent ? (
            <div className="text-xs text-[#7c8ea6] py-6 text-center font-sans-tech">
              Вы находитесь в системе {currentStar.name}. Выберите другую звезду на карте слева, чтобы рассчитать релятивистский профиль.
            </div>
          ) : flightPlan ? (
            <>
              {/* Cargo Mass Impact Banner */}
              <div className="bg-[#06090f] border border-[#182233] px-2.5 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-[#7c8ea6]">
                  Масса: <strong className="text-[#cbd5e1]">{mass.baseHullMassT}т</strong> + груз{' '}
                  <strong className={mass.cargoMassT > 220 ? 'text-[#f59e0b]' : 'text-[#e2ecfa]'}>
                    {mass.cargoMassT}т
                  </strong>
                </span>
                <span className={mass.accelFactor < 0.7 ? 'text-[#f59e0b] font-semibold' : 'text-[#34d399]'}>
                  Тяга ×{mass.accelFactor.toFixed(2)}
                </span>
              </div>

              {/* Slider 1: Liquid Rocket Boost β_liq */}
              <div className="flex flex-col gap-1">
                <div className="flex justify-between text-xs">
                  <span className="text-[#f59e0b]">Импульс ЖРД (β_liq)</span>
                  <span className="text-[#fde68a] font-semibold">
                    {betaLiq.toFixed(3)} c (a = {driveSpecs.aLiqG.toFixed(2)}g)
                  </span>
                </div>
                <input
                  type="range"
                  className="w-full slider-amber"
                  min={0}
                  max={driveSpecs.maxBetaLiq}
                  step={0.005}
                  value={betaLiq}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setBetaLiq(v);
                    if (betaMax < v) setBetaMax(v);
                  }}
                />
                <div className="flex justify-between text-[10px] text-[#64748b]">
                  <span>0 (экономия LH2/LOX)</span>
                  <span>макс. {driveSpecs.maxBetaLiq.toFixed(2)} c</span>
                </div>
              </div>

              {/* Slider 2: Ion Cruise β_max */}
              <div className="flex flex-col gap-1">
                <div className="flex justify-between text-xs">
                  <span className="text-[#38bdf8]">Крейсерская ионников (β_max)</span>
                  <span className="text-[#bae6fd] font-semibold">
                    {betaMax.toFixed(4)} c (a = {driveSpecs.aIonG.toFixed(2)}g)
                  </span>
                </div>
                <input
                  type="range"
                  className="w-full"
                  min={Math.max(0.05, betaLiq)}
                  max={driveSpecs.maxBetaIon}
                  step={driveSpecs.maxBetaIon > 0.95 ? 0.001 : 0.005}
                  value={Math.max(betaLiq, betaMax)}
                  onChange={(e) => setBetaMax(Number(e.target.value))}
                />
                <div className="flex justify-between text-[10px] text-[#64748b]">
                  <span>пик факт.: {flightPlan.betaPeak.toFixed(4)} c (γ = {flightPlan.gammaPeak.toFixed(2)})</span>
                  <span>потолок T{state.modules.ionDrive}: {driveSpecs.maxBetaIon}</span>
                </div>
              </div>

              {/* Calculated Mission Telemetry */}
              <div className="bg-[#06090f] border border-[#182233] p-3 grid grid-cols-2 gap-y-2 gap-x-3 text-xs">
                <div>
                  <div className="text-[10px] text-[#64748b]">РАСХОД LH2 / LOX</div>
                  <div className={enoughLiq ? 'text-[#f59e0b] font-semibold' : 'text-[#f87171] font-semibold'}>
                    {totalLiqNeeded.toFixed(1)} т{' '}
                    <span className="text-[10px] text-[#64748b] font-normal">
                      / {state.resources.lh2Lox.toFixed(0)} т
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748b]">РАСХОД ION</div>
                  <div className={enoughIon ? 'text-[#38bdf8] font-semibold' : 'text-[#f87171] font-semibold'}>
                    {totalIonNeeded.toFixed(1)} т{' '}
                    <span className="text-[10px] text-[#64748b] font-normal">
                      / {state.resources.ionFuel.toFixed(0)} т
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748b]">ВРЕМЯ КОРАБЛЯ (τ)</div>
                  <div className="text-[#e2ecfa] font-semibold">{flightPlan.tauEnd.toFixed(2)} лет</div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748b]">ПРИБЫТИЕ (ЗЕМЛЯ)</div>
                  <div className="text-[#e2ecfa] font-semibold">
                    Год {(state.earthYear + flightPlan.tEnd).toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748b]">ИЗНОС ЩИТА ISM</div>
                  <div className={flightPlan.ismShieldLoadPct > state.shieldPct * 0.7 ? 'text-[#f87171] font-semibold' : 'text-[#cbd5e1]'}>
                    -{flightPlan.ismShieldLoadPct.toFixed(0)}% (сейчас {Math.round(state.shieldPct)}%)
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#64748b]">УСТАЛОСТЬ СТАЗИСА</div>
                  <div className={flightPlan.stasisStressPct > 35 ? 'text-[#f59e0b] font-semibold' : 'text-[#cbd5e1]'}>
                    +{flightPlan.stasisStressPct.toFixed(0)}% · синт. -{flightPlan.synthWearCount}
                  </div>
                </div>
              </div>

              {/* Phase breakdown compact line */}
              <div className="text-[10.5px] text-[#7c8ea6] flex flex-wrap gap-x-2 gap-y-0.5">
                <span>{PHASE_LABELS.LIQUID_BURN}: {flightPlan.tau1.toFixed(2)}л</span>
                <span>·</span>
                <span>ИОН: {flightPlan.tau2.toFixed(2)}л</span>
                <span>·</span>
                <span>КРЕЙС: {flightPlan.tau3.toFixed(2)}л</span>
              </div>

              {/* Stasis warning if any humans are awake */}
              {awakeHumans > 0 && (
                <div className="bg-[#231507] border border-[#f59e0b]/60 p-2.5 text-xs flex flex-col gap-2">
                  <div className="flex items-start gap-2 text-[#fde68a]">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#f59e0b]" />
                    <span className="font-sans-tech">
                      Внимание: {awakeHumans} чел. бодрствуют! В полёте они постареют на {flightPlan.tauEnd.toFixed(1)} лет и израсходуют дополнительно {flightPlan.awakeLoxT.toFixed(1)} т LOX.
                    </span>
                  </div>
                  <button
                    onClick={onPutAllInStasis}
                    disabled={Boolean(crewTask)}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-xs font-medium bg-[#0e263d] border border-[#38bdf8] text-[#bae6fd] hover:bg-[#153554] disabled:opacity-45 cursor-pointer"
                  >
                    <Snowflake className="w-3.5 h-3.5" />
                    {crewTask
                      ? `Выполняется: ${crewTask.title}`
                      : `Погрузить всех 20 людей в стазис (${formatDurationDays(durs.stasisAllDays)})`}
                  </button>
                </div>
              )}

              {/* Launch Button */}
              <button
                onClick={() => onLaunchFlight(selectedStar.id, betaLiq, Math.max(betaLiq, betaMax))}
                disabled={!canLaunch}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed bg-[#0e2b45] border-[#38bdf8] text-white hover:bg-[#153c61]"
              >
                <Rocket className="w-4 h-4 text-[#38bdf8]" />
                {state.interstellarFlight
                  ? 'Перелёт уже выполняется'
                  : state.intraTransfer || inOrbitalTransit || orbitBusy
                    ? 'Завершите орбитальный манёвр'
                    : state.orbitRegime === 'SURFACE'
                      ? 'Взлетите с поверхности в [4] ОПЕРАЦИИ'
                      : !enoughLiq
                        ? 'Недостаточно LH2 / LOX (снизьте β_liq или груз)'
                        : !enoughIon
                          ? 'Недостаточно ION (снизьте β_max или груз)'
                          : `Начать перелёт к ${selectedStar.name}`}
              </button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
