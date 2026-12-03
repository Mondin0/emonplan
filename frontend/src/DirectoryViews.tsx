import {useEffect, useRef, useState, type FormEvent} from 'react';
import {formatPesoInput, pesoCents, pesos} from './money';
import type {Api} from './Works';

export type CatalogMaterial = {
  id: number;
  name: string;
  category?: string;
  unit: string;
  price_cents: number;
  supplier?: string;
};

export type DirectoryClient = {
  id: number;
  name: string;
  email?: string;
  phone?: string;
  address?: string;
};

export function MaterialsView({api}: {api: Api}) {
  const [items, setItems] = useState<CatalogMaterial[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [mode, setMode] = useState<'add' | CatalogMaterial | null>(null);
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [price, setPrice] = useState('');
  const [supplier, setSupplier] = useState('');
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [api]);

  useEffect(() => {
    if (mode !== null) nameInput.current?.focus();
  }, [mode]);

  async function load(signal?: AbortSignal) {
    setLoading(true);
    setLoadError(false);
    try {
      const data = await api('materials', {signal});
      if (!signal?.aborted) setItems(Array.isArray(data) ? data : []);
    } catch {
      if (!signal?.aborted) setLoadError(true);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  function openAdd() {
    setName('');
    setUnit('');
    setPrice('');
    setSupplier('');
    setCategory('');
    setError('');
    setMode('add');
  }

  function openEdit(item: CatalogMaterial) {
    setName(item.name);
    setUnit(item.unit);
    setPrice(formatPesoInput(item.price_cents));
    setSupplier(item.supplier ?? '');
    setCategory(item.category ?? '');
    setError('');
    setMode(item);
  }

  function closeForm() {
    setMode(null);
    setError('');
    addButton.current?.focus();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || mode === null) return;
    const trimmedName = name.trim();
    const trimmedUnit = unit.trim();
    const trimmedPrice = price.trim();
    if (!trimmedName || !trimmedUnit || !trimmedPrice) {
      setError('Completá nombre, unidad y precio en pesos.');
      return;
    }
    let priceCents: number;
    try {
      priceCents = pesoCents(trimmedPrice);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = {
        name: trimmedName,
        category: category.trim(),
        unit: trimmedUnit,
        price_cents: priceCents,
        supplier: supplier.trim(),
      };
      if (mode === 'add') {
        await api('materials', {method: 'POST', body: JSON.stringify(body)});
      } else {
        await api(`materials/${mode.id}`, {method: 'PUT', body: JSON.stringify(body)});
      }
      setMode(null);
      await load();
      addButton.current?.focus();
    } catch {
      setError('No pudimos guardar el material. Revisá los datos y volvé a intentar.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: CatalogMaterial) {
    if (busy || !window.confirm(`¿Eliminar ${item.name}?`)) return;
    setBusy(true);
    setError('');
    try {
      await api(`materials/${item.id}`, {method: 'DELETE'});
      setItems(current => current.filter(row => row.id !== item.id));
    } catch {
      setError('No pudimos eliminar el material. Puede estar usado en una obra.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="work-panel">
      <section className="card">
        <div className="work-actions work-list-heading">
          <h3>Lista de materiales</h3>
          {mode === null && (
            <button ref={addButton} type="button" onClick={openAdd}>
              Agregar material
            </button>
          )}
        </div>
        <p className="muted-copy">Guardá tus materiales con su precio en pesos para usarlos en cualquier presupuesto.</p>

        {error && <p role="alert" className="error">{error}</p>}

        {mode !== null && (
          <form className="work-form work-inline-form" onSubmit={save} noValidate>
            <h4>{mode === 'add' ? 'Nuevo material' : `Editar ${mode.name}`}</h4>
            <label htmlFor="material-name">Nombre del material</label>
            <input
              id="material-name"
              ref={nameInput}
              required
              readOnly={busy}
              value={name}
              onChange={event => setName(event.target.value)}
            />
            <label htmlFor="material-unit">Unidad</label>
            <input
              id="material-unit"
              required
              readOnly={busy}
              placeholder="Ej. m, u, rollo"
              value={unit}
              onChange={event => setUnit(event.target.value)}
            />
            <label htmlFor="material-price">Precio por unidad (pesos)</label>
            <input
              id="material-price"
              inputMode="decimal"
              required
              readOnly={busy}
              placeholder="Ej. 1.250,50"
              value={price}
              onChange={event => setPrice(event.target.value)}
            />
            <label htmlFor="material-supplier">Proveedor (opcional)</label>
            <input
              id="material-supplier"
              readOnly={busy}
              value={supplier}
              onChange={event => setSupplier(event.target.value)}
            />
            <label htmlFor="material-category">Categoría (opcional)</label>
            <input
              id="material-category"
              readOnly={busy}
              placeholder="Ej. Cables, Protecciones"
              value={category}
              onChange={event => setCategory(event.target.value)}
            />
            <div className="work-actions">
              <button type="submit" disabled={busy}>
                {mode === 'add' ? 'Guardar material' : 'Guardar cambios'}
              </button>
              <button type="button" className="work-secondary" disabled={busy} onClick={closeForm}>
                Cancelar
              </button>
            </div>
          </form>
        )}

        {loading && <p>Cargando materiales…</p>}
        {loadError && (
          <div className="work-actions">
            <p role="alert" className="error">No pudimos cargar tus precios.</p>
            <button type="button" onClick={() => void load()}>Volver a intentar</button>
          </div>
        )}
        {!loading && !loadError && items.length === 0 && (
          <p>Todavía no cargaste materiales. Tocá «Agregar material» para empezar.</p>
        )}
        {!loading && !loadError && items.length > 0 && (
          <ul className="directory-list">
            {items.map(item => (
              <li key={item.id} className="directory-card">
                <div className="directory-main">
                  <strong>{item.name}</strong>
                  <p className="directory-price">
                    {pesos.format(item.price_cents / 100)} / {item.unit}
                  </p>
                  {(item.supplier || item.category) && (
                    <p className="directory-meta">
                      {[item.supplier, item.category].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
                <div className="work-actions">
                  <button
                    type="button"
                    className="work-secondary"
                    aria-label={`Editar ${item.name}`}
                    disabled={busy}
                    onClick={() => openEdit(item)}
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    className="work-secondary"
                    aria-label={`Eliminar ${item.name}`}
                    disabled={busy}
                    onClick={() => void remove(item)}
                  >
                    Eliminar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function ClientsView({api, onBack}: {api: Api; onBack: () => void}) {
  const [clients, setClients] = useState<DirectoryClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [mode, setMode] = useState<'add' | DirectoryClient | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [api]);

  useEffect(() => {
    if (mode !== null) nameInput.current?.focus();
  }, [mode]);

  async function load(signal?: AbortSignal) {
    setLoading(true);
    setLoadError(false);
    try {
      const data = await api('clients', {signal});
      if (!signal?.aborted) setClients(Array.isArray(data) ? data : []);
    } catch {
      if (!signal?.aborted) setLoadError(true);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  function openAdd() {
    setName('');
    setPhone('');
    setEmail('');
    setAddress('');
    setError('');
    setMode('add');
  }

  function openEdit(client: DirectoryClient) {
    setName(client.name);
    setPhone(client.phone ?? '');
    setEmail(client.email ?? '');
    setAddress(client.address ?? '');
    setError('');
    setMode(client);
  }

  function closeForm() {
    setMode(null);
    setError('');
    addButton.current?.focus();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || mode === null) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Ingresá el nombre del cliente.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = {
        name: trimmedName,
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
      };
      if (mode === 'add') {
        await api('clients', {method: 'POST', body: JSON.stringify(body)});
      } else {
        await api(`clients/${mode.id}`, {method: 'PUT', body: JSON.stringify(body)});
      }
      setMode(null);
      await load();
      addButton.current?.focus();
    } catch {
      setError('No pudimos guardar el cliente. Revisá los datos y volvé a intentar.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(client: DirectoryClient) {
    if (busy || !window.confirm(`¿Eliminar a ${client.name}?`)) return;
    setBusy(true);
    setError('');
    try {
      await api(`clients/${client.id}`, {method: 'DELETE'});
      setClients(current => current.filter(row => row.id !== client.id));
    } catch {
      setError('No pudimos eliminar el cliente. Puede tener obras asociadas.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="work-panel">
      <section className="card">
        <div className="work-actions work-list-heading">
          <button type="button" className="work-secondary btn-compact" onClick={onBack}>
            ← Volver a Modo avanzado
          </button>
          {mode === null && (
            <button ref={addButton} type="button" onClick={openAdd}>
              Agregar cliente
            </button>
          )}
        </div>

        {error && <p role="alert" className="error">{error}</p>}

        {mode !== null && (
          <form className="work-form work-inline-form" onSubmit={save} noValidate>
            <h4>{mode === 'add' ? 'Nuevo cliente' : `Editar ${mode.name}`}</h4>
            <label htmlFor="client-name">Nombre</label>
            <input
              id="client-name"
              ref={nameInput}
              required
              readOnly={busy}
              value={name}
              onChange={event => setName(event.target.value)}
            />
            <label htmlFor="client-phone">Teléfono</label>
            <input
              id="client-phone"
              type="tel"
              readOnly={busy}
              value={phone}
              onChange={event => setPhone(event.target.value)}
            />
            <label htmlFor="client-email">Correo</label>
            <input
              id="client-email"
              type="email"
              readOnly={busy}
              value={email}
              onChange={event => setEmail(event.target.value)}
            />
            <label htmlFor="client-address">Dirección</label>
            <input
              id="client-address"
              readOnly={busy}
              value={address}
              onChange={event => setAddress(event.target.value)}
            />
            <div className="work-actions">
              <button type="submit" disabled={busy}>
                {mode === 'add' ? 'Guardar cliente' : 'Guardar cambios'}
              </button>
              <button type="button" className="work-secondary" disabled={busy} onClick={closeForm}>
                Cancelar
              </button>
            </div>
          </form>
        )}

        {loading && <p>Cargando clientes…</p>}
        {loadError && (
          <div className="work-actions">
            <p role="alert" className="error">No pudimos cargar los clientes.</p>
            <button type="button" onClick={() => void load()}>Volver a intentar</button>
          </div>
        )}
        {!loading && !loadError && clients.length === 0 && (
          <p>Todavía no cargaste clientes. Podés agregarlos acá o al crear una obra.</p>
        )}
        {!loading && !loadError && clients.length > 0 && (
          <ul className="directory-list">
            {clients.map(client => (
              <li key={client.id} className="directory-card">
                <div className="directory-main">
                  <strong>{client.name}</strong>
                  {(client.phone || client.address || client.email) && (
                    <p className="directory-meta">
                      {[client.phone, client.address, client.email].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
                <div className="work-actions">
                  <button
                    type="button"
                    className="work-secondary"
                    aria-label={`Editar ${client.name}`}
                    disabled={busy}
                    onClick={() => openEdit(client)}
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    className="work-secondary"
                    aria-label={`Eliminar ${client.name}`}
                    disabled={busy}
                    onClick={() => void remove(client)}
                  >
                    Eliminar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const technicalTools = [
  'Proyectos',
  'Planos',
  'Tableros',
  'Circuitos',
  'Cómputo',
  'Presupuestos',
  'Actividades',
];

export type ProfileData = {
  business_name: string;
  phone: string;
  validity_days: number;
};

export function ProfileView({
  api,
  initialProfile,
  onSaved,
  onOpenAdvanced,
  onLogout,
}: {
  api: Api;
  initialProfile: ProfileData;
  onSaved: (profile: ProfileData) => void;
  onOpenAdvanced: () => void;
  onLogout: () => void;
}) {
  const [businessName, setBusinessName] = useState(initialProfile.business_name);
  const [phone, setPhone] = useState(initialProfile.phone);
  const [validityDays, setValidityDays] = useState(String(initialProfile.validity_days || 15));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    setBusinessName(initialProfile.business_name);
    setPhone(initialProfile.phone);
    setValidityDays(String(initialProfile.validity_days || 15));
  }, [initialProfile.business_name, initialProfile.phone, initialProfile.validity_days]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const days = Number(validityDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      setError('Ingresá una validez entre 1 y 365 días.');
      return;
    }
    setBusy(true);
    setError('');
    setSavedMsg('');
    try {
      const updated = await api('profile', {
        method: 'PUT',
        body: JSON.stringify({
          business_name: businessName.trim(),
          phone: phone.trim(),
          validity_days: days,
        }),
      });
      onSaved(updated);
      setSavedMsg('Datos guardados para tus próximos presupuestos.');
    } catch {
      setError('No pudimos guardar tus datos. Volvé a intentar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="guided-stack">
      <section className="card">
        <h3>Datos para tus presupuestos PDF</h3>
        <p className="muted-copy">Aparecen arriba en cada presupuesto que le mandás a un cliente.</p>
        {error && <p role="alert" className="error">{error}</p>}
        {savedMsg && <p role="status" className="notice-pill">{savedMsg}</p>}
        <form className="work-form" onSubmit={save} noValidate>
          <label htmlFor="profile-name">Tu nombre o emprendimiento</label>
          <input
            id="profile-name"
            type="text"
            placeholder="Ej. Gabriel Electricidad"
            readOnly={busy}
            value={businessName}
            onChange={event => setBusinessName(event.target.value)}
          />
          <label htmlFor="profile-phone">Tu teléfono / WhatsApp</label>
          <input
            id="profile-phone"
            type="tel"
            placeholder="Ej. 11 5555-1234"
            readOnly={busy}
            value={phone}
            onChange={event => setPhone(event.target.value)}
          />
          <label htmlFor="profile-validity">Validez del presupuesto (días)</label>
          <input
            id="profile-validity"
            type="number"
            min={1}
            max={365}
            readOnly={busy}
            value={validityDays}
            onChange={event => setValidityDays(event.target.value)}
          />
          <button type="submit" className="btn-cta" disabled={busy}>
            Guardar datos
          </button>
        </form>
      </section>

      <section className="card guided-stack">
        <button type="button" className="work-secondary" onClick={onOpenAdvanced}>
          Modo avanzado
        </button>
        <button type="button" className="work-secondary" onClick={onLogout}>
          Cerrar sesión
        </button>
      </section>
    </div>
  );
}

export function AdvancedView({onNavigate, onBack}: {onNavigate: (destination: string) => void; onBack: () => void}) {
  return (
    <div className="guided-stack more-view">
      <div className="work-actions">
        <button type="button" className="work-secondary btn-compact" onClick={onBack}>
          ← Volver a Mis datos
        </button>
      </div>

      <section className="card">
        <h3>Gestión y estudio</h3>
        <div className="more-stack">
          <button type="button" className="more-featured" onClick={() => onNavigate('Clientes')}>
            <strong>Clientes</strong>
            <span>Agenda de clientes, teléfonos y direcciones</span>
          </button>
          <button type="button" className="work-secondary more-item" onClick={() => onNavigate('Studio avanzado')}>
            <strong>Studio avanzado</strong>
            <span>Editor de gabinete DIN con cableado borne a borne</span>
          </button>
          <button type="button" className="work-secondary more-item" onClick={() => onNavigate('Capacitación')}>
            <strong>Capacitación</strong>
            <span>Lecciones de electricidad domiciliaria</span>
          </button>
        </div>
      </section>

      <section className="card">
        <h3>Herramientas técnicas</h3>
        <p className="muted-copy">Acceso a planos, unifilar, esquemas de cableado y tablas técnicas.</p>
        <div className="more-grid">
          {technicalTools.map(tool => (
            <button key={tool} type="button" className="work-secondary" onClick={() => onNavigate(tool)}>
              {tool}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
