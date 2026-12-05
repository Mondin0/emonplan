import {useEffect, useRef, useState, type FormEvent} from 'react';
import {formatPesoInput, pesoCents, pesos} from './money';
import type {Api, Client, Work} from './Works';
import {workStatus} from './Works';
import {buildWhatsAppMessage, buildWhatsAppUrl, isIOSDevice, normalizeWhatsAppPhone} from './whatsapp';

export type InstallerProfile = {
  business_name: string;
  phone: string;
  validity_days: number;
};

type Material = {
  id: number;
  name: string;
  category?: string;
  unit: string;
  price_cents: number;
  supplier?: string;
};

type MaterialLine = {
  id: number;
  project_id: number;
  material_id: number;
  quantity: number;
};

export type Quote = {
  id: number;
  project_id: number;
  project_name: string;
  version: number;
  labor_cents?: number;
  total_cents: number;
  client_name?: string;
  issuer_name?: string;
  issuer_phone?: string;
  validity_days?: number;
  created_at?: string;
};

type BoardPartSpec = {
  kind: string;
  name: string;
  short: string;
  width: number;
  color: string;
  price_cents: number;
};

type MountedBoardPart = BoardPartSpec & {uid: string};

const BOARD_CATALOG: BoardPartSpec[] = [
  {kind: 'dif40', name: 'Diferencial 2x40A 30mA', short: 'DIF 40A', width: 2, color: '#0e7c7b', price_cents: 4200000},
  {kind: 'tm10', name: 'Térmica 2x10A (luces)', short: 'TM 10A', width: 2, color: '#b4690e', price_cents: 1450000},
  {kind: 'tm16', name: 'Térmica 2x16A (tomas)', short: 'TM 16A', width: 2, color: '#b4690e', price_cents: 1500000},
  {kind: 'tm20', name: 'Térmica 2x20A (aire)', short: 'TM 20A', width: 2, color: '#b4690e', price_cents: 1650000},
  {kind: 'tm25', name: 'Térmica 2x25A (gral)', short: 'TM 25A', width: 2, color: '#8f3f1d', price_cents: 1800000},
  {kind: 'born', name: 'Bornera N / Tierra', short: 'N/PE', width: 1, color: '#2b6cb0', price_cents: 450000},
];

const QUICK_TITLES = ['Cambio de tablero', 'Agregar tomas', 'Instalación luces', 'Buscar fuga'];
const QUICK_LABOR = [35000, 50000, 80000, 120000];

function positiveQuantity(raw: string) {
  const normalized = raw.trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,3})?$/.test(normalized)) throw new Error('Ingresá una cantidad válida, por ejemplo 2 o 1,5.');
  const quantity = Number(normalized);
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Ingresá una cantidad mayor a cero.');
  return quantity;
}

export function JobsList({
  works,
  clients,
  quotes,
  unavailable,
  onNew,
  onOpen,
}: {
  works?: Work[];
  clients?: Client[];
  quotes?: Quote[];
  unavailable: boolean;
  onNew: () => void;
  onOpen: (work: Work, client?: Client) => void;
}) {
  const [query, setQuery] = useState('');
  const [showWiringDemos, setShowWiringDemos] = useState(false);

  const ordered = works
    ? [...works].sort((a, b) => Date.parse(b.created_at ?? '') - Date.parse(a.created_at ?? '') || b.id - a.id)
    : undefined;

  const demoCount = ordered?.filter(w => w.name.startsWith('[Demo cableado]')).length ?? 0;
  const visibleBase = ordered?.filter(w => showWiringDemos || !w.name.startsWith('[Demo cableado]'));
  const normalizedQuery = query.trim().toLowerCase();
  const visible = visibleBase?.filter(w => {
    if (!normalizedQuery) return true;
    const client = clients?.find(c => c.id === w.client_id);
    return w.name.toLowerCase().includes(normalizedQuery) || (client?.name.toLowerCase().includes(normalizedQuery) ?? false);
  });

  function latestQuoteFor(workId: number) {
    const list = quotes?.filter(q => q.project_id === workId) ?? [];
    if (!list.length) return undefined;
    return list.reduce((best, item) => (item.version > best.version ? item : best), list[0]);
  }

  return (
    <div className="guided-stack">
      <div className="guided-intro">
        <p className="screen-sub">Tocá el botón para armar un presupuesto en 4 pasos.</p>
      </div>

      <button type="button" className="btn-cta" onClick={onNew}>
        + Nuevo presupuesto
      </button>

      {visibleBase && visibleBase.length > 5 && (
        <label className="search-field">
          <span className="visually-hidden">Buscar trabajo o cliente</span>
          <input
            type="search"
            placeholder="Buscar trabajo o cliente…"
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
        </label>
      )}

      {visible === undefined ? (
        !unavailable && <p className="screen-sub">Cargando trabajos…</p>
      ) : visible.length === 0 ? (
        <div className="card">
          <p className="muted-copy" style={{margin: 0}}>
            {normalizedQuery
              ? 'No encontramos trabajos con ese nombre.'
              : 'Todavía no tenés trabajos cargados. Tocá «+ Nuevo presupuesto» para empezar.'}
          </p>
        </div>
      ) : (
        <div className="guided-stack">
          {visible.map(work => {
            const client = clients?.find(c => c.id === work.client_id);
            const latest = latestQuoteFor(work.id);
            const chipClass = work.status === 'finalizada' || latest ? 'chip chip-ok' : 'chip chip-warn';
            const chipText = work.status === 'pendiente' && latest ? 'Presupuestado' : workStatus(work.status);
            return (
              <button
                key={work.id}
                type="button"
                className="job-card"
                onClick={() => onOpen(work, client)}
              >
                <div className="job-card-top">
                  <span className="job-card-name">{work.name}</span>
                  <span className={chipClass}>{chipText}</span>
                </div>
                <div className="job-card-bottom">
                  <span>{client?.name ?? 'Cliente'}</span>
                  <span className="job-card-total">
                    {latest ? pesos.format(latest.total_cents / 100) : 'Sin cotizar'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {demoCount > 0 && (
        <button
          type="button"
          className="work-secondary"
          onClick={() => setShowWiringDemos(prev => !prev)}
        >
          {showWiringDemos ? 'Ocultar demos de cableado' : `Ver demos de cableado (${demoCount})`}
        </button>
      )}
    </div>
  );
}

export function QuoteWizard({
  api,
  clients,
  profile,
  initialWork,
  initialClient,
  onWorkCreated,
  onWorkUpdated,
  onClientUpdated,
  onBackToJobs,
  onOpenStudio,
}: {
  api: Api;
  clients?: Client[];
  profile: InstallerProfile;
  initialWork?: Work;
  initialClient?: Client;
  onWorkCreated: (work: Work, client: Client) => void;
  onWorkUpdated: (work: Work) => void;
  onClientUpdated?: (client: Client) => void;
  onBackToJobs: () => void;
  onOpenStudio?: (work: Work) => void;
}) {
  const [work, setWork] = useState<Work | undefined>(initialWork);
  const [client, setClient] = useState<Client | undefined>(initialClient);
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 'tablero'>(initialWork ? 2 : 1);

  // Step 1 state
  const [clientNameInput, setClientNameInput] = useState(initialClient?.name ?? '');
  const [clientPhoneInput, setClientPhoneInput] = useState(initialClient?.phone ?? '');
  const [selectedClientId, setSelectedClientId] = useState(initialClient ? String(initialClient.id) : '');
  const [createdClient, setCreatedClient] = useState<Client | undefined>(initialClient);
  const [workTitle, setWorkTitle] = useState(initialWork?.name ?? '');

  // Step 2 & board state
  const [catalog, setCatalog] = useState<Material[]>([]);
  const [lines, setLines] = useState<MaterialLine[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [boardParts, setBoardParts] = useState<MountedBoardPart[]>([]);
  const [pickMaterialId, setPickMaterialId] = useState('');
  const [pickQty, setPickQty] = useState('1');
  const [addingNewMaterial, setAddingNewMaterial] = useState(false);
  const [editingLine, setEditingLine] = useState<MaterialLine | null>(null);
  const [editQty, setEditQty] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [newMatName, setNewMatName] = useState('');
  const [newMatUnit, setNewMatUnit] = useState('u');
  const [newMatPrice, setNewMatPrice] = useState('');
  const [newMatSupplier, setNewMatSupplier] = useState('');
  const [newMatQty, setNewMatQty] = useState('1');
  const [createdMaterialId, setCreatedMaterialId] = useState<number | null>(null);

  // Step 3 & 4 state
  const [laborInput, setLaborInput] = useState('');
  const [activeQuoteId, setActiveQuoteId] = useState<number | null>(null);
  const [copyStatus, setCopyStatus] = useState<'copied' | 'manual' | ''>('');
  const [shareLink, setShareLink] = useState<{url: string; accessCode?: string; expiresAt?: string} | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [waStatus, setWaStatus] = useState<{url: string; blocked: boolean; customScheme?: boolean} | null>(null);
  const [waNotice, setWaNotice] = useState('');
  const [waError, setWaError] = useState('');
  const [loading, setLoading] = useState(Boolean(initialWork));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const stepHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    stepHeading.current?.focus();
  }, [step]);

  useEffect(() => {
    if (!initialClient) return;
    setClient(prev => (prev?.id === initialClient.id ? {...prev, ...initialClient} : prev ?? initialClient));
    setClientPhoneInput(prev => prev || initialClient.phone || '');
  }, [initialClient?.id, initialClient?.name, initialClient?.phone]);

  useEffect(() => {
    setShareLink(null);
    setWaStatus(null);
    setWaNotice('');
    setWaError('');
    setCopyStatus('');
  }, [activeQuoteId, step]);

  useEffect(() => {
    if (!work) return;
    const controller = new AbortController();
    void loadWorkData(work.id, controller.signal, Boolean(initialWork));
    return () => controller.abort();
  }, [work?.id]);

  async function loadWorkData(workId: number, signal?: AbortSignal, jumpToPreviewIfQuoted = false) {
    setLoading(true);
    setError('');
    try {
      const [mats, projMats, allQuotes, boardRes]: [Material[], MaterialLine[], Quote[], {parts?: BoardPartSpec[]}] = await Promise.all([
        api('materials', {signal}),
        api('project-materials', {signal}),
        api('quotations', {signal}),
        api(`projects/${workId}/board-design`, {signal}).catch(() => ({parts: []})),
      ]);
      if (signal?.aborted) return;
      const matList = Array.isArray(mats) ? mats : [];
      const workLines = (Array.isArray(projMats) ? projMats : []).filter(l => l.project_id === workId);
      const workQuotes = (Array.isArray(allQuotes) ? allQuotes : [])
        .filter(q => q.project_id === workId)
        .sort((a, b) => b.version - a.version);
      setCatalog(matList);
      setLines(workLines);
      setQuotes(workQuotes);
      if (matList.length > 0 && !pickMaterialId) setPickMaterialId(String(matList[0].id));
      const savedParts = Array.isArray(boardRes?.parts) ? boardRes.parts : [];
      setBoardParts(savedParts.map((part, i) => ({...part, uid: `${part.kind}-${i}-${Date.now()}`})));
      if (workQuotes.length > 0) {
        setActiveQuoteId(prev => prev ?? workQuotes[0].id);
        if (workQuotes[0].labor_cents !== undefined && !laborInput) {
          setLaborInput(formatPesoInput(workQuotes[0].labor_cents));
        }
        if (jumpToPreviewIfQuoted) setStep(4);
      }
    } catch {
      if (!signal?.aborted) setError('No pudimos cargar los datos del trabajo. Volvé a intentar.');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  const materialsSubtotalCents = lines.reduce((sum, line) => {
    const mat = catalog.find(m => m.id === line.material_id);
    return sum + Math.round(line.quantity * (mat?.price_cents ?? 0));
  }, 0);

  let parsedLaborCents = 0;
  try {
    parsedLaborCents = laborInput.trim() ? pesoCents(laborInput.trim()) : 0;
  } catch {
    parsedLaborCents = 0;
  }

  const usedModules = boardParts.reduce((sum, part) => sum + part.width, 0);

  async function submitStep1(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmedTitle = workTitle.trim();
    const trimmedClient = clientNameInput.trim();
    if (!trimmedClient && !selectedClientId) {
      setError('Ingresá o elegí el nombre del cliente.');
      return;
    }
    if (!trimmedTitle) {
      setError('Ingresá qué trabajo vas a hacer.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      let resolvedClient =
        (selectedClientId ? clients?.find(c => String(c.id) === selectedClientId) : undefined) ??
        (createdClient && createdClient.name.toLowerCase() === trimmedClient.toLowerCase() ? createdClient : undefined) ??
        clients?.find(c => c.name.toLowerCase() === trimmedClient.toLowerCase());

      const trimmedPhone = clientPhoneInput.trim();
      if (!resolvedClient) {
        const res = await api('clients', {
          method: 'POST',
          body: JSON.stringify(trimmedPhone ? {name: trimmedClient, phone: trimmedPhone} : {name: trimmedClient}),
        });
        resolvedClient = {id: res.id, name: trimmedClient, phone: trimmedPhone};
        setCreatedClient(resolvedClient);
        setSelectedClientId(String(res.id));
      } else if (trimmedPhone && trimmedPhone !== (resolvedClient.phone ?? '').trim()) {
        await api(`clients/${resolvedClient.id}`, {
          method: 'PUT',
          body: JSON.stringify({phone: trimmedPhone}),
        });
        resolvedClient = {...resolvedClient, phone: trimmedPhone};
        onClientUpdated?.(resolvedClient);
      }

      if (!work) {
        const created = await api('projects', {
          method: 'POST',
          body: JSON.stringify({name: trimmedTitle, client_id: resolvedClient.id}),
        });
        const newWork: Work = {
          id: created.id,
          name: trimmedTitle,
          client_id: resolvedClient.id,
          status: 'pendiente',
        };
        setWork(newWork);
        setClient(resolvedClient);
        onWorkCreated(newWork, resolvedClient);
      }
      setStep(2);
    } catch {
      setError('No pudimos guardar el trabajo. Revisá los datos y volvé a intentar.');
    } finally {
      setBusy(false);
    }
  }

  function addBoardPart(spec: BoardPartSpec) {
    if (usedModules + spec.width > 12) {
      setNotice('El tablero de 12 módulos ya está lleno.');
      return;
    }
    setNotice('');
    setBoardParts(prev => [...prev, {...spec, uid: `${spec.kind}-${Date.now()}-${Math.random()}`}]);
  }

  function removeBoardPart(uid: string) {
    setNotice('');
    setBoardParts(prev => prev.filter(p => p.uid !== uid));
  }

  async function applyBoardToBudget() {
    if (!work || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payloadParts: BoardPartSpec[] = boardParts.map(({kind, name, short, width, color, price_cents}) => ({
        kind, name, short, width, color, price_cents,
      }));
      await api(`projects/${work.id}/board-design`, {
        method: 'PUT',
        body: JSON.stringify({parts: payloadParts}),
      });

      const grouped = new Map<string, {spec: BoardPartSpec; qty: number}>();
      for (const part of payloadParts) {
        const prev = grouped.get(part.name) ?? {spec: part, qty: 0};
        prev.qty += 1;
        grouped.set(part.name, prev);
      }

      const workingCatalog = [...catalog];
      const workingLines = [...lines];

      for (const {spec, qty} of grouped.values()) {
        let mat = workingCatalog.find(m => m.name.toLowerCase() === spec.name.toLowerCase());
        if (!mat) {
          const created = await api('materials', {
            method: 'POST',
            body: JSON.stringify({
              name: spec.name,
              category: 'Tablero',
              unit: 'u',
              price_cents: spec.price_cents,
              supplier: '',
            }),
          });
          mat = {id: created.id, name: spec.name, category: 'Tablero', unit: 'u', price_cents: spec.price_cents, supplier: ''};
          workingCatalog.push(mat);
        }
        const existingLine = workingLines.find(l => l.material_id === mat!.id);
        if (existingLine) {
          await api(`project-materials/${existingLine.id}`, {
            method: 'PUT',
            body: JSON.stringify({project_id: work.id, material_id: mat.id, quantity: qty}),
          });
          existingLine.quantity = qty;
        } else {
          const added = await api('project-materials', {
            method: 'POST',
            body: JSON.stringify({project_id: work.id, material_id: mat.id, quantity: qty}),
          });
          workingLines.push({id: added.id, project_id: work.id, material_id: mat.id, quantity: qty});
        }
      }

      setCatalog(workingCatalog);
      setLines(workingLines);
      setStep(2);
      setNotice(payloadParts.length > 0 ? 'Piezas del tablero sumadas al presupuesto.' : 'Tablero actualizado.');
    } catch {
      setError('No pudimos guardar el tablero en el presupuesto. Volvé a intentar.');
    } finally {
      setBusy(false);
    }
  }

  async function addCatalogLine(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!work || busy) return;
    const matId = Number(pickMaterialId || catalog[0]?.id);
    if (!matId) {
      setError('Elegí un material o creá uno nuevo.');
      return;
    }
    let qty: number;
    try {
      qty = positiveQuantity(pickQty);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const existing = lines.find(l => l.material_id === matId);
      if (existing) {
        const nextQty = Number((existing.quantity + qty).toFixed(3));
        await api(`project-materials/${existing.id}`, {
          method: 'PUT',
          body: JSON.stringify({project_id: work.id, material_id: matId, quantity: nextQty}),
        });
        setLines(prev => prev.map(l => (l.id === existing.id ? {...l, quantity: nextQty} : l)));
      } else {
        const created = await api('project-materials', {
          method: 'POST',
          body: JSON.stringify({project_id: work.id, material_id: matId, quantity: qty}),
        });
        setLines(prev => [...prev, {id: created.id, project_id: work.id, material_id: matId, quantity: qty}]);
      }
      setPickQty('1');
    } catch {
      setError('No pudimos sumar ese material. Volvé a intentar.');
    } finally {
      setBusy(false);
    }
  }

  async function saveNewMaterial(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!work || busy) return;
    const trimmedName = newMatName.trim();
    const trimmedUnit = newMatUnit.trim();
    let priceCents: number;
    let qty: number;
    try {
      if (!trimmedName || !trimmedUnit) throw new Error('Completá nombre y unidad del material.');
      priceCents = pesoCents(newMatPrice.trim());
      qty = positiveQuantity(newMatQty);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    setBusy(true);
    setError('');
    let matId = createdMaterialId;
    try {
      if (matId === null) {
        const created = await api('materials', {
          method: 'POST',
          body: JSON.stringify({
            name: trimmedName,
            unit: trimmedUnit,
            price_cents: priceCents,
            supplier: newMatSupplier.trim(),
          }),
        });
        matId = created.id;
        setCreatedMaterialId(matId);
        setCatalog(prev => [...prev, {
          id: matId!,
          name: trimmedName,
          unit: trimmedUnit,
          price_cents: priceCents,
          supplier: newMatSupplier.trim(),
        }]);
      }
      const linked = await api('project-materials', {
        method: 'POST',
        body: JSON.stringify({project_id: work.id, material_id: matId, quantity: qty}),
      });
      setLines(prev => [...prev, {id: linked.id, project_id: work.id, material_id: matId!, quantity: qty}]);
      setNewMatName('');
      setNewMatUnit('u');
      setNewMatPrice('');
      setNewMatSupplier('');
      setNewMatQty('1');
      setCreatedMaterialId(null);
      setAddingNewMaterial(false);
    } catch {
      setError(
        matId !== null
          ? 'El material quedó guardado en Mis precios, pero falló al sumarlo al trabajo. Volvé a tocar Guardar.'
          : 'No pudimos guardar el material. Revisá los datos y volvé a intentar.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveEditedLine(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!work || !editingLine || busy) return;
    const mat = catalog.find(m => m.id === editingLine.material_id);
    let qty: number;
    let nextPriceCents: number | null = null;
    try {
      qty = positiveQuantity(editQty);
      if (mat) nextPriceCents = pesoCents(editPrice.trim());
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (mat && nextPriceCents !== null && nextPriceCents !== mat.price_cents) {
        const updatedMat = {
          name: mat.name,
          category: mat.category ?? '',
          unit: mat.unit,
          price_cents: nextPriceCents,
          supplier: mat.supplier ?? '',
        };
        await api(`materials/${mat.id}`, {
          method: 'PUT',
          body: JSON.stringify(updatedMat),
        });
        setCatalog(prev => prev.map(item => (item.id === mat.id ? {...item, price_cents: nextPriceCents!} : item)));
      }
      if (qty !== editingLine.quantity) {
        await api(`project-materials/${editingLine.id}`, {
          method: 'PUT',
          body: JSON.stringify({project_id: work.id, material_id: editingLine.material_id, quantity: qty}),
        });
        setLines(prev => prev.map(l => (l.id === editingLine.id ? {...l, quantity: qty} : l)));
      }
      setEditingLine(null);
    } catch {
      setError('No pudimos actualizar el material.');
    } finally {
      setBusy(false);
    }
  }

  async function removeLine(line: MaterialLine) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api(`project-materials/${line.id}`, {method: 'DELETE'});
      setLines(prev => prev.filter(item => item.id !== line.id));
    } catch {
      setError('No pudimos quitar el material del trabajo.');
    } finally {
      setBusy(false);
    }
  }

  async function generateQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!work || busy) return;
    let laborCents: number;
    try {
      laborCents = laborInput.trim() ? pesoCents(laborInput.trim()) : 0;
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    if (laborCents === 0 && lines.length === 0) {
      setError('Ingresá un importe de mano de obra o agregá al menos un material.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    setCopyStatus('');
    try {
      const {id} = await api('quotations', {
        method: 'POST',
        body: JSON.stringify({project_id: work.id, labor_cents: laborCents}),
      });
      setActiveQuoteId(id);
      const fallbackQuote: Quote = {
        id,
        project_id: work.id,
        project_name: work.name,
        version: (quotes[0]?.version ?? 0) + 1,
        labor_cents: laborCents,
        total_cents: materialsSubtotalCents + laborCents,
        client_name: client?.name,
        issuer_name: profile.business_name,
        issuer_phone: profile.phone,
        validity_days: profile.validity_days,
      };
      try {
        const allQuotes: Quote[] = await api('quotations');
        const workQuotes = (Array.isArray(allQuotes) ? allQuotes : [])
          .filter(q => q.project_id === work.id)
          .sort((a, b) => b.version - a.version);
        setQuotes(workQuotes.some(q => q.id === id) ? workQuotes : [fallbackQuote, ...workQuotes]);
      } catch {
        setQuotes(prev => [fallbackQuote, ...prev]);
      }
      setStep(4);
    } catch {
      setError('No pudimos generar el presupuesto. Revisá los datos y volvé a intentar.');
    } finally {
      setBusy(false);
    }
  }

  async function updateWorkStatus(nextStatus: string) {
    if (!work || busy) return;
    setBusy(true);
    setError('');
    try {
      await api(`projects/${work.id}`, {method: 'PUT', body: JSON.stringify({status: nextStatus})});
      const updated = {...work, status: nextStatus};
      setWork(updated);
      onWorkUpdated(updated);
      setNotice(`Estado actualizado a ${workStatus(nextStatus)}.`);
    } catch {
      setError('No pudimos cambiar el estado del trabajo.');
    } finally {
      setBusy(false);
    }
  }

  const activeQuote = quotes.find(q => q.id === activeQuoteId) ?? quotes[0];
  const displayClientName = activeQuote?.client_name || client?.name || clientNameInput || 'Cliente';
  const issuerName = (activeQuote?.issuer_name || profile.business_name || '').trim();
  const issuerPhone = (activeQuote?.issuer_phone || profile.phone || '').trim();
  const buildQuoteMessage = (pdfUrl?: string, accessCode?: string) =>
    activeQuote
      ? buildWhatsAppMessage({
          clientName: displayClientName,
          projectName: activeQuote.project_name,
          totalCents: activeQuote.total_cents,
          issuerName,
          issuerPhone,
          pdfUrl,
          accessCode,
        })
      : '';
  const whatsappMessage = buildQuoteMessage(shareLink?.url, shareLink?.accessCode);

  async function ensureShareLink() {
    if (!activeQuote) return null;
    if (shareLink) return shareLink;
    const res = await api(`quotations/${activeQuote.id}/share-link`, {method: 'POST'});
    const url = (res?.url && String(res.url).trim()) || `${window.location.origin}${String(res?.path ?? '')}`;
    const next = {
      url,
      accessCode: typeof res?.access_code === 'string' ? res.access_code : undefined,
      expiresAt: typeof res?.expires_at === 'string' ? res.expires_at : undefined,
    };
    setShareLink(next);
    return next;
  }

  async function sendWhatsApp() {
    if (!activeQuote || shareBusy) return;
    const normalized = normalizeWhatsAppPhone(clientPhoneInput);
    if (!normalized.ok) {
      setWaError(normalized.error);
      setWaStatus(null);
      setWaNotice('');
      return;
    }
    setWaError('');
    setWaNotice('');

    let activeLink = shareLink;
    if (!activeLink) {
      setShareBusy(true);
      try {
        activeLink = await ensureShareLink();
      } catch {
        setWaError('No pudimos generar el enlace temporal al PDF. Volvé a intentar.');
        return;
      } finally {
        setShareBusy(false);
      }
    }
    if (!activeLink) return;

    const message = buildQuoteMessage(activeLink.url, activeLink.accessCode);
    const url = buildWhatsAppUrl(message, normalized.digits, {ios: isIOSDevice()});
    if (url.startsWith('whatsapp://')) {
      window.location.assign(url);
      setWaStatus({url, blocked: false, customScheme: true});
    } else {
      const opened = window.open(url, '_blank', 'noopener,noreferrer');
      setWaStatus({url, blocked: !opened});
    }

    const trimmedPhone = clientPhoneInput.trim();
    if (client && trimmedPhone !== (client.phone ?? '').trim()) {
      const updatedClient = {...client, phone: trimmedPhone};
      setClient(updatedClient);
      onClientUpdated?.(updatedClient);
      void api(`clients/${client.id}`, {
        method: 'PUT',
        body: JSON.stringify({phone: trimmedPhone}),
      }).catch(() => {});
    }
  }

  async function revokeShareLink() {
    if (!activeQuote || shareBusy) return;
    setShareBusy(true);
    setWaError('');
    try {
      await api(`quotations/${activeQuote.id}/share-links`, {method: 'DELETE'});
      setShareLink(null);
      setWaStatus(null);
      setCopyStatus('');
      setWaNotice('Enlace revocado. El link anterior dejó de funcionar.');
    } catch {
      setWaError('No pudimos revocar el enlace. Volvé a intentar.');
    } finally {
      setShareBusy(false);
    }
  }

  async function copyWhatsApp() {
    if (!whatsappMessage) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(whatsappMessage);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('manual');
    }
  }

  const numericStep = step === 'tablero' ? 2 : step;

  function goBack() {
    setError('');
    setNotice('');
    if (step === 'tablero') { setStep(2); return; }
    if (step === 1) { onBackToJobs(); return; }
    if (step === 2 && work && initialWork) { onBackToJobs(); return; }
    if (step === 4 && quotes.length > 0 && initialWork) { onBackToJobs(); return; }
    setStep((step - 1) as 1 | 2 | 3);
  }

  const zeroPriceLines = lines.filter(line => (catalog.find(m => m.id === line.material_id)?.price_cents ?? 0) === 0);
  const zeroPriceBanner = zeroPriceLines.length > 0
    ? `Tenés ${zeroPriceLines.length} ${zeroPriceLines.length === 1 ? 'material sin precio ($0)' : 'materiales sin precio ($0)'}. Cargá sus valores en Mis precios antes de enviar el presupuesto.`
    : '';

  return (
    <div className="guided-stack">
      <div className="wizard-bar">
        <button type="button" className="work-secondary btn-compact" onClick={goBack}>
          ← Atrás
        </button>
        <div className="stepper" aria-label={`Paso ${numericStep} de 4`}>
          {[1, 2, 3, 4].map(n => (
            <div key={n} className={`step-bar ${n <= numericStep ? 'done' : ''}`} />
          ))}
        </div>
      </div>

      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="notice-pill">{notice}</p>}

      {loading && <p className="screen-sub">Cargando trabajo…</p>}

      {!loading && step === 1 && (
        <form className="guided-stack" onSubmit={submitStep1} noValidate>
          <div>
            <p className="step-label">Paso 1 de 4</p>
            <h3 ref={stepHeading} tabIndex={-1} className="wizard-title">¿Para quién es el trabajo?</h3>
            <p className="screen-sub">Dos datos cortos para identificar el presupuesto.</p>
          </div>

          <div className="card work-form">
            {clients && clients.length > 0 && (
              <>
                <label htmlFor="wizard-existing-client">Elegir cliente guardado (opcional)</label>
                <select
                  id="wizard-existing-client"
                  value={selectedClientId}
                  disabled={busy}
                  onChange={event => {
                    const id = event.target.value;
                    setSelectedClientId(id);
                    const found = clients.find(c => String(c.id) === id);
                    if (found) {
                      setClientNameInput(found.name);
                      setClientPhoneInput(found.phone ?? '');
                    } else {
                      setClientPhoneInput('');
                    }
                  }}
                >
                  <option value="">Nuevo cliente…</option>
                  {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </>
            )}

            <label htmlFor="wizard-client-name">Nombre del cliente</label>
            <input
              id="wizard-client-name"
              type="text"
              placeholder="Ej. Martín"
              required
              readOnly={busy}
              value={clientNameInput}
              onChange={event => {
                setClientNameInput(event.target.value);
                setSelectedClientId('');
              }}
            />

            <label htmlFor="wizard-client-phone">WhatsApp / teléfono del cliente (opcional)</label>
            <input
              id="wizard-client-phone"
              type="tel"
              placeholder="Ej. 11 5555-1234"
              readOnly={busy}
              value={clientPhoneInput}
              onChange={event => setClientPhoneInput(event.target.value)}
            />

            <label htmlFor="wizard-work-title">¿Qué trabajo vas a hacer?</label>
            <input
              id="wizard-work-title"
              type="text"
              placeholder="Ej. Cambio de tablero cocina"
              required
              readOnly={busy}
              value={workTitle}
              onChange={event => setWorkTitle(event.target.value)}
            />

            <div className="quick-chips">
              {QUICK_TITLES.map(title => (
                <button
                  key={title}
                  type="button"
                  className="quick-chip"
                  onClick={() => setWorkTitle(title)}
                >
                  {title}
                </button>
              ))}
            </div>
          </div>

          <button type="submit" className="btn-cta" disabled={busy}>
            Siguiente
          </button>
        </form>
      )}

      {!loading && step === 'tablero' && (
        <div className="guided-stack">
          <div>
            <p className="step-label">Paso 2 · Tablero visual</p>
            <h3 ref={stepHeading} tabIndex={-1} className="wizard-title">Tocá las piezas para armarlo</h3>
            <p className="screen-sub">Se colocan solas en el riel. Tocá una pieza montada para sacarla.</p>
          </div>

          <div className="din-box">
            <div className="din-header">
              <strong>Gabinete 12 módulos</strong>
              <span>{usedModules} / 12 módulos</span>
            </div>
            <div className="din-rail" aria-label="Riel DIN del tablero">
              {boardParts.length === 0 ? (
                <div className="din-empty">Todavía vacío · Tocá abajo para agregar térmicas o diferencial</div>
              ) : (
                boardParts.map(part => (
                  <button
                    key={part.uid}
                    type="button"
                    className={`din-mod din-w${part.width}`}
                    aria-label={`Quitar ${part.name}`}
                    onClick={() => removeBoardPart(part.uid)}
                  >
                    <span className="din-bar" style={{background: part.color}} />
                    <strong>{part.short}</strong>
                    <span className="din-switch" />
                    <small>Quitar</small>
                  </button>
                ))
              )}
            </div>
            <p className="din-hint">Al confirmar se guardan en esta obra y se suman directo a tu presupuesto.</p>
          </div>

          <div className="part-grid">
            {BOARD_CATALOG.map(spec => (
              <button
                key={spec.kind}
                type="button"
                className="part-btn"
                disabled={busy}
                onClick={() => addBoardPart(spec)}
              >
                <strong>+ {spec.name}</strong>
                <span>{spec.width} {spec.width === 1 ? 'módulo' : 'módulos'} · {pesos.format(spec.price_cents / 100)}</span>
              </button>
            ))}
          </div>

          <button type="button" className="btn-cta" disabled={busy} onClick={() => void applyBoardToBudget()}>
            Sumar {boardParts.length} {boardParts.length === 1 ? 'pieza' : 'piezas'} al presupuesto
          </button>
        </div>
      )}

      {!loading && step === 2 && work && (
        <div className="guided-stack">
          <div>
            <p className="step-label">Paso 2 de 4 · {work.name}</p>
            <h3 ref={stepHeading} tabIndex={-1} className="wizard-title">¿Qué materiales lleva?</h3>
            <p className="screen-sub">Podés armar el tablero visual o sumar materiales sueltos. Si es solo mano de obra, tocá Siguiente.</p>
          </div>

          <button type="button" className="btn-soft" disabled={busy} onClick={() => setStep('tablero')}>
            ⚡ Armar tablero visual {boardParts.length > 0 ? `(${boardParts.length} piezas)` : '(opcional)'}
          </button>

          {onOpenStudio && (
            <button type="button" className="work-secondary" disabled={busy} onClick={() => onOpenStudio(work)}>
              Abrir Studio avanzado (18/24 mód. y cableado)
            </button>
          )}

          <section className="card guided-stack">
            {catalog.length > 0 && !addingNewMaterial && (
              <form className="picker-form" onSubmit={addCatalogLine} noValidate>
                <label htmlFor="wizard-pick-material">Agregar desde Mis precios</label>
                <div className="picker-row">
                  <select
                    id="wizard-pick-material"
                    value={pickMaterialId || String(catalog[0].id)}
                    disabled={busy}
                    onChange={event => setPickMaterialId(event.target.value)}
                  >
                    {catalog.map(mat => (
                      <option key={mat.id} value={mat.id}>
                        {mat.name} ({pesos.format(mat.price_cents / 100)} / {mat.unit})
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label="Cantidad a sumar"
                    className="qty-input"
                    inputMode="decimal"
                    value={pickQty}
                    disabled={busy}
                    onChange={event => setPickQty(event.target.value)}
                  />
                  <button type="submit" className="btn-compact" disabled={busy}>+ Sumar</button>
                </div>
              </form>
            )}

            {!addingNewMaterial ? (
              <button
                type="button"
                className="work-secondary"
                disabled={busy}
                onClick={() => { setError(''); setAddingNewMaterial(true); }}
              >
                + Cargar material nuevo
              </button>
            ) : (
              <form className="work-form work-inline-form" onSubmit={saveNewMaterial} noValidate>
                <h4>Nuevo material</h4>
                <label htmlFor="wizard-mat-name">Nombre del material</label>
                <input id="wizard-mat-name" required readOnly={busy} value={newMatName} onChange={e => setNewMatName(e.target.value)} />
                <label htmlFor="wizard-mat-unit">Unidad</label>
                <input id="wizard-mat-unit" required readOnly={busy} placeholder="Ej. m, u" value={newMatUnit} onChange={e => setNewMatUnit(e.target.value)} />
                <label htmlFor="wizard-mat-price">Precio por unidad (pesos)</label>
                <input id="wizard-mat-price" inputMode="decimal" required readOnly={busy} placeholder="Ej. 850,00" value={newMatPrice} onChange={e => setNewMatPrice(e.target.value)} />
                <label htmlFor="wizard-mat-supplier">Proveedor (opcional)</label>
                <input id="wizard-mat-supplier" readOnly={busy} value={newMatSupplier} onChange={e => setNewMatSupplier(e.target.value)} />
                <label htmlFor="wizard-mat-qty">Cantidad</label>
                <input id="wizard-mat-qty" inputMode="decimal" required readOnly={busy} value={newMatQty} onChange={e => setNewMatQty(e.target.value)} />
                <div className="work-actions">
                  <button type="submit" disabled={busy}>Guardar material</button>
                  <button type="button" className="work-secondary" disabled={busy} onClick={() => { setAddingNewMaterial(false); setCreatedMaterialId(null); }}>
                    Cancelar
                  </button>
                </div>
              </form>
            )}

            {lines.length === 0 ? (
              <p className="muted-copy" style={{margin: 0}}>Todavía no agregaste materiales.</p>
            ) : (
              <>
                {zeroPriceBanner && <p role="status" className="error">{zeroPriceBanner}</p>}
                <ul className="directory-list">
                  {lines.map(line => {
                    const mat = catalog.find(m => m.id === line.material_id);
                    const lineCents = Math.round(line.quantity * (mat?.price_cents ?? 0));
                    return (
                      <li key={line.id} className="directory-card">
                        <div className="directory-main">
                          <strong>{mat?.name ?? 'Material'}</strong>
                          <p className="directory-meta">
                            {line.quantity} {mat?.unit ?? 'u'} · {pesos.format(lineCents / 100)}
                            {(mat?.price_cents ?? 0) === 0 ? ' · Sin precio ($0)' : ''}
                            {mat?.supplier ? ` · ${mat.supplier}` : ''}
                          </p>
                        </div>
                        {editingLine?.id === line.id ? (
                          <form className="work-actions" onSubmit={saveEditedLine} noValidate>
                            <input
                              aria-label={`Cantidad de ${mat?.name ?? 'material'}`}
                              className="qty-input"
                              inputMode="decimal"
                              value={editQty}
                              onChange={e => setEditQty(e.target.value)}
                            />
                            {mat && (
                              <input
                                aria-label={`Precio unitario de ${mat.name} (pesos)`}
                                className="qty-input"
                                inputMode="decimal"
                                placeholder="Precio ($)"
                                value={editPrice}
                                onChange={e => setEditPrice(e.target.value)}
                              />
                            )}
                            <button type="submit" className="btn-compact" disabled={busy}>Guardar</button>
                            <button type="button" className="work-secondary btn-compact" onClick={() => setEditingLine(null)}>Cancelar</button>
                          </form>
                        ) : (
                          <div className="work-actions">
                            <button
                              type="button"
                              className="work-secondary btn-compact"
                              aria-label={`Editar cantidad de ${mat?.name ?? 'material'}`}
                              disabled={busy}
                              onClick={() => {
                                setEditingLine(line);
                                setEditQty(String(line.quantity));
                                setEditPrice(formatPesoInput(mat?.price_cents ?? 0));
                              }}
                            >
                              {(mat?.price_cents ?? 0) === 0 ? 'Poner precio' : 'Editar'}
                            </button>
                            <button
                              type="button"
                              className="work-secondary btn-compact"
                              aria-label={`Quitar ${mat?.name ?? 'material'}`}
                              disabled={busy}
                              onClick={() => void removeLine(line)}
                            >
                              Quitar
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <div className="subtotal-row">
                  <span>Subtotal materiales</span>
                  <strong>{pesos.format(materialsSubtotalCents / 100)}</strong>
                </div>
              </>
            )}
          </section>

          <button type="button" className="btn-cta" disabled={busy} onClick={() => { setError(''); setNotice(''); setStep(3); }}>
            Siguiente: Mano de obra
          </button>
        </div>
      )}

      {!loading && step === 3 && work && (
        <form className="guided-stack" onSubmit={generateQuote} noValidate>
          <div>
            <p className="step-label">Paso 3 de 4 · {work.name}</p>
            <h3 ref={stepHeading} tabIndex={-1} className="wizard-title">¿Cuánto cobrás de mano de obra?</h3>
            <p className="screen-sub">Ingresá tu valor en pesos. Abajo ves el total final al instante.</p>
          </div>

          <div className="card work-form">
            <label htmlFor="wizard-labor">Mano de obra (pesos)</label>
            <input
              id="wizard-labor"
              inputMode="decimal"
              placeholder="Ej. 65.000"
              readOnly={busy}
              value={laborInput}
              onChange={event => { setError(''); setLaborInput(event.target.value); }}
            />
            <div className="quick-chips">
              {QUICK_LABOR.map(amount => (
                <button
                  key={amount}
                  type="button"
                  className="quick-chip"
                  onClick={() => setLaborInput(formatPesoInput(amount * 100))}
                >
                  {pesos.format(amount)}
                </button>
              ))}
            </div>
          </div>

          {zeroPriceBanner && <p role="status" className="error">{zeroPriceBanner}</p>}

          <div className="total-banner">
            <div className="total-line"><span>Materiales</span><span>{pesos.format(materialsSubtotalCents / 100)}</span></div>
            <div className="total-line"><span>Mano de obra</span><span>{pesos.format(parsedLaborCents / 100)}</span></div>
            <div className="total-big"><span>Total</span><span>{pesos.format((materialsSubtotalCents + parsedLaborCents) / 100)}</span></div>
          </div>

          <button type="submit" className="btn-cta" disabled={busy}>
            Generar presupuesto
          </button>
        </form>
      )}

      {!loading && step === 4 && work && activeQuote && (
        <div className="guided-stack">
          <div>
            <p className="step-label">Paso 4 de 4 · Listo</p>
            <h3 ref={stepHeading} tabIndex={-1} className="wizard-title">Así lo recibe {displayClientName}</h3>
          </div>

          <div className="quote-paper">
            <div className="quote-head">
              <div>
                <strong>{activeQuote.issuer_name || profile.business_name || 'Cuenta Propia'}</strong>
                {(activeQuote.issuer_phone || profile.phone) && (
                  <small>Tel: {activeQuote.issuer_phone || profile.phone}</small>
                )}
              </div>
              <div style={{textAlign: 'right'}}>
                <strong>PRESUPUESTO</strong>
                <small>Versión {activeQuote.version}</small>
              </div>
            </div>

            <p className="quote-meta-line"><strong>Cliente:</strong> {displayClientName}</p>
            <p className="quote-meta-line"><strong>Trabajo:</strong> {activeQuote.project_name}</p>

            <table className="quote-table">
              <thead>
                <tr><th>Detalle</th><th>Cant.</th><th>Subtotal</th></tr>
              </thead>
              <tbody>
                {lines.map(line => {
                  const mat = catalog.find(m => m.id === line.material_id);
                  const lineCents = Math.round(line.quantity * (mat?.price_cents ?? 0));
                  return (
                    <tr key={line.id}>
                      <td>{mat?.name ?? 'Material'}</td>
                      <td>{line.quantity} {mat?.unit ?? 'u'}</td>
                      <td>{pesos.format(lineCents / 100)}</td>
                    </tr>
                  );
                })}
                <tr>
                  <td><strong>Mano de obra</strong></td>
                  <td>1</td>
                  <td><strong>{pesos.format((activeQuote.labor_cents ?? parsedLaborCents) / 100)}</strong></td>
                </tr>
              </tbody>
            </table>

            <div className="quote-total-row">
              <span>TOTAL</span>
              <span>{pesos.format(activeQuote.total_cents / 100)}</span>
            </div>
            <p className="quote-foot">
              Presupuesto válido por {activeQuote.validity_days ?? profile.validity_days ?? 15} días. Los precios de materiales pueden variar sin previo aviso.
            </p>
          </div>

          <div className="guided-stack">
            <div className="card work-form">
              <label htmlFor="wizard-wa-phone">WhatsApp del cliente (opcional)</label>
              <input
                id="wizard-wa-phone"
                type="tel"
                placeholder="Ej. 11 5555-1234"
                aria-describedby="wizard-wa-phone-help"
                value={clientPhoneInput}
                onChange={event => {
                  setClientPhoneInput(event.target.value);
                  setWaError('');
                }}
              />
              <p id="wizard-wa-phone-help" className="muted-copy" style={{margin: 0}}>
                Si lo dejás vacío, elegís el contacto al abrir WhatsApp.
              </p>
              {waError && <p role="alert" className="error">{waError}</p>}
            </div>

            <button type="button" className="btn-wa" disabled={shareBusy} onClick={() => void sendWhatsApp()}>
              {shareBusy ? 'Generando enlace…' : 'Enviar por WhatsApp'}
            </button>

            {waStatus && (
              <div role="status" className="notice-pill">
                {waStatus.blocked ? (
                  <>
                    Generamos el link temporal del presupuesto. Si WhatsApp no se abrió automáticamente,{' '}
                    <a href={waStatus.url} target="_blank" rel="noopener noreferrer">abrí WhatsApp acá</a>.
                  </>
                ) : waStatus.customScheme ? (
                  <>
                    Abrimos WhatsApp con el mensaje y el link temporal del presupuesto. Si no se abrió,{' '}
                    <a href={waStatus.url}>abrí WhatsApp acá</a>.
                  </>
                ) : (
                  'Abrimos WhatsApp con el mensaje y el link temporal del presupuesto.'
                )}
              </div>
            )}

            {waNotice && <p role="status" className="notice-pill">{waNotice}</p>}

            {shareLink && (
              <div className="card work-form">
                <strong>Enlace temporal del presupuesto activo</strong>
                <p className="muted-copy" style={{margin: 0, overflowWrap: 'anywhere'}}>
                  <a href={shareLink.url} target="_blank" rel="noopener noreferrer">{shareLink.url}</a>
                </p>
                {shareLink.accessCode && (
                  <p style={{margin: 0}}>
                    Código de validación: <span className="share-code-badge">{shareLink.accessCode}</span>
                  </p>
                )}
                {shareLink.expiresAt && (
                  <p className="muted-copy" style={{margin: 0}}>
                    Válido hasta {new Date(shareLink.expiresAt).toLocaleDateString('es-AR')}.
                  </p>
                )}
                <div className="work-actions">
                  <button type="button" className="work-secondary btn-compact" disabled={shareBusy} onClick={() => void revokeShareLink()}>
                    Revocar enlace
                  </button>
                </div>
              </div>
            )}

            <div className="row-2">
              <a
                className="work-download btn-full"
                href={`/api/quotations/${activeQuote.id}/pdf`}
                download
              >
                Descargar PDF
              </a>
              <button type="button" className="work-secondary" onClick={() => setStep(2)}>
                Editar ítems
              </button>
            </div>

            <button type="button" className="work-secondary" disabled={shareBusy} onClick={() => void copyWhatsApp()}>
              Copiar mensaje para WhatsApp
            </button>
            {copyStatus === 'copied' && (
              <p role="status" className="notice-pill">Mensaje copiado. Pegalo en WhatsApp para compartir el presupuesto.</p>
            )}
            {copyStatus === 'manual' && (
              <div className="card work-form">
                <p role="status">Seleccioná el mensaje y copialo manualmente.</p>
                <label htmlFor="wizard-wa-text">Mensaje para WhatsApp</label>
                <textarea id="wizard-wa-text" readOnly rows={3} value={whatsappMessage} />
              </div>
            )}

            <button type="button" className="btn-soft" onClick={onBackToJobs}>
              Volver a Trabajos
            </button>
          </div>

          <section className="card work-form">
            <label htmlFor="wizard-work-status">Estado del trabajo</label>
            <select
              id="wizard-work-status"
              value={work.status}
              disabled={busy}
              onChange={event => void updateWorkStatus(event.target.value)}
            >
              <option value="pendiente">Pendiente</option>
              <option value="en ejecución">En ejecución</option>
              <option value="finalizada">Finalizada</option>
            </select>
          </section>

          {quotes.length > 1 && (
            <section className="card">
              <h4>Versiones guardadas</h4>
              <ul className="directory-list">
                {quotes.map(q => (
                  <li key={q.id} className="directory-card">
                    <div className="directory-main">
                      <strong>Versión {q.version}</strong>
                      <p className="directory-price">{pesos.format(q.total_cents / 100)}</p>
                    </div>
                    <button
                      type="button"
                      className="work-secondary btn-compact"
                      onClick={() => { setActiveQuoteId(q.id); setCopyStatus(''); }}
                    >
                      Ver versión {q.version}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
