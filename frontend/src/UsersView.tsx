import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import type {AuthUser} from './AuthViews';
import type {Api} from './Works';

export function UsersView({
  api,
  currentUser,
  onCurrentUserUpdated,
  onBack,
}: {
  api: Api;
  currentUser: AuthUser | null;
  onCurrentUserUpdated: (user: AuthUser) => void;
  onBack: () => void;
}) {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<'add' | AuthUser | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'user' | 'admin'>('user');
  const [active, setActive] = useState(true);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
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
      const data = await api('users', {signal});
      if (!signal?.aborted) setUsers(Array.isArray(data) ? data : []);
    } catch {
      if (!signal?.aborted) setLoadError(true);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      u => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q),
    );
  }, [users, search]);

  const activeCount = users.filter(u => u.active).length;
  const adminCount = users.filter(u => u.role === 'admin' && u.active).length;

  function openAdd() {
    setName('');
    setEmail('');
    setRole('user');
    setActive(true);
    setPassword('');
    setShowPassword(false);
    setError('');
    setNotice('');
    setMode('add');
  }

  function openEdit(target: AuthUser) {
    setName(target.name);
    setEmail(target.email);
    setRole(target.role);
    setActive(target.active);
    setPassword('');
    setShowPassword(false);
    setError('');
    setNotice('');
    setMode(target);
  }

  function closeForm() {
    setMode(null);
    setError('');
    setPassword('');
    setShowPassword(false);
    addButton.current?.focus();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || mode === null) return;
    const trimmedName = name.trim();
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedName) {
      setError('Ingresá el nombre completo.');
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Ingresá un correo electrónico válido.');
      return;
    }
    if (mode === 'add' && password.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (mode !== 'add' && password.length > 0 && password.length < 8) {
      setError('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (mode === 'add') {
        await api('users', {
          method: 'POST',
          body: JSON.stringify({
            name: trimmedName,
            email: trimmedEmail,
            password,
            role,
          }),
        });
        setNotice(`Usuario ${trimmedName} creado.`);
      } else {
        const payload: Record<string, unknown> = {
          name: trimmedName,
          email: trimmedEmail,
          role,
          active,
        };
        if (password.length > 0) payload.password = password;
        const updated = (await api(`users/${mode.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })) as AuthUser;
        if (currentUser && updated.id === currentUser.id) {
          onCurrentUserUpdated(updated);
        }
        setNotice(`Cambios guardados para ${trimmedName}.`);
      }
      setMode(null);
      setPassword('');
      await load();
      addButton.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos guardar el usuario.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(target: AuthUser) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = (await api(`users/${target.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: target.name,
          email: target.email,
          role: target.role,
          active: !target.active,
        }),
      })) as AuthUser;
      setUsers(current => current.map(row => (row.id === updated.id ? updated : row)));
      setNotice(
        updated.active
          ? `${updated.name} quedó activo.`
          : `${updated.name} quedó desactivado y sus sesiones fueron cerradas.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos cambiar el estado del usuario.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(target: AuthUser) {
    if (busy || !window.confirm(`¿Eliminar a ${target.name} (${target.email}) y todos sus datos?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`users/${target.id}`, {method: 'DELETE'});
      setUsers(current => current.filter(row => row.id !== target.id));
      setNotice(`Usuario ${target.name} eliminado.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos eliminar el usuario.');
    } finally {
      setBusy(false);
    }
  }

  const editingSelf = mode !== null && mode !== 'add' && currentUser?.id === mode.id;

  return (
    <div className="work-panel users-view">
      <section className="card">
        <div className="work-actions work-list-heading">
          <button type="button" className="work-secondary btn-compact" onClick={onBack}>
            ← Volver a Mis datos
          </button>
          {mode === null && (
            <button ref={addButton} type="button" onClick={openAdd}>
              Agregar usuario
            </button>
          )}
        </div>

        <p className="muted-copy">
          Administrá cuentas, roles y acceso. Cada usuario trabaja con sus propios clientes, obras, precios y presupuestos.
        </p>

        {!loading && !loadError && (
          <div className="users-stats" aria-label="Resumen de usuarios">
            <span className="chip chip-ok">{activeCount} activos</span>
            <span className="chip chip-admin">{adminCount} administradores</span>
            <span className="chip chip-muted">{users.length} en total</span>
          </div>
        )}

        {error && <p role="alert" className="error">{error}</p>}
        {notice && <p role="status" className="notice-pill">{notice}</p>}

        {mode !== null && (
          <form className="work-form work-inline-form" onSubmit={save} noValidate>
            <h4>{mode === 'add' ? 'Nuevo usuario' : `Editar ${mode.name}`}</h4>

            <div className="field">
              <label htmlFor="user-name">Nombre completo</label>
              <input
                id="user-name"
                ref={nameInput}
                type="text"
                autoComplete="name"
                required
                readOnly={busy}
                value={name}
                onChange={event => setName(event.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="user-email">Correo electrónico</label>
              <input
                id="user-email"
                type="email"
                autoComplete="off"
                spellCheck={false}
                required
                readOnly={busy}
                value={email}
                onChange={event => setEmail(event.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="user-role">Rol</label>
              <select
                id="user-role"
                disabled={busy || editingSelf}
                value={role}
                onChange={event => setRole(event.target.value as 'user' | 'admin')}
              >
                <option value="user">Usuario</option>
                <option value="admin">Administrador</option>
              </select>
            </div>

            {mode !== 'add' && (
              <div className="field">
                <label htmlFor="user-status">Estado de la cuenta</label>
                <select
                  id="user-status"
                  disabled={busy || editingSelf}
                  value={active ? 'active' : 'inactive'}
                  onChange={event => setActive(event.target.value === 'active')}
                >
                  <option value="active">Activo</option>
                  <option value="inactive">Inactivo</option>
                </select>
              </div>
            )}

            <div className="field">
              <label htmlFor="user-password">
                {mode === 'add' ? 'Contraseña' : 'Nueva contraseña (opcional)'}
              </label>
              <span id="user-password-hint" className="field-hint">
                {mode === 'add'
                  ? 'Mínimo 8 caracteres.'
                  : 'Dejala vacía para conservar la contraseña actual.'}
              </span>
              <div className="password-field">
                <input
                  id="user-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={mode === 'add' ? 8 : undefined}
                  maxLength={72}
                  required={mode === 'add'}
                  readOnly={busy}
                  aria-describedby="user-password-hint"
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  className="work-secondary password-toggle"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? 'Ocultar clave' : 'Mostrar clave'}
                  onClick={() => setShowPassword(value => !value)}
                >
                  {showPassword ? 'Ocultar' : 'Mostrar'}
                </button>
              </div>
            </div>

            <div className="work-actions">
              <button type="submit" disabled={busy}>
                {mode === 'add' ? 'Crear usuario' : 'Guardar cambios'}
              </button>
              <button type="button" className="work-secondary" disabled={busy} onClick={closeForm}>
                Cancelar
              </button>
            </div>
          </form>
        )}

        {!loading && !loadError && users.length > 0 && (
          <div className="users-toolbar">
            <label htmlFor="users-search">Buscar usuario</label>
            <input
              id="users-search"
              type="search"
              placeholder="Nombre o correo electrónico"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </div>
        )}

        {loading && <p>Cargando usuarios…</p>}
        {loadError && (
          <div className="work-actions">
            <p role="alert" className="error">No pudimos cargar los usuarios.</p>
            <button type="button" onClick={() => void load()}>Volver a intentar</button>
          </div>
        )}
        {!loading && !loadError && filteredUsers.length === 0 && (
          <p>No encontramos usuarios con ese filtro.</p>
        )}
        {!loading && !loadError && filteredUsers.length > 0 && (
          <ul className="directory-list">
            {filteredUsers.map(item => {
              const isSelf = currentUser?.id === item.id;
              return (
                <li key={item.id} className="directory-card">
                  <div className="directory-main">
                    <div className="user-badges">
                      <strong>{item.name || item.email}</strong>
                      <span className={`chip ${item.role === 'admin' ? 'chip-admin' : 'chip-muted'}`}>
                        {item.role === 'admin' ? 'Administrador' : 'Usuario'}
                      </span>
                      <span className={`chip ${item.active ? 'chip-ok' : 'chip-warn'}`}>
                        {item.active ? 'Activo' : 'Inactivo'}
                      </span>
                      {isSelf && <span className="chip chip-muted">Tu cuenta</span>}
                    </div>
                    <p className="directory-meta">{item.email}</p>
                  </div>
                  <div className="work-actions">
                    <button
                      type="button"
                      className="work-secondary"
                      aria-label={`Editar ${item.name || item.email}`}
                      disabled={busy}
                      onClick={() => openEdit(item)}
                    >
                      Editar
                    </button>
                    {!isSelf && (
                      <>
                        <button
                          type="button"
                          className="work-secondary"
                          aria-label={`${item.active ? 'Desactivar' : 'Activar'} ${item.name || item.email}`}
                          disabled={busy}
                          onClick={() => void toggleActive(item)}
                        >
                          {item.active ? 'Desactivar' : 'Activar'}
                        </button>
                        <button
                          type="button"
                          className="work-secondary"
                          aria-label={`Eliminar ${item.name || item.email}`}
                          disabled={busy}
                          onClick={() => void remove(item)}
                        >
                          Eliminar
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
