import {useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type CSSProperties} from 'react';
import type {Api, Work} from './Works';
import './studio.css';

const draftKey = 'emonplan.studio.v1';

const cabinetConfigs = {
  12: {label: '12 módulos (1 riel)', columns: 12, rows: 1},
  18: {label: '18 módulos (1 riel)', columns: 18, rows: 1},
  24: {label: '24 módulos (2 rieles × 12)', columns: 12, rows: 2},
} as const;
type CabinetSize = keyof typeof cabinetConfigs;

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
type Segment = {from: Endpoint; to: Endpoint; color: keyof typeof wireColors; section: number | null};
type Board = {components: MountedPart[]; segments: Segment[]};
type Draft = Board & {name: string; supply: Supply; cabinet?: CabinetSize};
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

function wirePath(segment: Segment, parts: Map<number, MountedPart>, cabinet: CabinetSize, index = 0) {
  const {from, to} = segment;
  const fromPart = parts.get(from.componentId)!;
  const toPart = parts.get(to.componentId)!;
  const fromPos = terminalPosition(fromPart, from.terminal);
  const toPos = terminalPosition(toPart, to.terminal);
  const x1 = 100 * colOf(fromPos, cabinet) - 50;
  const x2 = 100 * colOf(toPos, cabinet) - 50;
  const railOffset1 = railOf(fromPos, cabinet) * RAIL_STRIDE;
  const railOffset2 = railOf(toPos, cabinet) * RAIL_STRIDE;
  const y1 = railOffset1 + (from.side === 'bottom' ? 248 : 32);
  const y2 = railOffset2 + (to.side === 'bottom' ? 248 : 32);
  const laneDelta = (index % 3) * 5;
  const lane1 = railOffset1 + (from.side === 'bottom' ? 275 - laneDelta : 5 + laneDelta);
  const lane2 = railOffset2 + (to.side === 'bottom' ? 275 - laneDelta : 5 + laneDelta);
  if (y1 === y2) return `M${x1} ${y1}V${lane1}H${x2}V${y2}`;
  const trunkOffsets = [0, 4, -4, 8];
  const trunkX = -12 + trunkOffsets[index % trunkOffsets.length];
  return `M${x1} ${y1}V${lane1}H${trunkX}V${lane2}H${x2}V${y2}`;
}

function normalizeDraft(draft: Draft): Draft {
  const cabinet = effectiveCabinet(draft.cabinet);
  const components = draft.components.map(part => {
    const clean: MountedPart = {id: part.id, kind: part.kind, position: part.position};
    if (part.spec) clean.spec = part.spec;
    return clean;
  });
  const base: Draft = {name: draft.name, supply: draft.supply, components, segments: draft.segments};
  if (cabinet !== 12) base.cabinet = cabinet;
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
  const cabinet: CabinetSize = data.cabinet === 18 || data.cabinet === 24 ? data.cabinet : 12;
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
    segments.push({
      from: seg.from as Endpoint,
      to: seg.to as Endpoint,
      color: seg.color as keyof typeof wireColors,
      section: seg.section as number | null,
    });
  }

  const draft = normalizeDraft({
    name: data.name,
    supply: data.supply,
    cabinet,
    components: cleanComponents,
    segments,
  });
  return {draft, droppedSegments: data.segments.length - segments.length};
}

function readDraft() {
  try {
    const stored = localStorage.getItem(draftKey);
    if (stored === null) return {draft: emptyDraft, status: ''};
    const {draft, droppedSegments} = parseDraft(JSON.parse(stored), {strictSegments: false});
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

function Materials({
  components,
  segments,
  cabinet,
  api,
  initialWorkId,
  onOpenWork,
}: Board & {cabinet: CabinetSize; api?: Api; initialWorkId?: number; onOpenWork?: (work: Work) => void}) {
  const pieces = groupComponents(components);
  const wires = new Map<string, Pick<Segment, 'color' | 'section'> & {count: number}>();
  for (const {color, section} of segments) {
    const key = `${color}:${section}`;
    wires.set(key, {color, section, count: (wires.get(key)?.count ?? 0) + 1});
  }

  const [works, setWorks] = useState<Work[]>([]);
  const [worksLoaded, setWorksLoaded] = useState(false);
  const [selectedWorkId, setSelectedWorkId] = useState(initialWorkId ? String(initialWorkId) : '');
  const [includeCabinet, setIncludeCabinet] = useState(true);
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

  const canSend = pieces.length > 0 || includeCabinet;
  const syncSignature = JSON.stringify({
    workId: selectedWorkId,
    cabinet,
    includeCabinet,
    pieces: pieces.map(piece => [piece.key, piece.count]),
  });
  const alreadySynced = lastSynced !== null && lastSynced.signature === syncSignature;

  async function syncToWork() {
    if (!api || !selectedWorkId || syncBusy || !canSend || alreadySynced) return;
    const targetWork = works.find(work => String(work.id) === selectedWorkId);
    if (!targetWork) return;

    setSyncBusy(true);
    setSyncNotice('');
    setSyncError('');
    try {
      const itemsToSync: Array<{name: string; quantity: number}> = pieces.map(piece => ({
        name: piece.label,
        quantity: piece.count,
      }));
      if (includeCabinet) {
        itemsToSync.push({name: `Gabinete DIN ${cabinet} módulos`, quantity: 1});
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
              category: 'Tablero',
              unit: 'u',
              price_cents: 0,
              supplier: '',
            }),
          });
          material = {id: created.id, name: item.name, category: 'Tablero', unit: 'u', price_cents: 0, supplier: ''};
          workingCatalog.push(material);
          createdMaterials += 1;
        }
        const existingLine = workingLines.find(line => Number(line.material_id) === Number(material!.id));
        if (existingLine) {
          const nextQty = Number((Number(existingLine.quantity) + item.quantity).toFixed(3));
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
      setSyncNotice(`Materiales sumados a ${targetWork.name}.${extra}`);
    } catch {
      setSyncError('No pudimos sumar los materiales a la obra. Volvé a intentar.');
    } finally {
      setSyncBusy(false);
    }
  }

  return <section className="card studio-inspector studio-materials" aria-labelledby="studio-materials-heading">
    <h3 id="studio-materials-heading">Materiales</h3>
    {pieces.length > 0 ? <table>
      <caption>Componentes</caption>
      <thead><tr><th scope="col">Pieza</th><th scope="col">Cantidad</th></tr></thead>
      <tbody>{pieces.map(({key, label, width, count}) => <tr key={key}>
        <th scope="row">{label} <small>{width} {width === 1 ? 'módulo' : 'módulos'} DIN</small></th>
        <td>{count}</td>
      </tr>)}</tbody>
    </table> : <p>Todavía no hay componentes.</p>}
    {wires.size > 0 ? <table>
      <caption>Cables</caption>
      <thead><tr><th scope="col">Color y sección</th><th scope="col">Tramos</th></tr></thead>
      <tbody>{Array.from(wires, ([key, {color, section, count}]) => <tr key={key}>
        <th scope="row">{wireColors[color].label} <small>{section === null ? 'Sin sección' : `${String(section).replace('.', ',')} mm²`}</small></th>
        <td>{count}</td>
      </tr>)}</tbody>
    </table> : <p>Todavía no hay tramos.</p>}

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
        <p className="studio-sync-hint">Los cables no se envían hasta estimar metros en el próximo paquete.</p>
        <button type="button" className="studio-sync-btn" disabled={syncBusy || !selectedWorkId || !canSend || alreadySynced} onClick={syncToWork}>
          {syncBusy ? 'Sumando…' : alreadySynced ? 'Ya sumado a esta obra' : 'Sumar a obra'}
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

export function Studio({api, initialWorkId, onOpenWork}: {api?: Api; initialWorkId?: number; onOpenWork?: (work: Work) => void} = {}) {
  const [{draft, status}, setProject] = useState(readDraft);
  const [history, setHistory] = useState<{past: Board[]; future: Board[]}>({past: [], future: []});
  const [selection, setSelection] = useState<Selection | null>(null);
  const [message, setMessage] = useState('');
  const [mode, setMode] = useState<Mode>('montar');
  const [fullscreen, setFullscreen] = useState(false);
  const [pending, setPending] = useState<Endpoint | null>(null);
  const [selectedWire, setSelectedWire] = useState<number | null>(null);
  const [sectionEdit, setSectionEdit] = useState<{value: string; invalid: boolean} | null>(null);
  const mountMode = useRef<HTMLButtonElement>(null);
  const wireMode = useRef<HTMLButtonElement>(null);
  const railSlots = useRef<Array<HTMLButtonElement | null>>([]);
  const focusPosition = useRef<number | undefined>(undefined);

  const cabinet = effectiveCabinet(draft.cabinet);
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

  useLayoutEffect(() => {
    const position = focusPosition.current;
    focusPosition.current = undefined;
    if (selection && position !== undefined) railSlots.current[position]?.focus();
  }, [selection]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen]);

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
    clearSelection();
    save({...draft, cabinet: nextCabinet});
    setMessage(`Gabinete cambiado a ${nextCabinet} módulos.`);
  }

  function mount(position: number) {
    if (!selectedKind) return;
    const error = positionError(selectedKind, position, moving);
    if (error) {
      setMessage(error);
      return;
    }
    const end = endPosition(selectedKind, position);
    if (moving?.position !== position) {
      editBoard({components: moving
        ? components.map(part => part.id === moving.id ? {...part, position} : part)
        : [...components, {id: Math.max(0, ...components.map(part => part.id)) + 1, kind: selectedKind, position}]});
    }
    setSelection(null);
    const label = moving ? partDisplayName(moving) : catalog[selectedKind].name;
    setMessage(`${label} en ${end === position ? `la posición ${position}` : `las posiciones ${position}–${end}`}.`);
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
    setMessage('Tramo creado.');
  }

  function chooseWire(index: number) {
    setPending(null);
    setMessage('');
    if (index !== selectedWire) setSectionEdit(null);
    setSelectedWire(index);
  }

  function editWire(changes: Partial<Pick<Segment, 'color' | 'section'>>) {
    if (!segment || (changes.color === undefined || changes.color === segment.color) &&
        (changes.section === undefined || changes.section === segment.section)) return;
    editBoard({segments: segments.map((wire, index) => index === selectedWire ? {...wire, ...changes} : wire)});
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

  function exportJson() {
    const payload = {
      schemaVersion: 1,
      name: draft.name,
      supply: draft.supply,
      cabinet,
      components,
      segments,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const slug = draft.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tablero';
    link.href = url;
    link.download = `${slug}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setMessage('Archivo JSON exportado.');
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

  const svgWidth = columns * 100;
  const svgHeight = rows === 2 ? RAIL_WIRING_HEIGHT + RAIL_STRIDE : RAIL_WIRING_HEIGHT;
  const railStyle = {
    '--rail-cols': columns,
    '--wire-height': `${svgHeight}px`,
  } as CSSProperties;

  return <div className={`studio${fullscreen ? ' studio-fullscreen' : ''}`}>
    <div className="card studio-project">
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
      <p className="studio-save" role="status">{status}</p>
    </div>

    <div className="studio-tools">
      <div role="group" aria-label="Historial del tablero">
        <button type="button" aria-disabled={history.past.length === 0} onClick={() => restoreBoard('undo')}>Deshacer</button>
        <button type="button" aria-disabled={history.future.length === 0} onClick={() => restoreBoard('redo')}>Rehacer</button>
      </div>
      <div role="group" aria-label="Archivo JSON">
        <button type="button" onClick={exportJson}>Exportar JSON</button>
        <label className="studio-file-btn">
          Importar JSON
          <input type="file" accept="application/json,.json" onChange={importJson} />
        </label>
        <button type="button" aria-pressed={fullscreen} onClick={() => setFullscreen(prev => !prev)}>
          {fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
        </button>
      </div>
      <div role="group" aria-label="Modo del tablero">
        <button type="button" aria-pressed={mode === 'montar'} ref={mountMode} onClick={() => changeMode('montar')}>Montar</button>
        <button type="button" aria-pressed={wiring} ref={wireMode} onClick={() => changeMode('conectar')}>Conectar</button>
        <button type="button" aria-pressed={mode === 'materiales'} onClick={() => changeMode('materiales')}>Materiales</button>
      </div>
    </div>

    <div className="studio-workspace">
      <section className="studio-board" aria-labelledby="studio-board-heading">
        <div className="studio-board-heading">
          <h3 id="studio-board-heading">Gabinete DIN</h3>
          <span>{occupied.size} de {cabinet} módulos ocupados</span>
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
              const end = endPosition(part.kind, part.position);
              const rail = railOf(part.position, cabinet);
              const col = colOf(part.position, cabinet);
              const style = {gridColumn: `${col} / span ${width}`, gridRow: rowOffset(rail) + (showWires ? 3 : 2)};
              if (showWires) return <div key={part.id} className="studio-part" style={style}>
                <PartDrawing kind={part.kind} />
                <span>{display}</span>
              </div>;
              return <button key={part.id} type="button" className="studio-part"
                style={style}
                aria-label={`Mover ${display}, ${width === 1 ? `posición ${part.position}` : `posiciones ${part.position}–${end}`}`}
                aria-pressed={moving?.id === part.id} onClick={event => select(moving?.id === part.id ? null : {part}, event.detail === 0)}>
                <PartDrawing kind={part.kind} />
                <span>{display}</span>
              </button>;
            })}
            {showWires && terminalsOnRail('bottom')}
            {showWires && <svg className="studio-wires" viewBox={`0 0 ${svgWidth} ${svgHeight}`} preserveAspectRatio="none" aria-hidden="true">
              {segments.map((wire, index) => {
                const route = wirePath(wire, parts, cabinet, index);
                return <g key={index} className="studio-wire" onClick={wiring ? () => chooseWire(index) : undefined}>
                  <path d={route} stroke={selectedWire === index ? '#fff' : '#a5bbc3'} strokeWidth={selectedWire === index ? 8 : 5} />
                  <path data-testid={`studio-wire-${index}`} d={route} stroke={wireColors[wire.color].stroke} strokeWidth="3" />
                  {wire.color === 'verde-amarillo' && <path d={route} stroke="#f6dd63" strokeWidth="3" strokeDasharray="5 4" />}
                  {wiring && <path className="studio-wire-target" d={route} stroke="transparent" strokeWidth="14" />}
                </g>;
              })}
            </svg>}
          </div>
        </div>
        <div className="studio-feedback">
          <p role="status">{message || (mode === 'materiales' ? '' : wiring
            ? pending ? `Primer borne: ${endpointName(pending)}. Elegí el segundo.` : 'Elegí dos bornes o seleccioná un tramo.'
            : selectedKind
            ? `${moving ? 'Mover' : 'Colocar'} ${moving ? partDisplayName(moving) : catalog[selectedKind].name}. Elegí una posición del riel.`
            : 'Elegí una pieza del catálogo para montarla o una del gabinete para moverla.')}</p>
        </div>
      </section>

      {mode === 'materiales' ? <Materials components={components} segments={segments} cabinet={cabinet} api={api} initialWorkId={initialWorkId} onOpenWork={onOpenWork} /> : wiring ? <section className="card studio-inspector" aria-labelledby="studio-wires-heading">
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
          </div>
          <div>
            <button type="button" className="studio-remove" onClick={removeWire}>Eliminar tramo</button>
            <div id="studio-section-error" className="studio-section-error" role="status">
              {sectionEdit?.invalid && 'Ingresá una sección mayor que cero.'}
            </div>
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
