import {useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type CSSProperties, type PointerEvent as ReactPointerEvent} from 'react';
import type {Api, Work} from './Works';
import {
  exportBoardPdfBlob,
  exportBoardPngBlob,
  slugifyBoardName,
  type ExportBoardData,
} from './studioExport';
import './studio.css';

const draftKey = 'cuentapropia.studio.v1';
const legacyDraftKey = 'emonplan.studio.v1';

const cabinetConfigs = {
  12: {label: '12 módulos (1 riel)', columns: 12, rows: 1},
  18: {label: '18 módulos (1 riel)', columns: 18, rows: 1},
  24: {label: '24 módulos (2 rieles × 12)', columns: 12, rows: 2},
} as const;
type CabinetSize = keyof typeof cabinetConfigs;

const DEFAULT_MODULE_MM = 18;
const DEFAULT_RESERVE_PERCENT = 20;
const MIN_MODULE_MM = 5;
const MAX_MODULE_MM = 100;
const MAX_WAYPOINTS = 20;

const breakerSpecs = ['10A', '16A', '20A', '25A', '32A', '40A', '63A'] as const;
const differentialSpecs = ['25A 30mA', '40A 30mA', '63A 30mA'] as const;

const catalog = {
  breaker: {name: 'Térmica', width: 2, color: '#97601d', terminals: ['L1', 'L2'], specs: breakerSpecs},
  differential: {name: 'Diferencial', width: 2, color: '#136c71', terminals: ['L', 'N'], specs: differentialSpecs},
  neutral: {name: 'Bornera N', width: 1, color: '#236fa6', terminals: ['N'], specs: [] as readonly string[]},
  earth: {name: 'Bornera PE', width: 1, color: '#46703a', terminals: ['PE'], specs: [] as readonly string[]},
  breaker1p: {name: 'Térmica 1P', width: 1, color: '#a86f23', terminals: ['L1'], specs: breakerSpecs},
  breaker4p: {name: 'Térmica 4P', width: 4, color: '#7d4a13', terminals: ['L1', 'L2', 'L3', 'N'], specs: breakerSpecs},
  differential4p: {name: 'Diferencial 4P', width: 4, color: '#0e5860', terminals: ['L1', 'L2', 'L3', 'N'], specs: differentialSpecs},
  dps: {name: 'Descargador DPS', width: 2, color: '#8f3f72', terminals: ['L', 'PE'], specs: [] as readonly string[]},
  busbar: {name: 'Peine de distribución', width: 1, color: '#5b5f97', terminals: ['L'], specs: [] as readonly string[]},
} as const;

const wireColors = {
  ninguno: {label: 'Sin asignar', stroke: '#b5c5d0'},
  marron: {label: 'Marrón · Fase', stroke: '#cd865c'},
  negro: {label: 'Negro · Fase', stroke: '#161b21'},
  rojo: {label: 'Rojo · Fase', stroke: '#ff7977'},
  azul: {label: 'Azul · Neutro', stroke: '#66c4ff'},
  'verde-amarillo': {label: 'Verde/amarillo · PE', stroke: '#67ba69'},
} as const;

type Kind = keyof typeof catalog;
type Supply = 'monofasico' | 'trifasico';
type MountedPart = {id: number; kind: Kind; position: number; spec?: string};
type Side = 'top' | 'bottom';
type Endpoint = {componentId: number; terminal: string; side?: Side};
type Point = {x: number; y: number};
type Segment = {from: Endpoint; to: Endpoint; color: keyof typeof wireColors; section: number | null; waypoints?: Point[]};
type Board = {components: MountedPart[]; segments: Segment[]};
type Draft = Board & {name: string; supply: Supply; cabinet?: CabinetSize; moduleMm?: number; reservePercent?: number};
type Selection = {kind: Kind} | {part: MountedPart};
type Mode = 'montar' | 'conectar' | 'materiales';

type CatalogMaterialRow = {id: number; name: string; category?: string; unit: string; price_cents: number; supplier?: string};
type ProjectMaterialRow = {id: number; project_id: number; material_id: number; quantity: number};

const emptyDraft: Draft = {name: 'Tablero sin título', supply: 'monofasico', components: [], segments: []};
const RAIL_WIRING_HEIGHT = 280;
const RAIL_POSITION_HEIGHT = 44;
const RAIL_STRIDE = RAIL_WIRING_HEIGHT + RAIL_POSITION_HEIGHT;

function effectiveCabinet(cabinet?: CabinetSize): CabinetSize {
  return cabinet === 18 || cabinet === 24 ? cabinet : 12;
}

function effectiveModuleMm(value?: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= MIN_MODULE_MM && value <= MAX_MODULE_MM
    ? value
    : DEFAULT_MODULE_MM;
}

function effectiveReservePercent(value?: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : DEFAULT_RESERVE_PERCENT;
}

function railOf(position: number, cabinet: CabinetSize) {
  return Math.floor((position - 1) / cabinetConfigs[cabinet].columns);
}

function colOf(position: number, cabinet: CabinetSize) {
  return ((position - 1) % cabinetConfigs[cabinet].columns) + 1;
}

function endPosition(kind: Kind, start: number) {
  return start + catalog[kind].width - 1;
}

function partDisplayName(part: Pick<MountedPart, 'kind' | 'spec'>) {
  return part.spec ? `${catalog[part.kind].name} ${part.spec}` : catalog[part.kind].name;
}

function partCompactName(part: Pick<MountedPart, 'kind' | 'spec'>) {
  if (catalog[part.kind].width === 1) {
    if (part.kind === 'breaker1p') return part.spec ? `T1P ${part.spec}` : 'T1P';
    if (part.kind === 'busbar') return 'Peine';
    if (part.kind === 'neutral') return 'N';
    if (part.kind === 'earth') return 'PE';
  }
  return partDisplayName(part);
}

function sameEndpoint(a: Endpoint, b: Endpoint) {
  return a.componentId === b.componentId && a.terminal === b.terminal &&
    (a.side ?? 'top') === (b.side ?? 'top');
}

function terminalLabel(part: MountedPart, endpoint: Endpoint) {
  return `${partDisplayName(part)}, posición ${part.position}, ${endpoint.terminal} ${endpoint.side === 'bottom' ? 'inferior' : 'superior'}`;
}

function terminalPosition(part: MountedPart, terminal: string) {
  return part.position + catalog[part.kind].terminals.findIndex(name => name === terminal);
}

function endpointCoords(endpoint: Endpoint, parts: Map<number, MountedPart>, cabinet: CabinetSize): Point {
  const part = parts.get(endpoint.componentId)!;
  const pos = terminalPosition(part, endpoint.terminal);
  const x = 100 * colOf(pos, cabinet) - 50;
  const railOffset = railOf(pos, cabinet) * RAIL_STRIDE;
  const y = railOffset + (endpoint.side === 'bottom' ? 248 : 32);
  return {x, y};
}

function autoWaypoints(segment: Segment, parts: Map<number, MountedPart>, cabinet: CabinetSize, index = 0): Point[] {
  const start = endpointCoords(segment.from, parts, cabinet);
  const end = endpointCoords(segment.to, parts, cabinet);
  const fromPos = terminalPosition(parts.get(segment.from.componentId)!, segment.from.terminal);
  const toPos = terminalPosition(parts.get(segment.to.componentId)!, segment.to.terminal);
  const railOffset1 = railOf(fromPos, cabinet) * RAIL_STRIDE;
  const railOffset2 = railOf(toPos, cabinet) * RAIL_STRIDE;
  const laneDelta = (index % 3) * 5;
  const lane1 = railOffset1 + (segment.from.side === 'bottom' ? 275 - laneDelta : 5 + laneDelta);
  const lane2 = railOffset2 + (segment.to.side === 'bottom' ? 275 - laneDelta : 5 + laneDelta);
  if (start.y === end.y) {
    return [{x: start.x, y: lane1}, {x: end.x, y: lane1}];
  }
  const trunkOffsets = [0, 4, -4, 8];
  const trunkX = -12 + trunkOffsets[index % trunkOffsets.length];
  return [
    {x: start.x, y: lane1},
    {x: trunkX, y: lane1},
    {x: trunkX, y: lane2},
    {x: end.x, y: lane2},
  ];
}

function wireWaypoints(segment: Segment, parts: Map<number, MountedPart>, cabinet: CabinetSize, index = 0): Point[] {
  return segment.waypoints && segment.waypoints.length >= 2
    ? segment.waypoints
    : autoWaypoints(segment, parts, cabinet, index);
}

function wirePoints(
  segment: Segment,
  parts: Map<number, MountedPart>,
  cabinet: CabinetSize,
  index = 0,
  overrideWaypoints?: Point[],
): Point[] {
  const start = endpointCoords(segment.from, parts, cabinet);
  const end = endpointCoords(segment.to, parts, cabinet);
  const inner = overrideWaypoints ?? wireWaypoints(segment, parts, cabinet, index);
  return [start, ...inner, end];
}

function pointsToPath(points: Point[]): string {
  if (points.length === 0) return '';
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    if (curr.x === prev.x) d += `V${curr.y}`;
    else if (curr.y === prev.y) d += `H${curr.x}`;
    else d += `L${curr.x} ${curr.y}`;
  }
  return d;
}

function isOrthogonalRoute(start: Point, waypoints: Point[], end: Point): boolean {
  if (waypoints.length < 2 || waypoints.length > MAX_WAYPOINTS || waypoints.length % 2 !== 0) return false;
  const full = [start, ...waypoints, end];
  for (let i = 1; i < full.length; i++) {
    const dx = Math.abs(full[i].x - full[i - 1].x);
    const dy = Math.abs(full[i].y - full[i - 1].y);
    if (dx > 0.01 && dy > 0.01) return false;
  }
  return true;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function snapCoord(value: number, step = 4) {
  return Math.round(value / step) * step;
}

function moveOrthogonalSegment(
  waypoints: Point[],
  segIndex: number,
  targetCoord: number,
  svgWidth: number,
  svgHeight: number,
): Point[] {
  if (segIndex < 0 || segIndex >= waypoints.length - 1) return waypoints;
  const isHorizontal = segIndex % 2 === 0;
  const next = waypoints.map(pt => ({...pt}));
  if (isHorizontal) {
    const y = clamp(Math.round(targetCoord), 4, svgHeight - 4);
    next[segIndex].y = y;
    next[segIndex + 1].y = y;
  } else {
    const x = clamp(Math.round(targetCoord), -32, svgWidth + 32);
    next[segIndex].x = x;
    next[segIndex + 1].x = x;
  }
  return next;
}

function addOrthogonalBend(waypoints: Point[], activeSegIndex: number, svgWidth: number, svgHeight: number): Point[] {
  if (waypoints.length + 2 > MAX_WAYPOINTS) return waypoints;
  let targetIdx = activeSegIndex >= 0 && activeSegIndex < waypoints.length - 1 && activeSegIndex % 2 === 0
    ? activeSegIndex
    : 0;
  const currentSpan = targetIdx < waypoints.length - 1 ? Math.abs(waypoints[targetIdx + 1].x - waypoints[targetIdx].x) : 0;
  if (activeSegIndex % 2 !== 0 || activeSegIndex >= waypoints.length - 1 || currentSpan < 160) {
    let bestSpan = currentSpan;
    for (let i = 0; i < waypoints.length - 1; i += 2) {
      const span = Math.abs(waypoints[i + 1].x - waypoints[i].x);
      if (span > bestSpan) {
        bestSpan = span;
        targetIdx = i;
      }
    }
  }
  const a = waypoints[targetIdx];
  const b = waypoints[targetIdx + 1];
  let midX = snapCoord((a.x + b.x) / 2, 4);
  if (Math.abs(a.x - b.x) < 24) {
    midX = clamp(a.x + 48 <= svgWidth + 24 ? a.x + 48 : a.x - 48, -28, svgWidth + 28);
  }
  const nextY = a.y + 36 <= svgHeight - 8 ? a.y + 36 : Math.max(4, a.y - 36);
  return [
    ...waypoints.slice(0, targetIdx + 1),
    {x: midX, y: a.y},
    {x: midX, y: nextY},
    {x: b.x, y: nextY},
    ...waypoints.slice(targetIdx + 2),
  ];
}

function removeLastOrthogonalBend(waypoints: Point[], minWaypoints: number): Point[] {
  if (waypoints.length - 2 < minWaypoints || waypoints.length < 4) return waypoints;
  // Para tramos inter-riel o superior→inferior (minWaypoints = 4), preservar el canal vertical
  // más largo (troncal) y colapsar el escalón Z más corto para no atravesar piezas.
  if (minWaypoints >= 4 && waypoints.length >= 6) {
    const len = waypoints.length;
    const lowerV = Math.abs(waypoints[len - 2].y - waypoints[len - 3].y);
    const upperV = Math.abs(waypoints[len - 4].y - waypoints[len - 5].y);
    if (upperV < lowerV) {
      const idx = len - 6;
      const prefix = waypoints.slice(0, idx + 1);
      const keepY = waypoints[idx].y;
      const trunkX = waypoints[idx + 3].x;
      const tail = waypoints.slice(idx + 4);
      return [...prefix, {x: trunkX, y: keepY}, ...tail];
    }
  }
  const keepPrefix = waypoints.slice(0, waypoints.length - 3);
  const anchorPrev = waypoints[waypoints.length - 4];
  const anchorLast = waypoints[waypoints.length - 1];
  return [...keepPrefix, {x: anchorLast.x, y: anchorPrev.y}];
}

function segmentLengthMeters(points: Point[], moduleMm: number, reservePercent: number): number {
  const mmPerUnitX = moduleMm / 100;
  const mmPerUnitY = (moduleMm * 7.5) / RAIL_WIRING_HEIGHT;
  let totalMm = 0;
  for (let i = 1; i < points.length; i++) {
    totalMm += Math.abs(points[i].x - points[i - 1].x) * mmPerUnitX;
    totalMm += Math.abs(points[i].y - points[i - 1].y) * mmPerUnitY;
  }
  return (totalMm * (1 + reservePercent / 100)) / 1000;
}

function roundPurchaseMeters(meters: number): number {
  return Math.max(0.5, Math.ceil(meters * 2 - 1e-9) / 2);
}

function formatMeters(value: number, decimals = 2): string {
  return `${value.toFixed(decimals).replace('.', ',')} m`;
}

const wireShortColors: Record<keyof typeof wireColors, string> = {
  ninguno: '',
  marron: 'Marrón',
  negro: 'Negro',
  rojo: 'Rojo',
  azul: 'Azul',
  'verde-amarillo': 'Verde/amarillo',
};

function cableMaterialName(color: keyof typeof wireColors, section: number): string {
  const secPart = `${String(section).replace('.', ',')} mm²`;
  const colorPart = wireShortColors[color];
  return colorPart ? `Cable unipolar ${secPart} (${colorPart})` : `Cable unipolar ${secPart}`;
}

function normalizeDraft(draft: Draft): Draft {
  const cabinet = effectiveCabinet(draft.cabinet);
  const moduleMm = effectiveModuleMm(draft.moduleMm);
  const reservePercent = effectiveReservePercent(draft.reservePercent);
  const components = draft.components.map(part => {
    const clean: MountedPart = {id: part.id, kind: part.kind, position: part.position};
    if (part.spec) clean.spec = part.spec;
    return clean;
  });
  const segments = draft.segments.map(seg => {
    const clean: Segment = {from: seg.from, to: seg.to, color: seg.color, section: seg.section};
    if (seg.waypoints && seg.waypoints.length >= 2) {
      clean.waypoints = seg.waypoints.map(pt => ({x: Math.round(pt.x), y: Math.round(pt.y)}));
    }
    return clean;
  });
  const base: Draft = {name: draft.name, supply: draft.supply, components, segments};
  if (cabinet !== 12) base.cabinet = cabinet;
  if (moduleMm !== DEFAULT_MODULE_MM) base.moduleMm = moduleMm;
  if (reservePercent !== DEFAULT_RESERVE_PERCENT) base.reservePercent = reservePercent;
  return base;
}

function parseDraft(raw: unknown, {strictSegments}: {strictSegments: boolean}): {draft: Draft; droppedSegments: number} {
  if (!raw || typeof raw !== 'object') throw new Error('Borrador inválido');
  const data = raw as Record<string, unknown>;
  if (data.schemaVersion !== undefined && data.schemaVersion !== 1) throw new Error('Versión no soportada');
  if (typeof data.name !== 'string' || (data.supply !== 'monofasico' && data.supply !== 'trifasico') ||
      !Array.isArray(data.components) || !Array.isArray(data.segments)) {
    throw new Error('Borrador inválido');
  }
  if (data.cabinet !== undefined && data.cabinet !== 12 && data.cabinet !== 18 && data.cabinet !== 24) {
    throw new Error('Gabinete inválido');
  }
  if (data.moduleMm !== undefined && (typeof data.moduleMm !== 'number' || !Number.isFinite(data.moduleMm) || data.moduleMm < MIN_MODULE_MM || data.moduleMm > MAX_MODULE_MM)) {
    throw new Error('Escala DIN inválida');
  }
  if (data.reservePercent !== undefined && (typeof data.reservePercent !== 'number' || !Number.isFinite(data.reservePercent) || data.reservePercent < 0 || data.reservePercent > 100)) {
    throw new Error('Margen de reserva inválido');
  }
  const cabinet: CabinetSize = data.cabinet === 18 || data.cabinet === 24 ? data.cabinet : 12;
  const moduleMm = data.moduleMm === undefined ? DEFAULT_MODULE_MM : data.moduleMm;
  const reservePercent = data.reservePercent === undefined ? DEFAULT_RESERVE_PERCENT : data.reservePercent;
  const occupied = new Set<number>();
  const parts = new Map<number, MountedPart>();
  const cleanComponents: MountedPart[] = [];

  for (const item of data.components) {
    if (!item || typeof item !== 'object') throw new Error('Componente inválido');
    const part = item as Record<string, unknown>;
    if (typeof part.kind !== 'string' || !Object.prototype.hasOwnProperty.call(catalog, part.kind)) {
      throw new Error('Componente inválido');
    }
    const kind = part.kind as Kind;
    if (typeof part.id !== 'number' || !Number.isSafeInteger(part.id) || part.id < 1 || parts.has(part.id)) {
      throw new Error('ID de componente inválido');
    }
    if (typeof part.position !== 'number' || !Number.isInteger(part.position) || part.position < 1) {
      throw new Error('Posición inválida');
    }
    const end = endPosition(kind, part.position);
    if (end > cabinet || railOf(part.position, cabinet) !== railOf(end, cabinet)) {
      throw new Error('Componente fuera de rango');
    }
    let spec: string | undefined;
    if (part.spec !== undefined && part.spec !== '') {
      if (typeof part.spec !== 'string' || !(catalog[kind].specs as readonly string[]).includes(part.spec)) {
        throw new Error('Especificación inválida');
      }
      spec = part.spec;
    }
    const mounted: MountedPart = spec ? {id: part.id, kind, position: part.position, spec} : {id: part.id, kind, position: part.position};
    parts.set(mounted.id, mounted);
    cleanComponents.push(mounted);
    for (let position = mounted.position; position <= end; position++) {
      if (occupied.has(position)) throw new Error('Posición duplicada');
      occupied.add(position);
    }
  }

  const validEndpoint = (endpoint: unknown): endpoint is Endpoint => {
    if (!endpoint || typeof endpoint !== 'object') return false;
    const ep = endpoint as Record<string, unknown>;
    if (ep.side !== undefined && ep.side !== 'top' && ep.side !== 'bottom') return false;
    if (typeof ep.componentId !== 'number' || typeof ep.terminal !== 'string') return false;
    const part = parts.get(ep.componentId);
    return !!part && catalog[part.kind].terminals.some(terminal => terminal === ep.terminal);
  };

  const segments: Segment[] = [];
  for (const item of data.segments) {
    const seg = item as Record<string, unknown> | null;
    const ok = !!seg && validEndpoint(seg.from) && validEndpoint(seg.to) && !sameEndpoint(seg.from, seg.to) &&
      typeof seg.color === 'string' && Object.prototype.hasOwnProperty.call(wireColors, seg.color) &&
      (seg.section === null || (typeof seg.section === 'number' && Number.isFinite(seg.section) && seg.section > 0));
    if (!ok) {
      if (strictSegments) throw new Error('Tramo inválido');
      continue;
    }
    let waypoints: Point[] | undefined;
    if (seg.waypoints !== undefined) {
      const validPoints = Array.isArray(seg.waypoints) && seg.waypoints.every(pt =>
        !!pt && typeof pt === 'object' &&
        typeof (pt as Point).x === 'number' && Number.isFinite((pt as Point).x) &&
        typeof (pt as Point).y === 'number' && Number.isFinite((pt as Point).y),
      );
      if (validPoints) {
        const parsedPts = (seg.waypoints as Point[]).map(pt => ({x: Math.round(pt.x), y: Math.round(pt.y)}));
        const start = endpointCoords(seg.from as Endpoint, parts, cabinet);
        const end = endpointCoords(seg.to as Endpoint, parts, cabinet);
        if (isOrthogonalRoute(start, parsedPts, end)) {
          waypoints = parsedPts;
        } else if (strictSegments) {
          throw new Error('Recorrido no ortogonal');
        }
      } else if (strictSegments) {
        throw new Error('Waypoints inválidos');
      }
    }
    const cleanSeg: Segment = {
      from: seg.from as Endpoint,
      to: seg.to as Endpoint,
      color: seg.color as keyof typeof wireColors,
      section: seg.section as number | null,
    };
    if (waypoints) cleanSeg.waypoints = waypoints;
    segments.push(cleanSeg);
  }

  const draft = normalizeDraft({
    name: data.name,
    supply: data.supply,
    cabinet,
    moduleMm,
    reservePercent,
    components: cleanComponents,
    segments,
  });
  return {draft, droppedSegments: data.segments.length - segments.length};
}

function readDraft() {
  try {
    let stored = localStorage.getItem(draftKey);
    let fromLegacy = false;
    if (stored === null) {
      stored = localStorage.getItem(legacyDraftKey);
      fromLegacy = stored !== null;
    }
    if (stored === null) return {draft: emptyDraft, status: ''};
    const {draft, droppedSegments} = parseDraft(JSON.parse(stored), {strictSegments: false});
    if (fromLegacy) {
      try {
        localStorage.setItem(draftKey, JSON.stringify(normalizeDraft(draft)));
        localStorage.removeItem(legacyDraftKey);
      } catch {
        // Ignorar errores de cuota al migrar la clave heredada.
      }
    }
    return {
      draft,
      status: droppedSegments === 0
        ? 'Guardado en este navegador'
        : 'El borrador contiene tramos inválidos que no se pudieron recuperar.',
    };
  } catch {
    return {draft: emptyDraft, status: 'No se pudo recuperar el borrador en este navegador.'};
  }
}

function PartDrawing({kind}: {kind: Kind}) {
  const {color, terminals, width} = catalog[kind];
  const size = width * 42;
  const isDifferential = kind === 'differential' || kind === 'differential4p';
  return <svg viewBox={`0 0 ${size} 100`} aria-hidden="true" focusable="false">
    <rect x="1" y="1" width={size - 2} height="98" rx="5" fill="#d5dfdd" stroke="#50696d" />
    <rect x="4" y="21" width={size - 8} height="58" rx="3" fill="#f8faf7" />
    <path d={`M4 25h${size - 8}`} stroke={color} strokeWidth="4" />
    <rect x="7" y="43" width={size - 14} height="17" rx="3" fill="#314951" />
    <path d={`M11 49h${size - 22}`} stroke="#9caeae" strokeWidth="4" strokeLinecap="round" />
    {isDifferential && <rect x={size - 21} y="46" width="9" height="10" rx="2" fill="#e0b45a" />}
    {kind === 'dps' && <circle cx={size / 2} cy="51" r="4" fill="#67ba69" />}
    <g textAnchor="middle" fontFamily="system-ui" fontWeight="700" fontSize="9" fill="#18313a">
      {terminals.map((terminal, index) => {
        const x = 21 + index * 42;
        return <g key={terminal}>
          <circle cx={x} cy="11" r="5" fill="#b0c0bc" stroke="#51676b" />
          <path d={`M${x - 2.5} 11h5`} stroke="#51676b" />
          <circle cx={x} cy="89" r="5" fill="#b0c0bc" stroke="#51676b" />
          <path d={`M${x - 2.5} 89h5`} stroke="#51676b" />
          <text x={x} y="39">{terminal}</text>
          <text x={x} y="73">{terminal}</text>
        </g>;
      })}
    </g>
  </svg>;
}

function groupComponents(components: MountedPart[]) {
  const groups = new Map<string, {key: string; kind: Kind; label: string; width: number; count: number}>();
  const orderedKinds = Object.keys(catalog) as Kind[];
  for (const kind of orderedKinds) {
    const matching = components.filter(part => part.kind === kind);
    for (const part of matching) {
      const label = partDisplayName(part);
      const key = `${kind}:${part.spec ?? ''}`;
      const existing = groups.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        groups.set(key, {key, kind, label, width: catalog[kind].width, count: 1});
      }
    }
  }
  return Array.from(groups.values());
}

type CableGroup = {
  key: string;
  color: keyof typeof wireColors;
  section: number | null;
  count: number;
  estimatedMeters: number;
  purchaseMeters: number;
};

function groupCables(
  segments: Segment[],
  parts: Map<number, MountedPart>,
  cabinet: CabinetSize,
  moduleMm: number,
  reservePercent: number,
): CableGroup[] {
  const groups = new Map<string, {color: keyof typeof wireColors; section: number | null; count: number; estimatedMeters: number}>();
  segments.forEach((seg, index) => {
    const key = `${seg.color}:${seg.section}`;
    const pts = wirePoints(seg, parts, cabinet, index);
    const meters = segmentLengthMeters(pts, moduleMm, reservePercent);
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      existing.estimatedMeters += meters;
    } else {
      groups.set(key, {color: seg.color, section: seg.section, count: 1, estimatedMeters: meters});
    }
  });
  return Array.from(groups.entries()).map(([key, item]) => ({
    key,
    color: item.color,
    section: item.section,
    count: item.count,
    estimatedMeters: item.estimatedMeters,
    purchaseMeters: roundPurchaseMeters(item.estimatedMeters),
  }));
}

function Materials({
  components,
  segments,
  parts,
  cabinet,
  moduleMm,
  reservePercent,
  onUpdatePhysical,
  api,
  initialWorkId,
  onOpenWork,
}: Board & {
  parts: Map<number, MountedPart>;
  cabinet: CabinetSize;
  moduleMm: number;
  reservePercent: number;
  onUpdatePhysical: (changes: {moduleMm?: number; reservePercent?: number}) => void;
  api?: Api;
  initialWorkId?: number;
  onOpenWork?: (work: Work) => void;
}) {
  const pieces = groupComponents(components);
  const cables = groupCables(segments, parts, cabinet, moduleMm, reservePercent);
  const totalEstimatedMeters = cables.reduce((sum, item) => sum + item.estimatedMeters, 0);
  const totalPurchaseMeters = cables.reduce((sum, item) => sum + item.purchaseMeters, 0);

  const [scaleEdit, setScaleEdit] = useState<{value: string; invalid: boolean} | null>(null);
  const [reserveEdit, setReserveEdit] = useState<{value: string; invalid: boolean} | null>(null);
  const [works, setWorks] = useState<Work[]>([]);
  const [worksLoaded, setWorksLoaded] = useState(false);
  const [selectedWorkId, setSelectedWorkId] = useState(initialWorkId ? String(initialWorkId) : '');
  const [includeCabinet, setIncludeCabinet] = useState(true);
  const [includeCables, setIncludeCables] = useState(true);
  const [syncMode, setSyncMode] = useState<'add' | 'replace'>('add');
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');
  const [syncError, setSyncError] = useState('');
  const [lastSynced, setLastSynced] = useState<{signature: string; work: Work} | null>(null);

  useEffect(() => {
    if (initialWorkId) setSelectedWorkId(String(initialWorkId));
  }, [initialWorkId]);

  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    api('projects', {signal: controller.signal})
      .then(data => {
        if (!controller.signal.aborted) {
          setWorks(Array.isArray(data) ? data : []);
          setWorksLoaded(true);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setWorksLoaded(true);
      });
    return () => controller.abort();
  }, [api]);

  function confirmScale() {
    if (!scaleEdit) return;
    const raw = scaleEdit.value.trim().replace(',', '.');
    const parsed = Number(raw);
    if (!/^\d*\.?\d+$/.test(raw) || !Number.isFinite(parsed) || parsed < MIN_MODULE_MM || parsed > MAX_MODULE_MM) {
      if (!scaleEdit.invalid) setScaleEdit({value: scaleEdit.value, invalid: true});
      return;
    }
    setScaleEdit(null);
    if (parsed !== moduleMm) onUpdatePhysical({moduleMm: parsed});
  }

  function confirmReserve() {
    if (!reserveEdit) return;
    const raw = reserveEdit.value.trim().replace(',', '.');
    const parsed = Number(raw);
    if (!/^\d*\.?\d+$/.test(raw) || !Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      if (!reserveEdit.invalid) setReserveEdit({value: reserveEdit.value, invalid: true});
      return;
    }
    setReserveEdit(null);
    if (parsed !== reservePercent) onUpdatePhysical({reservePercent: parsed});
  }

  const syncableCables = cables.filter((cable): cable is CableGroup & {section: number} => cable.section !== null);
  const unsizedCableCount = cables.length - syncableCables.length;
  const sendingCables = includeCables && syncableCables.length > 0;
  const canSend = pieces.length > 0 || includeCabinet || sendingCables;
  const syncSignature = JSON.stringify({
    workId: selectedWorkId,
    syncMode,
    cabinet,
    includeCabinet,
    includeCables: sendingCables,
    pieces: pieces.map(piece => [piece.key, piece.count]),
    cables: sendingCables ? syncableCables.map(cable => [cable.key, cable.purchaseMeters]) : [],
  });
  const alreadySynced = lastSynced !== null && lastSynced.signature === syncSignature;
  const syncedSameWorkBefore = lastSynced !== null && String(lastSynced.work.id) === selectedWorkId && !alreadySynced;

  async function syncToWork() {
    if (!api || !selectedWorkId || syncBusy || !canSend || alreadySynced) return;
    const targetWork = works.find(work => String(work.id) === selectedWorkId);
    if (!targetWork) return;

    setSyncBusy(true);
    setSyncNotice('');
    setSyncError('');
    try {
      const itemsToSync: Array<{name: string; quantity: number; category: string; unit: string}> = pieces.map(piece => ({
        name: piece.label,
        quantity: piece.count,
        category: 'Tablero',
        unit: 'u',
      }));
      if (includeCabinet) {
        itemsToSync.push({name: `Gabinete DIN ${cabinet} módulos`, quantity: 1, category: 'Tablero', unit: 'u'});
      }
      if (sendingCables) {
        for (const cable of syncableCables) {
          itemsToSync.push({
            name: cableMaterialName(cable.color, cable.section),
            quantity: cable.purchaseMeters,
            category: 'Cables',
            unit: 'm',
          });
        }
      }

      const [rawCatalog, rawLines] = await Promise.all([api('materials'), api('project-materials')]);
      const workingCatalog: CatalogMaterialRow[] = Array.isArray(rawCatalog) ? [...rawCatalog] : [];
      const workingLines: ProjectMaterialRow[] = Array.isArray(rawLines)
        ? rawLines.filter((line: ProjectMaterialRow) => Number(line.project_id) === Number(targetWork.id))
        : [];

      let createdMaterials = 0;
      for (const item of itemsToSync) {
        let material = workingCatalog.find(row => row.name.trim().toLowerCase() === item.name.trim().toLowerCase());
        if (!material) {
          const created = await api('materials', {
            method: 'POST',
            body: JSON.stringify({
              name: item.name,
              category: item.category,
              unit: item.unit,
              price_cents: 0,
              supplier: '',
            }),
          });
          material = {id: created.id, name: item.name, category: item.category, unit: item.unit, price_cents: 0, supplier: ''};
          workingCatalog.push(material);
          createdMaterials += 1;
        }
        const existingLine = workingLines.find(line => Number(line.material_id) === Number(material!.id));
        if (existingLine) {
          const nextQty = syncMode === 'replace'
            ? Number(item.quantity.toFixed(3))
            : Number((Number(existingLine.quantity) + item.quantity).toFixed(3));
          await api(`project-materials/${existingLine.id}`, {
            method: 'PUT',
            body: JSON.stringify({project_id: targetWork.id, material_id: material.id, quantity: nextQty}),
          });
          existingLine.quantity = nextQty;
        } else {
          const createdLine = await api('project-materials', {
            method: 'POST',
            body: JSON.stringify({project_id: targetWork.id, material_id: material.id, quantity: item.quantity}),
          });
          workingLines.push({id: createdLine.id, project_id: targetWork.id, material_id: material.id, quantity: item.quantity});
        }
      }

      const extra = createdMaterials > 0
        ? ` Se crearon ${createdMaterials} en Mis precios con $0 para que ajustes su valor.`
        : '';
      setLastSynced({signature: syncSignature, work: targetWork});
      const verb = syncMode === 'replace' ? 'Materiales actualizados en' : 'Materiales sumados a';
      setSyncNotice(`${verb} ${targetWork.name}.${extra}`);
    } catch {
      setSyncError('No pudimos sumar los materiales a la obra. Volvé a intentar.');
    } finally {
      setSyncBusy(false);
    }
  }

  return <section className="card studio-inspector studio-materials" aria-labelledby="studio-materials-heading">
    <h3 id="studio-materials-heading">Materiales</h3>

    <div className="studio-physical-config">
      <div className="studio-field">
        <label htmlFor="studio-module-mm">Escala DIN (mm/módulo)</label>
        <input id="studio-module-mm" inputMode="decimal"
          value={scaleEdit?.value ?? String(moduleMm)}
          aria-invalid={scaleEdit?.invalid ?? false}
          aria-describedby={scaleEdit?.invalid ? 'studio-scale-error' : undefined}
          onChange={event => setScaleEdit({value: event.target.value, invalid: false})}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              confirmScale();
            }
          }}
          onBlur={confirmScale} />
        <div id="studio-scale-error" className="studio-section-error" role="status">
          {scaleEdit?.invalid && `Ingresá una escala entre ${MIN_MODULE_MM} y ${MAX_MODULE_MM} mm/módulo.`}
        </div>
      </div>
      <div className="studio-field">
        <label htmlFor="studio-reserve-percent">Margen de reserva (%)</label>
        <input id="studio-reserve-percent" inputMode="decimal"
          value={reserveEdit?.value ?? String(reservePercent)}
          aria-invalid={reserveEdit?.invalid ?? false}
          aria-describedby={reserveEdit?.invalid ? 'studio-reserve-error' : undefined}
          onChange={event => setReserveEdit({value: event.target.value, invalid: false})}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              confirmReserve();
            }
          }}
          onBlur={confirmReserve} />
        <div id="studio-reserve-error" className="studio-section-error" role="status">
          {reserveEdit?.invalid && 'Ingresá un margen entre 0 y 100%.'}
        </div>
      </div>
    </div>

    {pieces.length > 0 ? <table>
      <caption>Componentes</caption>
      <thead><tr><th scope="col">Pieza</th><th scope="col">Cantidad</th></tr></thead>
      <tbody>{pieces.map(({key, label, width, count}) => <tr key={key}>
        <th scope="row">{label} <small>{width} {width === 1 ? 'módulo' : 'módulos'} DIN</small></th>
        <td>{count}</td>
      </tr>)}</tbody>
    </table> : <p>Todavía no hay componentes.</p>}

    {cables.length > 0 ? <>
      <table>
        <caption>Cables</caption>
        <thead><tr><th scope="col">Color y sección</th><th scope="col">Tramos</th><th scope="col">Estimado</th></tr></thead>
        <tbody>{cables.map(({key, color, section, count, estimatedMeters, purchaseMeters}) => <tr key={key}>
          <th scope="row">{wireColors[color].label} <small>{section === null ? 'Sin sección' : `${String(section).replace('.', ',')} mm²`}</small></th>
          <td>{count}</td>
          <td>
            <strong>{formatMeters(estimatedMeters, 2)}</strong>
            <small>Compra: {formatMeters(purchaseMeters, 1)}</small>
          </td>
        </tr>)}</tbody>
      </table>
      <p className="studio-cable-total">Total estimado: <strong>{formatMeters(totalEstimatedMeters, 2)}</strong> (compra: {formatMeters(totalPurchaseMeters, 1)})</p>
      <p className="studio-sync-hint">Estimación geométrica según recorrido dibujado, escala DIN y margen de reserva; no reemplaza cálculo normativo.</p>
    </> : <>
      <p>Todavía no hay tramos.</p>
      <p className="studio-sync-hint">Estimación geométrica según recorrido dibujado, escala DIN y margen de reserva; no reemplaza cálculo normativo.</p>
    </>}

    {api && <div className="studio-budget-sync">
      <h4>Sumar al presupuesto</h4>
      {worksLoaded && works.length === 0 ? (
        <p className="studio-sync-hint">Todavía no tenés obras creadas. Creá una desde Trabajos para sumar este tablero.</p>
      ) : <>
        <div className="studio-field">
          <label htmlFor="studio-budget-work">Obra de destino</label>
          <select id="studio-budget-work" value={selectedWorkId} disabled={syncBusy}
            onChange={event => { setSelectedWorkId(event.target.value); setSyncNotice(''); setSyncError(''); }}>
            <option value="">{worksLoaded ? 'Seleccionar obra' : 'Cargando obras…'}</option>
            {works.map(work => <option key={work.id} value={work.id}>{work.name}</option>)}
          </select>
        </div>
        <label className="studio-check">
          <input type="checkbox" checked={includeCabinet} disabled={syncBusy}
            onChange={event => setIncludeCabinet(event.target.checked)} />
          <span>Incluir gabinete DIN ({cabinet} módulos)</span>
        </label>
        <label className="studio-check">
          <input type="checkbox" checked={includeCables && syncableCables.length > 0} disabled={syncBusy || syncableCables.length === 0}
            onChange={event => setIncludeCables(event.target.checked)} />
          <span>Incluir cables estimados (m, múltiplos de 0,5 m)</span>
        </label>
        {unsizedCableCount > 0 && (
          <p className="studio-sync-hint">Asigná sección (mm²) en Conectar para incluir los tramos sin sección en el presupuesto.</p>
        )}
        <div className="studio-field">
          <label htmlFor="studio-sync-mode">Modo de envío</label>
          <select id="studio-sync-mode" value={syncMode} disabled={syncBusy}
            onChange={event => { setSyncMode(event.target.value as 'add' | 'replace'); setSyncNotice(''); setSyncError(''); }}>
            <option value="add">Sumar a lo cargado</option>
            <option value="replace">Reemplazar cantidades de este tablero</option>
          </select>
        </div>
        {syncedSameWorkBefore && syncMode === 'add' && (
          <p className="studio-sync-hint">Ya enviaste este tablero a {lastSynced?.work.name}. Si solo corregiste piezas, elegí «Reemplazar cantidades» para evitar duplicar.</p>
        )}
        <button type="button" className="studio-sync-btn" disabled={syncBusy || !selectedWorkId || !canSend || alreadySynced} onClick={syncToWork}>
          {syncBusy
            ? 'Enviando…'
            : alreadySynced
            ? (syncMode === 'replace' ? 'Ya actualizado en esta obra' : 'Ya sumado a esta obra')
            : syncMode === 'replace' ? 'Actualizar obra' : 'Sumar a obra'}
        </button>
      </>}
      {syncNotice && <p role="status" className="studio-sync-ok">{syncNotice}</p>}
      {lastSynced && onOpenWork && <button type="button" className="studio-open-work-btn" onClick={() => onOpenWork(lastSynced.work)}>
        Abrir {lastSynced.work.name}
      </button>}
      {syncError && <p role="alert" className="error">{syncError}</p>}
    </div>}
  </section>;
}

type StudioProfile = {business_name?: string; phone?: string};

export function Studio({
  api,
  initialWorkId,
  initialWork,
  profile,
  onOpenWork,
}: {
  api?: Api;
  initialWorkId?: number;
  initialWork?: Work;
  profile?: StudioProfile;
  onOpenWork?: (work: Work) => void;
} = {}) {
  const [{draft, status}, setProject] = useState(readDraft);
  const [history, setHistory] = useState<{past: Board[]; future: Board[]}>({past: [], future: []});
  const [selection, setSelection] = useState<Selection | null>(null);
  const [message, setMessage] = useState('');
  const [mode, setMode] = useState<Mode>('montar');
  const [fullscreen, setFullscreen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(() =>
    !(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 640px)').matches),
  );
  const [pending, setPending] = useState<Endpoint | null>(null);
  const [selectedWire, setSelectedWire] = useState<number | null>(null);
  const [activeSegIndex, setActiveSegIndex] = useState<number>(0);
  const [dragRoute, setDragRoute] = useState<{wireIndex: number; segIndex: number; waypoints: Point[]; moved: boolean} | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [sectionEdit, setSectionEdit] = useState<{value: string; invalid: boolean} | null>(null);
  const mountMode = useRef<HTMLButtonElement>(null);
  const wireMode = useRef<HTMLButtonElement>(null);
  const boardRef = useRef<HTMLElement>(null);
  const wiresSvg = useRef<SVGSVGElement>(null);
  const railSlots = useRef<Array<HTMLButtonElement | null>>([]);
  const focusPosition = useRef<number | undefined>(undefined);

  const cabinet = effectiveCabinet(draft.cabinet);
  const moduleMm = effectiveModuleMm(draft.moduleMm);
  const reservePercent = effectiveReservePercent(draft.reservePercent);
  const {columns, rows} = cabinetConfigs[cabinet];
  const positions = Array.from({length: cabinet}, (_, index) => index + 1);
  const wiring = mode === 'conectar';
  const showWires = mode !== 'montar';
  const {components, segments} = draft;
  const parts = new Map(components.map(part => [part.id, part]));
  const orderedParts = [...components].sort((a, b) => a.position - b.position);
  const segment = selectedWire === null ? undefined : segments[selectedWire];
  const endpointName = (endpoint: Endpoint) => terminalLabel(parts.get(endpoint.componentId)!, endpoint);
  const wireName = (wire: Segment) => `${endpointName(wire.from)} → ${endpointName(wire.to)}`;
  const moving = selection && 'part' in selection ? parts.get(selection.part.id) : undefined;
  const selectedKind = selection && ('kind' in selection ? selection.kind : moving?.kind);
  const occupied = new Map<number, MountedPart>();
  for (const part of components) {
    for (let position = part.position; position <= endPosition(part.kind, part.position); position++) {
      occupied.set(position, part);
    }
  }

  const svgWidth = columns * 100;
  const svgHeight = rows === 2 ? RAIL_WIRING_HEIGHT + RAIL_STRIDE : RAIL_WIRING_HEIGHT;
  const railStyle = {
    '--rail-cols': columns,
    '--wire-height': `${svgHeight}px`,
  } as CSSProperties;

  const selectedWaypoints = segment && selectedWire !== null
    ? (dragRoute?.wireIndex === selectedWire
      ? dragRoute.waypoints
      : wireWaypoints(segment, parts, cabinet, selectedWire))
    : undefined;
  const selectedSegCount = selectedWaypoints ? selectedWaypoints.length - 1 : 0;
  const safeActiveSeg = selectedSegCount > 0 ? Math.min(activeSegIndex, selectedSegCount - 1) : 0;
  const minWaypointsForSelected = segment && selectedWire !== null
    ? (endpointCoords(segment.from, parts, cabinet).y === endpointCoords(segment.to, parts, cabinet).y ? 2 : 4)
    : 2;

  useLayoutEffect(() => {
    const position = focusPosition.current;
    focusPosition.current = undefined;
    if (selection && position !== undefined) railSlots.current[position]?.focus();
  }, [selection]);

  const dragRouteRef = useRef<{wireIndex: number; segIndex: number; waypoints: Point[]; moved: boolean} | null>(null);
  dragRouteRef.current = dragRoute;

  useEffect(() => {
    if (!dragRoute) return;
    const onPointerMove = (event: PointerEvent) => {
      const current = dragRouteRef.current;
      if (!current || !wiresSvg.current) return;
      const rect = wiresSvg.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const isHorizontal = current.segIndex % 2 === 0;
      const rawCoord = isHorizontal
        ? ((event.clientY - rect.top) / rect.height) * svgHeight
        : ((event.clientX - rect.left) / rect.width) * svgWidth;
      const snapped = snapCoord(rawCoord, 4);
      const next = moveOrthogonalSegment(current.waypoints, current.segIndex, snapped, svgWidth, svgHeight);
      const changed = next.some((pt, idx) => pt.x !== current.waypoints[idx].x || pt.y !== current.waypoints[idx].y);
      if (changed) {
        const updated = {...current, waypoints: next, moved: true};
        dragRouteRef.current = updated;
        setDragRoute(updated);
      }
    };
    const onPointerUp = () => {
      const current = dragRouteRef.current;
      if (!current) return;
      dragRouteRef.current = null;
      setDragRoute(null);
      if (current.moved && current.wireIndex === selectedWire) {
        commitWaypoints(current.waypoints, 'Recorrido actualizado.');
      }
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [Boolean(dragRoute), svgWidth, svgHeight, selectedWire]);

  useEffect(() => {
    if (!fullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [fullscreen]);

  function toggleFullscreen() {
    setFullscreen(prev => {
      const next = !prev;
      if (next) {
        setProjectOpen(false);
      } else if (typeof window === 'undefined' || !window.matchMedia?.('(max-width: 640px)').matches) {
        setProjectOpen(true);
      }
      return next;
    });
  }

  function save(next: Draft, customStatus?: string) {
    const normalized = normalizeDraft(next);
    try {
      localStorage.setItem(draftKey, JSON.stringify(normalized));
      setProject({draft: normalized, status: customStatus ?? 'Guardado en este navegador'});
    } catch {
      setProject({draft: normalized, status: 'No se pudo guardar el borrador en este navegador.'});
    }
  }

  function editBoard(next: Partial<Board>) {
    setHistory({past: [...history.past, {components, segments}], future: []});
    save({...draft, ...next});
  }

  function restoreBoard(direction: 'undo' | 'redo') {
    const {past, future} = history;
    const undoing = direction === 'undo';
    const next = (undoing ? past : future).at(-1);
    if (!next) return;
    const current = {components, segments};
    setHistory(undoing
      ? {past: past.slice(0, -1), future: [...future, current]}
      : {past: [...past, current], future: future.slice(0, -1)});
    save({...draft, ...next});
    clearSelection();
    setMessage(undoing ? 'Cambio deshecho.' : 'Cambio rehecho.');
  }

  function select(next: Selection | null, keyboard = false) {
    if (next && keyboard) {
      const part = 'part' in next ? next.part : undefined;
      const kind = 'kind' in next ? next.kind : next.part.kind;
      focusPosition.current = positions.find(position => !positionError(kind, position, part));
    } else if (next && 'kind' in next && typeof boardRef.current?.scrollIntoView === 'function') {
      boardRef.current.scrollIntoView({block: 'nearest', behavior: 'smooth'});
    }
    setSelection(next);
    setMessage('');
  }

  function positionError(kind: Kind, position: number, movingPart?: MountedPart) {
    const end = endPosition(kind, position);
    if (end > cabinet || railOf(position, cabinet) !== railOf(end, cabinet)) {
      return 'La pieza no cabe en esa posición.';
    }
    for (let slot = position; slot <= end; slot++) {
      const part = occupied.get(slot);
      if (part && part.id !== movingPart?.id) return 'Hay posiciones ocupadas en ese destino.';
    }
  }

  function changeCabinet(nextCabinet: CabinetSize) {
    if (nextCabinet === cabinet) return;
    const blocked = components.filter(part => {
      const end = endPosition(part.kind, part.position);
      return end > nextCabinet || railOf(part.position, nextCabinet) !== railOf(end, nextCabinet);
    });
    if (blocked.length > 0) {
      setMessage(`Antes de achicar a ${nextCabinet} módulos, liberá las posiciones ${nextCabinet + 1}–${cabinet}.`);
      return;
    }
    let resetRoutes = 0;
    const nextCfg = cabinetConfigs[nextCabinet];
    const nextSvgW = nextCfg.columns * 100;
    const nextSvgH = nextCfg.rows === 2 ? RAIL_WIRING_HEIGHT + RAIL_STRIDE : RAIL_WIRING_HEIGHT;
    const nextSegments = segments.map(seg => {
      if (!seg.waypoints) return seg;
      const start = endpointCoords(seg.from, parts, nextCabinet);
      const end = endpointCoords(seg.to, parts, nextCabinet);
      const inBounds = seg.waypoints.every(pt => pt.x >= -32 && pt.x <= nextSvgW + 32 && pt.y >= 4 && pt.y <= nextSvgH - 4);
      if (!inBounds || !isOrthogonalRoute(start, seg.waypoints, end)) {
        resetRoutes += 1;
        const {waypoints: _removed, ...rest} = seg;
        return rest;
      }
      return seg;
    });
    clearSelection();
    save({...draft, cabinet: nextCabinet, segments: nextSegments});
    setMessage(resetRoutes > 0
      ? `Gabinete cambiado a ${nextCabinet} módulos. Se restablecieron rutas manuales afectadas.`
      : `Gabinete cambiado a ${nextCabinet} módulos.`);
  }

  function mount(position: number) {
    if (!selectedKind) return;
    const error = positionError(selectedKind, position, moving);
    if (error) {
      setMessage(error);
      return;
    }
    const end = endPosition(selectedKind, position);
    let resetCount = 0;
    if (moving?.position !== position) {
      const nextComponents = moving
        ? components.map(part => part.id === moving.id ? {...part, position} : part)
        : [...components, {id: Math.max(0, ...components.map(part => part.id)) + 1, kind: selectedKind, position}];
      if (moving) {
        const nextSegments = segments.map(seg => {
          if (seg.waypoints && (seg.from.componentId === moving.id || seg.to.componentId === moving.id)) {
            resetCount += 1;
            const {waypoints: _removed, ...rest} = seg;
            return rest;
          }
          return seg;
        });
        editBoard(resetCount > 0 ? {components: nextComponents, segments: nextSegments} : {components: nextComponents});
      } else {
        editBoard({components: nextComponents});
      }
    }
    setSelection(null);
    const label = moving ? partDisplayName(moving) : catalog[selectedKind].name;
    const resetHint = resetCount > 0 ? ' Se restableció la ruta automática de los tramos conectados.' : '';
    setMessage(`${label} en ${end === position ? `la posición ${position}` : `las posiciones ${position}–${end}`}.${resetHint}`);
  }

  function updatePartSpec(part: MountedPart, spec: string) {
    const nextSpec = spec || undefined;
    if ((part.spec ?? undefined) === nextSpec) return;
    const nextPart: MountedPart = nextSpec ? {id: part.id, kind: part.kind, position: part.position, spec: nextSpec} : {id: part.id, kind: part.kind, position: part.position};
    editBoard({components: components.map(item => item.id === part.id ? nextPart : item)});
    setSelection({part: nextPart});
    setMessage(`${partDisplayName(nextPart)} actualizada.`);
  }

  function clearSelection() {
    setSelection(null);
    setPending(null);
    setSelectedWire(null);
    setActiveSegIndex(0);
    setDragRoute(null);
    setSectionEdit(null);
  }

  function changeMode(next: Mode) {
    if (mode === next) return;
    setMode(next);
    clearSelection();
    setMessage('');
  }

  function chooseTerminal(endpoint: Endpoint) {
    setMessage('');
    if (!pending) {
      setSelectedWire(null);
      setActiveSegIndex(0);
      setDragRoute(null);
      setSectionEdit(null);
      setPending(endpoint);
      return;
    }
    setPending(null);
    if (sameEndpoint(pending, endpoint)) {
      setMessage('Elegí dos bornes distintos para crear el tramo.');
      return;
    }
    editBoard({segments: [...segments, {from: pending, to: endpoint, color: 'ninguno', section: null}]});
    setSelectedWire(segments.length);
    setActiveSegIndex(0);
    setMessage('Tramo creado.');
  }

  function chooseWire(index: number) {
    setPending(null);
    setMessage('');
    if (index !== selectedWire) {
      setSectionEdit(null);
      setActiveSegIndex(0);
      setDragRoute(null);
    }
    setSelectedWire(index);
  }

  function editWire(changes: Partial<Pick<Segment, 'color' | 'section'>>) {
    if (!segment || (changes.color === undefined || changes.color === segment.color) &&
        (changes.section === undefined || changes.section === segment.section)) return;
    editBoard({segments: segments.map((wire, index) => index === selectedWire ? {...wire, ...changes} : wire)});
  }

  function commitWaypoints(nextWaypoints: Point[] | undefined, feedback?: string) {
    if (selectedWire === null || !segment) return;
    const nextSegments = segments.map((wire, idx) => {
      if (idx !== selectedWire) return wire;
      if (!nextWaypoints) {
        const {waypoints: _removed, ...rest} = wire;
        return rest;
      }
      return {...wire, waypoints: nextWaypoints};
    });
    editBoard({segments: nextSegments});
    if (feedback) setMessage(feedback);
  }

  function handleAddBend() {
    if (selectedWire === null || !segment || !selectedWaypoints) return;
    const next = addOrthogonalBend(selectedWaypoints, safeActiveSeg, svgWidth, svgHeight);
    if (next.length === selectedWaypoints.length) {
      setMessage('Alcanzaste el máximo de quiebres para este tramo.');
      return;
    }
    commitWaypoints(next, 'Quiebre ortogonal agregado.');
  }

  function handleRemoveBend() {
    if (selectedWire === null || !segment || !selectedWaypoints) return;
    if (selectedWaypoints.length <= minWaypointsForSelected) return;
    const next = removeLastOrthogonalBend(selectedWaypoints, minWaypointsForSelected);
    setActiveSegIndex(prev => Math.min(prev, Math.max(0, next.length - 2)));
    commitWaypoints(next, 'Último quiebre quitado.');
  }

  function handleResetRoute() {
    if (selectedWire === null || !segment || !segment.waypoints) return;
    setActiveSegIndex(0);
    commitWaypoints(undefined, 'Ruta automática restablecida.');
  }

  function nudgeActiveSegment(delta: number) {
    if (selectedWire === null || !segment || !selectedWaypoints) return;
    const isHorizontal = safeActiveSeg % 2 === 0;
    const baseCoord = isHorizontal ? selectedWaypoints[safeActiveSeg].y : selectedWaypoints[safeActiveSeg].x;
    const next = moveOrthogonalSegment(selectedWaypoints, safeActiveSeg, baseCoord + delta, svgWidth, svgHeight);
    const changed = next.some((pt, i) => pt.x !== selectedWaypoints[i].x || pt.y !== selectedWaypoints[i].y);
    if (!changed) return;
    commitWaypoints(next, 'Recorrido ajustado.');
  }

  function startSegmentDrag(event: ReactPointerEvent<HTMLElement>, wireIndex: number, segIndex: number) {
    if (!wiring || selectedWire !== wireIndex || !segment) return;
    event.stopPropagation();
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    setActiveSegIndex(segIndex);
    const initialWaypoints = wireWaypoints(segment, parts, cabinet, wireIndex).map(pt => ({...pt}));
    const nextDrag = {wireIndex, segIndex, waypoints: initialWaypoints, moved: false};
    dragRouteRef.current = nextDrag;
    setDragRoute(nextDrag);
  }

  function confirmSection() {
    if (!sectionEdit) return;
    const {value} = sectionEdit;
    const decimal = value.trim().replace(',', '.');
    const section = value === '' ? null : Number(decimal);
    if (section !== null && (!/^\d*\.?\d+(?:e[+-]?\d+)?$/i.test(decimal) || !Number.isFinite(section) || section <= 0)) {
      if (!sectionEdit.invalid) setSectionEdit({value, invalid: true});
      return;
    }
    setSectionEdit(null);
    editWire({section});
  }

  function removeWire() {
    editBoard({segments: segments.filter((_, index) => index !== selectedWire)});
    setSelectedWire(null);
    setActiveSegIndex(0);
    setDragRoute(null);
    setSectionEdit(null);
    setMessage('Tramo eliminado.');
    wireMode.current?.focus();
  }

  function removePart(part: MountedPart) {
    editBoard({
      components: components.filter(item => item.id !== part.id),
      segments: segments.filter(({from, to}) => from.componentId !== part.id && to.componentId !== part.id),
    });
    select(null);
    setMessage(`${partDisplayName(part)} retirada del tablero.`);
    mountMode.current?.focus();
  }

  function triggerDownload(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function buildExportData(): ExportBoardData {
    const groupedComps = groupComponents(components).map(({label, width, count}) => ({label, width, count}));
    const groupedCablesRaw = groupCables(segments, parts, cabinet, moduleMm, reservePercent);
    const groupedCables = groupedCablesRaw.map(cable => ({
      label: wireColors[cable.color].label,
      sectionText: cable.section === null ? 'Sin sección' : `${String(cable.section).replace('.', ',')} mm²`,
      stroke: wireColors[cable.color].stroke,
      count: cable.count,
      estimatedMeters: cable.estimatedMeters,
      purchaseMeters: cable.purchaseMeters,
    }));
    return {
      name: draft.name,
      supply: draft.supply,
      cabinet,
      columns,
      rows,
      moduleMm,
      reservePercent,
      installerName: profile?.business_name?.trim() || undefined,
      installerPhone: profile?.phone?.trim() || undefined,
      parts: orderedParts.map(part => ({
        id: part.id,
        kind: part.kind,
        position: part.position,
        width: catalog[part.kind].width,
        name: catalog[part.kind].name,
        spec: part.spec,
        label: partDisplayName(part),
        color: catalog[part.kind].color,
        terminals: catalog[part.kind].terminals,
        isDifferential: part.kind === 'differential' || part.kind === 'differential4p',
        isDps: part.kind === 'dps',
      })),
      wires: segments.map((wire, index) => ({
        points: wirePoints(wire, parts, cabinet, index),
        stroke: wireColors[wire.color].stroke,
        isGround: wire.color === 'verde-amarillo',
      })),
      groupedComponents: groupedComps,
      groupedCables,
      totalEstimatedMeters: groupedCablesRaw.reduce((sum, item) => sum + item.estimatedMeters, 0),
      totalPurchaseMeters: groupedCablesRaw.reduce((sum, item) => sum + item.purchaseMeters, 0),
    };
  }

  function exportJson() {
    const payload = {
      schemaVersion: 1,
      name: draft.name,
      supply: draft.supply,
      cabinet,
      moduleMm,
      reservePercent,
      components,
      segments,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'});
    triggerDownload(blob, `${slugifyBoardName(draft.name)}.json`);
    setMessage('Archivo JSON exportado.');
  }

  async function exportPng() {
    if (exportBusy) return;
    setExportBusy(true);
    try {
      const blob = await exportBoardPngBlob(buildExportData());
      triggerDownload(blob, `${slugifyBoardName(draft.name)}.png`);
      setMessage('Imagen PNG exportada.');
    } catch {
      setMessage('No pudimos exportar la imagen PNG del tablero.');
    } finally {
      setExportBusy(false);
    }
  }

  async function exportPdf() {
    if (exportBusy) return;
    setExportBusy(true);
    try {
      const blob = await exportBoardPdfBlob(buildExportData());
      triggerDownload(blob, `${slugifyBoardName(draft.name)}.pdf`);
      setMessage('Ficha PDF exportada.');
    } catch {
      setMessage('No pudimos exportar la ficha PDF del tablero.');
    } finally {
      setExportBusy(false);
    }
  }

  async function importJson(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const {draft: imported} = parseDraft(JSON.parse(text), {strictSegments: true});
      setHistory({past: [], future: []});
      clearSelection();
      save(imported);
      setMessage('Tablero importado desde JSON.');
    } catch {
      setMessage('El archivo elegido no es un JSON válido de Studio.');
    }
  }

  function rowOffset(railIndex: number) {
    return showWires ? railIndex * 4 : railIndex * 2;
  }

  function terminalsOnRail(side: Side) {
    return orderedParts.flatMap(part => catalog[part.kind].terminals.map(terminal => {
      const endpoint = {componentId: part.id, terminal, side};
      const key = `${part.id}-${side}-${terminal}`;
      const pos = terminalPosition(part, terminal);
      const rail = railOf(pos, cabinet);
      const style = {
        gridColumn: colOf(pos, cabinet),
        gridRow: rowOffset(rail) + (side === 'top' ? 2 : 4),
      };
      if (!wiring) return <span key={key} className="studio-terminal" style={style} aria-hidden="true"><span>{terminal}</span></span>;
      return <button key={key} type="button" className="studio-terminal" style={style}
        aria-label={terminalLabel(part, endpoint)} aria-pressed={!!pending && sameEndpoint(pending, endpoint)}
        onClick={() => chooseTerminal(endpoint)}><span>{terminal}</span></button>;
    }));
  }

  const activeSegIsHorizontal = safeActiveSeg % 2 === 0;
  const selectedWireLength = segment && selectedWire !== null
    ? segmentLengthMeters(
      wirePoints(segment, parts, cabinet, selectedWire, selectedWaypoints),
      moduleMm,
      reservePercent,
    )
    : null;

  return <div className={`studio${fullscreen ? ' studio-fullscreen' : ''}`}>
    {initialWork && onOpenWork && <div className="studio-back-bar">
      <button type="button" className="studio-back-btn" onClick={() => onOpenWork(initialWork)}>
        ← Volver a {initialWork.name}
      </button>
    </div>}
    {projectOpen ? <div className="card studio-project">
      <div className="studio-field">
        <label htmlFor="studio-name">Nombre del proyecto</label>
        <input id="studio-name" value={draft.name} onChange={event => save({...draft, name: event.target.value})} />
      </div>
      <div className="studio-field">
        <label htmlFor="studio-supply">Tipo de alimentación</label>
        <select id="studio-supply" value={draft.supply} onChange={event => save({...draft, supply: event.target.value as Supply})}>
          <option value="monofasico">Monofásico</option>
          <option value="trifasico">Trifásico</option>
        </select>
      </div>
      <div className="studio-field">
        <label htmlFor="studio-cabinet">Tamaño de gabinete</label>
        <select id="studio-cabinet" value={String(cabinet)}
          onChange={event => changeCabinet(Number(event.target.value) as CabinetSize)}>
          {(Object.keys(cabinetConfigs) as unknown as CabinetSize[]).map(size => (
            <option key={size} value={size}>{cabinetConfigs[size].label}</option>
          ))}
        </select>
      </div>
      <div className="studio-project-foot">
        <p className="studio-save" role="status">{status}</p>
        <button type="button" className="studio-collapse-btn" aria-expanded="true" onClick={() => setProjectOpen(false)}>
          Ocultar datos
        </button>
      </div>
    </div> : <div className="card studio-project-summary">
      <div className="studio-project-summary-text">
        <strong>{draft.name || 'Tablero sin título'}</strong>
        <span>{draft.supply === 'trifasico' ? 'Trifásico' : 'Monofásico'} · {cabinet} mód.{status ? ` · ${status}` : ''}</span>
      </div>
      <button type="button" className="studio-collapse-btn" aria-expanded="false" onClick={() => setProjectOpen(true)}>
        Configurar
      </button>
    </div>}

    <div className="studio-tools">
      <div role="group" aria-label="Modo del tablero" className="studio-tools-modes">
        <button type="button" aria-pressed={mode === 'montar'} ref={mountMode} onClick={() => changeMode('montar')}>Montar</button>
        <button type="button" aria-pressed={wiring} ref={wireMode} onClick={() => changeMode('conectar')}>Conectar</button>
        <button type="button" aria-pressed={mode === 'materiales'} onClick={() => changeMode('materiales')}>Materiales</button>
      </div>
      <div className="studio-tools-secondary">
        <div role="group" aria-label="Historial del tablero">
          <button type="button" aria-disabled={history.past.length === 0} onClick={() => restoreBoard('undo')}>Deshacer</button>
          <button type="button" aria-disabled={history.future.length === 0} onClick={() => restoreBoard('redo')}>Rehacer</button>
        </div>
        <div role="group" aria-label="Exportar e importar">
          <button type="button" onClick={exportJson}>Exportar JSON</button>
          <label className="studio-file-btn">
            Importar JSON
            <input type="file" accept="application/json,.json" onChange={importJson} />
          </label>
          <button type="button" disabled={exportBusy} onClick={exportPng}>Exportar PNG</button>
          <button type="button" disabled={exportBusy} onClick={exportPdf}>Exportar PDF</button>
          <button type="button" aria-pressed={fullscreen} onClick={toggleFullscreen}>
            {fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
          </button>
        </div>
      </div>
    </div>

    <div className="studio-workspace">
      <section ref={boardRef} className="studio-board" aria-labelledby="studio-board-heading">
        <div className="studio-board-heading">
          <h3 id="studio-board-heading">Gabinete DIN</h3>
          <span>{occupied.size} de {cabinet} módulos ocupados{cabinet === 18 ? ' · Deslizá ↔' : ''}</span>
        </div>
        <div className="studio-cabinet" role="region" aria-label={`Riel DIN de ${cabinet} posiciones`} tabIndex={0}>
          <div className={`studio-rail${showWires ? ' studio-wiring' : ''}${rows === 2 ? ' studio-rail-double' : ''}`} style={railStyle}>
            {Array.from({length: rows}, (_, railIndex) => (
              <span key={`din-${railIndex}`} className="studio-din-bar"
                style={{gridRow: rowOffset(railIndex) + (showWires ? 3 : 2)}} aria-hidden="true" />
            ))}
            {positions.map(position => {
              const part = occupied.get(position);
              const rail = railOf(position, cabinet);
              const col = colOf(position, cabinet);
              return <button key={position} type="button" className="studio-position"
                style={{gridColumn: col, gridRow: rowOffset(rail) + 1}}
                ref={button => { railSlots.current[position] = button; }}
                aria-label={`Posición ${position}: ${part ? partDisplayName(part) : 'libre'}`}
                aria-disabled={!selection} tabIndex={showWires ? -1 : undefined}
                onClick={() => mount(position)}>{String(position).padStart(2, '0')}</button>;
            })}
            {showWires && terminalsOnRail('top')}
            {positions.map(position => {
              if (occupied.has(position)) return null;
              const rail = railOf(position, cabinet);
              const col = colOf(position, cabinet);
              return <span key={position} className="studio-empty"
                style={{gridColumn: col, gridRow: rowOffset(rail) + (showWires ? 3 : 2)}} />;
            })}
            {orderedParts.map(part => {
              const {width} = catalog[part.kind];
              const display = partDisplayName(part);
              const compact = partCompactName(part);
              const end = endPosition(part.kind, part.position);
              const rail = railOf(part.position, cabinet);
              const col = colOf(part.position, cabinet);
              const style = {gridColumn: `${col} / span ${width}`, gridRow: rowOffset(rail) + (showWires ? 3 : 2)};
              if (showWires) return <div key={part.id} className="studio-part" style={style} title={display}>
                <PartDrawing kind={part.kind} />
                <span>{compact}</span>
              </div>;
              return <button key={part.id} type="button" className="studio-part"
                style={style}
                title={display}
                aria-label={`Mover ${display}, ${width === 1 ? `posición ${part.position}` : `posiciones ${part.position}–${end}`}`}
                aria-pressed={moving?.id === part.id} onClick={event => select(moving?.id === part.id ? null : {part}, event.detail === 0)}>
                <PartDrawing kind={part.kind} />
                <span>{compact}</span>
              </button>;
            })}
            {showWires && terminalsOnRail('bottom')}
            {showWires && <svg ref={wiresSvg}
              className="studio-wires"
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              preserveAspectRatio="none"
              aria-hidden="true">
              {segments.map((wire, index) => {
                const override = dragRoute?.wireIndex === index ? dragRoute.waypoints : undefined;
                const route = pointsToPath(wirePoints(wire, parts, cabinet, index, override));
                return <g key={index} className="studio-wire" onClick={wiring ? () => chooseWire(index) : undefined}>
                  <path d={route} stroke={selectedWire === index ? '#fff' : '#a5bbc3'} strokeWidth={selectedWire === index ? 8 : 5} />
                  <path data-testid={`studio-wire-${index}`} d={route} stroke={wireColors[wire.color].stroke} strokeWidth="3" />
                  {wire.color === 'verde-amarillo' && <path d={route} stroke="#f6dd63" strokeWidth="3" strokeDasharray="5 4" />}
                  {wiring && <path className="studio-wire-target" d={route} stroke="transparent" strokeWidth="14" />}
                </g>;
              })}
            </svg>}
            {wiring && selectedWire !== null && selectedWaypoints && <div className="studio-handles-layer">
              {selectedWaypoints.slice(0, -1).map((ptA, segIdx) => {
                const ptB = selectedWaypoints[segIdx + 1];
                const mx = (ptA.x + ptB.x) / 2;
                const my = (ptA.y + ptB.y) / 2;
                const isH = segIdx % 2 === 0;
                const active = segIdx === safeActiveSeg;
                return <button key={`handle-${segIdx}`}
                  type="button"
                  data-testid={`studio-handle-${segIdx}`}
                  className={`studio-handle-btn${isH ? ' studio-handle-h' : ' studio-handle-v'}${active ? ' studio-handle-active' : ''}`}
                  style={{left: `${(mx / svgWidth) * 100}%`, top: `${(my / svgHeight) * 100}%`}}
                  aria-label={`Mover tramo ${segIdx + 1} (${isH ? 'horizontal' : 'vertical'})`}
                  onClick={() => setActiveSegIndex(segIdx)}
                  onPointerDown={event => startSegmentDrag(event, selectedWire, segIdx)}
                  onKeyDown={event => {
                    if (isH && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                      event.preventDefault();
                      setActiveSegIndex(segIdx);
                      const base = selectedWaypoints[segIdx].y;
                      const next = moveOrthogonalSegment(selectedWaypoints, segIdx, base + (event.key === 'ArrowUp' ? -8 : 8), svgWidth, svgHeight);
                      if (next.some((pt, i) => pt.x !== selectedWaypoints[i].x || pt.y !== selectedWaypoints[i].y)) {
                        commitWaypoints(next, 'Recorrido ajustado.');
                      }
                    } else if (!isH && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                      event.preventDefault();
                      setActiveSegIndex(segIdx);
                      const base = selectedWaypoints[segIdx].x;
                      const next = moveOrthogonalSegment(selectedWaypoints, segIdx, base + (event.key === 'ArrowLeft' ? -8 : 8), svgWidth, svgHeight);
                      if (next.some((pt, i) => pt.x !== selectedWaypoints[i].x || pt.y !== selectedWaypoints[i].y)) {
                        commitWaypoints(next, 'Recorrido ajustado.');
                      }
                    }
                  }}>
                  <span aria-hidden="true">{isH ? '↕' : '↔'}</span>
                </button>;
              })}
            </div>}
          </div>
        </div>
        {wiring && segment && <div className="studio-mobile-route-bar" role="group" aria-label="Ajuste rápido del tramo">
          <select aria-label="Segmento rápido" value={String(safeActiveSeg)}
            onChange={event => setActiveSegIndex(Number(event.target.value))}>
            {Array.from({length: selectedSegCount}, (_, idx) => (
              <option key={idx} value={idx}>T{idx + 1} {idx % 2 === 0 ? '↕' : '↔'}</option>
            ))}
          </select>
          <button type="button" aria-label={activeSegIsHorizontal ? 'Subir tramo rápido' : 'Mover izquierda rápido'}
            onClick={() => nudgeActiveSegment(-8)}>{activeSegIsHorizontal ? '↑' : '←'}</button>
          <button type="button" aria-label={activeSegIsHorizontal ? 'Bajar tramo rápido' : 'Mover derecha rápido'}
            onClick={() => nudgeActiveSegment(8)}>{activeSegIsHorizontal ? '↓' : '→'}</button>
          <button type="button" aria-label="Agregar quiebre rápido"
            aria-disabled={!selectedWaypoints || selectedWaypoints.length + 2 > MAX_WAYPOINTS}
            onClick={handleAddBend}>+ Quiebre</button>
          <button type="button" aria-label="Quitar quiebre rápido"
            aria-disabled={!selectedWaypoints || selectedWaypoints.length <= minWaypointsForSelected}
            onClick={handleRemoveBend}>− Quiebre</button>
        </div>}
        <div className="studio-feedback">
          <p role="status">{message || (mode === 'materiales' ? '' : wiring
            ? pending
              ? `Primer borne: ${endpointName(pending)}. Elegí el segundo.`
              : segment
              ? 'Arrastrá los tiradores (↕ / ↔) sobre el tablero o ajustá el recorrido en el panel.'
              : 'Elegí dos bornes o seleccioná un tramo.'
            : selectedKind
            ? `${moving ? 'Mover' : 'Colocar'} ${moving ? partDisplayName(moving) : catalog[selectedKind].name}. Elegí una posición del riel.`
            : 'Elegí una pieza del catálogo para montarla o una del gabinete para moverla.')}</p>
        </div>
      </section>

      {mode === 'materiales' ? <Materials
        components={components}
        segments={segments}
        parts={parts}
        cabinet={cabinet}
        moduleMm={moduleMm}
        reservePercent={reservePercent}
        onUpdatePhysical={changes => save({...draft, ...changes})}
        api={api}
        initialWorkId={initialWorkId}
        onOpenWork={onOpenWork}
      /> : wiring ? <section className="card studio-inspector" aria-labelledby="studio-wires-heading">
        <h3 id="studio-wires-heading">Tramos</h3>
        {segments.length > 0 ? <ul>
          {segments.map((wire, index) => <li key={index}>
            <button type="button" aria-pressed={selectedWire === index} onClick={() => chooseWire(index)}>{wireName(wire)}</button>
          </li>)}
        </ul> : <p>Todavía no hay tramos.</p>}
        {segment && <div className="studio-wire-fields">
          <div className="studio-field">
            <label htmlFor="studio-wire-color">Color</label>
            <select id="studio-wire-color" value={segment.color}
              onChange={event => editWire({color: event.target.value as Segment['color']})}>
              {Object.entries(wireColors).map(([color, {label}]) => <option key={color} value={color}>{label}</option>)}
            </select>
          </div>
          <div className="studio-field">
            <label htmlFor="studio-wire-section">Sección nominal (mm²)</label>
            <input id="studio-wire-section" inputMode="decimal" value={sectionEdit?.value ?? segment.section ?? ''}
              aria-invalid={sectionEdit?.invalid ?? false}
              aria-describedby={sectionEdit?.invalid ? 'studio-section-error' : undefined}
              onChange={event => setSectionEdit({value: event.target.value, invalid: false})}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  confirmSection();
                }
              }}
              onBlur={confirmSection} />
            <div id="studio-section-error" className="studio-section-error" role="status">
              {sectionEdit?.invalid && 'Ingresá una sección mayor que cero.'}
            </div>
          </div>

          <div className="studio-route-editor">
            <div className="studio-route-header">
              <h4>Recorrido ortogonal</h4>
              {selectedWireLength !== null && <small>{formatMeters(selectedWireLength, 2)} est.</small>}
            </div>
            <div className="studio-field">
              <label htmlFor="studio-wire-segment">Segmento a mover</label>
              <select id="studio-wire-segment" value={String(safeActiveSeg)}
                onChange={event => setActiveSegIndex(Number(event.target.value))}>
                {Array.from({length: selectedSegCount}, (_, idx) => (
                  <option key={idx} value={idx}>
                    Tramo {idx + 1} ({idx % 2 === 0 ? 'horizontal' : 'vertical'})
                  </option>
                ))}
              </select>
            </div>
            <div className="studio-route-nudge">
              <button type="button" onClick={() => nudgeActiveSegment(-8)}>
                {activeSegIsHorizontal ? 'Subir tramo' : 'Mover a la izquierda'}
              </button>
              <button type="button" onClick={() => nudgeActiveSegment(8)}>
                {activeSegIsHorizontal ? 'Bajar tramo' : 'Mover a la derecha'}
              </button>
            </div>
            <div className="studio-route-actions">
              <button type="button" aria-disabled={!selectedWaypoints || selectedWaypoints.length + 2 > MAX_WAYPOINTS}
                onClick={handleAddBend}>Agregar quiebre</button>
              <button type="button" aria-disabled={!selectedWaypoints || selectedWaypoints.length <= minWaypointsForSelected}
                onClick={handleRemoveBend}>Quitar último quiebre</button>
              <button type="button" aria-disabled={!segment.waypoints}
                onClick={handleResetRoute}>Restablecer ruta automática</button>
            </div>
          </div>

          <div>
            <button type="button" className="studio-remove" onClick={removeWire}>Eliminar tramo</button>
          </div>
        </div>}
      </section> : <section className="card studio-catalog" aria-labelledby="studio-catalog-heading">
        <h3 id="studio-catalog-heading">Montar</h3>
        {moving && <div className="studio-part-actions">
          <p className="studio-selected-title">
            <strong>{partDisplayName(moving)}</strong>
            <small>Posición {moving.position}{catalog[moving.kind].width > 1 ? `–${endPosition(moving.kind, moving.position)}` : ''}</small>
          </p>
          {catalog[moving.kind].specs.length > 0 && <div className="studio-field">
            <label htmlFor="studio-part-spec">Especificación de compra</label>
            <select id="studio-part-spec" value={moving.spec ?? ''}
              onChange={event => updatePartSpec(moving, event.target.value)}>
              <option value="">Sin definir</option>
              {catalog[moving.kind].specs.map(spec => <option key={spec} value={spec}>{spec}</option>)}
            </select>
          </div>}
          <button type="button" className="studio-remove" onClick={() => removePart(moving)}>Quitar {partDisplayName(moving)}</button>
        </div>}
        <ul>
          {(Object.keys(catalog) as Kind[]).map(kind => {
            const {name, width, terminals} = catalog[kind];
            const selected = selection !== null && 'kind' in selection && selection.kind === kind;
            return <li key={kind}>
              <button type="button" aria-pressed={selected} onClick={event => select(selected ? null : {kind}, event.detail === 0)}>
                <PartDrawing kind={kind} />
                <span><strong>{name}</strong><small>{width} {width === 1 ? 'módulo' : 'módulos'} · Bornes {terminals.join(', ')}</small></span>
              </button>
            </li>;
          })}
        </ul>
      </section>}
    </div>
  </div>;
}
