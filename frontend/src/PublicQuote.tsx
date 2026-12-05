import {useEffect, useRef, useState, type FormEvent} from 'react';
import {pesos} from './money';

type PublicQuotationItem = {
  name: string;
  unit: string;
  quantity: string;
  price_cents: number;
  total_cents: number;
};

type PublicQuotationData = {
  version: number;
  created_at?: string;
  issuer_name: string;
  issuer_phone: string;
  client_name: string;
  project_name: string;
  validity_days: number;
  labor_cents: number;
  total_cents: number;
  pdf_path: string;
  items: PublicQuotationItem[];
};

type GateResponse =
  | {requires_code: true; issuer_name?: string}
  | {requires_code: false; quote: PublicQuotationData};

export function extractPublicQuoteToken(pathname: string): string | null {
  const match = /^\/p\/([A-Za-z0-9_-]+)\/?$/.exec(pathname);
  return match ? match[1] : null;
}

export function PublicQuoteView({token}: {token: string}) {
  const [data, setData] = useState<PublicQuotationData | null>(null);
  const [issuerHint, setIssuerHint] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<'loading' | 'locked' | 'ready' | 'not-found' | 'error'>('loading');
  const codeField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    setUnlockError('');
    fetch(`/api/share/${encodeURIComponent(token)}`, {
      credentials: 'same-origin',
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async res => {
        if (controller.signal.aborted) return;
        if (res.status === 404) {
          setStatus('not-found');
          return;
        }
        if (!res.ok) throw new Error(`Error ${res.status}`);
        const json = (await res.json()) as GateResponse;
        if (controller.signal.aborted) return;
        if (json.requires_code === false && json.quote) {
          setData(json.quote);
          setStatus('ready');
        } else if (json.requires_code === true) {
          setIssuerHint(json.issuer_name ?? '');
          setStatus('locked');
        } else {
          setStatus('error');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('error');
      });
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    if (status === 'locked') codeField.current?.focus();
  }, [status]);

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const trimmed = codeInput.trim();
    if (!trimmed) {
      setUnlockError('Ingresá el código de validación que recibiste por WhatsApp.');
      codeField.current?.focus();
      return;
    }
    setSubmitting(true);
    setUnlockError('');
    try {
      const res = await fetch(`/api/share/${encodeURIComponent(token)}/unlock`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({code: trimmed}),
      });
      if (res.status === 404) {
        setStatus('not-found');
        return;
      }
      if (!res.ok) {
        let message = 'Código incorrecto. Revisá los caracteres y volvé a intentar.';
        try {
          const body = (await res.json()) as {error?: string};
          if (body?.error) message = body.error;
        } catch {
          // keep default message
        }
        setUnlockError(message);
        codeField.current?.focus();
        return;
      }
      const quote = (await res.json()) as PublicQuotationData;
      setData(quote);
      setStatus('ready');
    } catch {
      setUnlockError('No pudimos validar el código. Revisá tu conexión y volvé a intentar.');
    } finally {
      setSubmitting(false);
    }
  }

  if (status === 'loading') {
    return (
      <main className="public-quote">
        <section className="card">
          <h1>Presupuesto</h1>
          <p>Cargando presupuesto…</p>
        </section>
      </main>
    );
  }

  if (status === 'not-found') {
    return (
      <main className="public-quote">
        <section className="card">
          <h1>Presupuesto no disponible</h1>
          <p>Este enlace venció o fue revocado. Pedile al electricista que te envíe un enlace nuevo.</p>
        </section>
      </main>
    );
  }

  if (status === 'locked') {
    return (
      <main className="public-quote">
        <section className="card">
          <p className="step-label">{issuerHint || 'Cuenta Propia'}</p>
          <h1 className="wizard-title">Ingresá el código para ver el presupuesto</h1>
          <p className="muted-copy">Escribí el código alfanumérico de 6 caracteres que te enviaron junto al enlace.</p>
          <form className="work-form" onSubmit={submitCode} noValidate>
            <label htmlFor="public-share-code">Código de validación</label>
            <input
              id="public-share-code"
              ref={codeField}
              type="text"
              className="public-code-input"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="Ej. K7M9P2"
              readOnly={submitting}
              value={codeInput}
              onChange={event => {
                setCodeInput(event.target.value);
                setUnlockError('');
              }}
            />
            {unlockError && <p role="alert" className="error">{unlockError}</p>}
            <button type="submit" className="btn-cta" disabled={submitting}>
              {submitting ? 'Validando…' : 'Ver presupuesto'}
            </button>
          </form>
        </section>
      </main>
    );
  }

  if (status === 'error' || !data) {
    return (
      <main className="public-quote">
        <section className="card">
          <h1>No pudimos cargar el presupuesto</h1>
          <p role="alert" className="error">Hubo un problema de conexión. Intentá recargar la página.</p>
        </section>
      </main>
    );
  }

  const issuer = data.issuer_name || 'Cuenta Propia';
  const dateLabel = data.created_at ? new Date(data.created_at).toLocaleDateString('es-AR') : '';
  const items = Array.isArray(data.items) ? data.items : [];

  return (
    <main className="public-quote">
      <div className="quote-paper">
        <div className="quote-head">
          <div>
            <strong>{issuer}</strong>
            {data.issuer_phone && <small>Tel: {data.issuer_phone}</small>}
          </div>
          <div style={{textAlign: 'right'}}>
            <strong>PRESUPUESTO</strong>
            <small>
              Versión {data.version}
              {dateLabel ? ` · ${dateLabel}` : ''}
            </small>
          </div>
        </div>

        {data.client_name && (
          <p className="quote-meta-line"><strong>Cliente:</strong> {data.client_name}</p>
        )}
        <p className="quote-meta-line"><strong>Trabajo:</strong> {data.project_name}</p>

        <table className="quote-table">
          <thead>
            <tr><th>Detalle</th><th>Cant.</th><th>Subtotal</th></tr>
          </thead>
          <tbody>
            {items.map((item, idx) => (
              <tr key={`${item.name}-${idx}`}>
                <td>
                  {item.name}
                  <small className="public-item-unit">
                    {pesos.format(item.price_cents / 100)} / {item.unit}
                  </small>
                </td>
                <td>{item.quantity} {item.unit}</td>
                <td>{pesos.format(item.total_cents / 100)}</td>
              </tr>
            ))}
            <tr>
              <td><strong>Mano de obra</strong></td>
              <td>1</td>
              <td><strong>{pesos.format(data.labor_cents / 100)}</strong></td>
            </tr>
          </tbody>
        </table>

        <div className="quote-total-row">
          <span>TOTAL</span>
          <span>{pesos.format(data.total_cents / 100)}</span>
        </div>
        <p className="quote-foot">
          Presupuesto válido por {data.validity_days} días. Los precios de materiales pueden variar sin previo aviso.
        </p>
      </div>

      <a className="work-download btn-full public-download-cta" href={data.pdf_path} download>
        Descargar PDF
      </a>
    </main>
  );
}
