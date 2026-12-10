import {useEffect, useRef, useState, type FormEvent} from 'react';
import type {Api} from './Works';

export type AuthUser = {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'user';
  active: boolean;
  created_at?: string;
};

export function isRegisterPath(pathname: string): boolean {
  return pathname === '/registro' || pathname === '/registro/';
}

export function extractAuthUser(data: unknown): AuthUser | null {
  if (!data || typeof data !== 'object') return null;
  const candidate = 'user' in data ? (data as {user?: unknown}).user : data;
  if (!candidate || typeof candidate !== 'object') return null;
  const u = candidate as Partial<AuthUser>;
  if (typeof u.id !== 'number' || typeof u.email !== 'string') return null;
  return {
    id: u.id,
    name: typeof u.name === 'string' ? u.name : '',
    email: u.email,
    role: u.role === 'admin' ? 'admin' : 'user',
    active: u.active !== false,
    created_at: typeof u.created_at === 'string' ? u.created_at : undefined,
  };
}

export function AuthViews({
  mode,
  api,
  onModeChange,
  onAuthenticated,
}: {
  mode: 'login' | 'register';
  api: Api;
  onModeChange: (next: 'login' | 'register') => void;
  onAuthenticated: (user?: AuthUser | null) => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const registerHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    setError('');
    setShowPassword(false);
    if (mode === 'register') {
      registerHeading.current?.focus();
    }
  }, [mode]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email') ?? '').trim();
    const password = String(data.get('password') ?? '');
    if (!email || !password) {
      setError('Completá tu correo y contraseña.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('login', {method: 'POST', body: JSON.stringify({email, password})});
      onAuthenticated(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get('name') ?? '').trim();
    const email = String(data.get('email') ?? '').trim();
    const password = String(data.get('password') ?? '');
    if (!name) {
      setError('Ingresá tu nombre completo.');
      return;
    }
    if (!email || !email.includes('@')) {
      setError('Ingresá un correo electrónico válido.');
      return;
    }
    if (password.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const created = await api('register', {
        method: 'POST',
        body: JSON.stringify({name, email, password}),
      });
      onAuthenticated(extractAuthUser(created));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <h1>Cuenta Propia</h1>
      <p className="brand-slogan">De ahora en más, trabajá por cuenta propia</p>

      {mode === 'login' ? (
        <>
          <form onSubmit={handleLogin}>
            <div className="field">
              <label htmlFor="login-email">Usuario</label>
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="username"
                spellCheck={false}
                enterKeyHint="next"
                required
              />
            </div>

            <div className="field">
              <label htmlFor="login-password">Contraseña</label>
              <div className="password-field">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  enterKeyHint="done"
                  required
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

            <button type="submit" className="btn-cta" disabled={busy}>
              {busy ? 'Ingresando…' : 'Ingresar'}
            </button>
          </form>

          {error && <p role="alert" className="error auth-error">{error}</p>}

          <p className="auth-switch">
            ¿Todavía no tenés cuenta?{' '}
            <a
              href="/registro"
              className="auth-link"
              onClick={event => {
                event.preventDefault();
                onModeChange('register');
              }}
            >
              Crear cuenta
            </a>
          </p>
        </>
      ) : (
        <>
          <h2 ref={registerHeading} tabIndex={-1} className="auth-heading">
            Crear cuenta
          </h2>
          <form onSubmit={handleRegister}>
            <div className="field">
              <label htmlFor="register-name">Nombre completo</label>
              <input
                id="register-name"
                name="name"
                type="text"
                autoComplete="name"
                enterKeyHint="next"
                placeholder="Ej. Juan Pérez"
                required
              />
            </div>

            <div className="field">
              <label htmlFor="register-email">Correo electrónico</label>
              <span id="register-email-hint" className="field-hint">
                Usalo para ingresar a tu cuenta.
              </span>
              <input
                id="register-email"
                name="email"
                type="email"
                autoComplete="username"
                spellCheck={false}
                enterKeyHint="next"
                aria-describedby="register-email-hint"
                placeholder="tu@correo.com"
                required
              />
            </div>

            <div className="field">
              <label htmlFor="register-password">Contraseña</label>
              <span id="register-password-hint" className="field-hint">
                Mínimo 8 caracteres.
              </span>
              <div className="password-field">
                <input
                  id="register-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={72}
                  enterKeyHint="done"
                  aria-describedby="register-password-hint"
                  required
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

            <button type="submit" className="btn-cta" disabled={busy}>
              {busy ? 'Creando cuenta…' : 'Crear cuenta'}
            </button>
          </form>

          {error && <p role="alert" className="error auth-error">{error}</p>}

          <p className="auth-switch">
            ¿Ya tenés cuenta?{' '}
            <a
              href="/"
              className="auth-link"
              onClick={event => {
                event.preventDefault();
                onModeChange('login');
              }}
            >
              Iniciar sesión
            </a>
          </p>
        </>
      )}
    </main>
  );
}
