// @vitest-environment jsdom
import {cleanup, render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {App} from './main';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

describe('Vista pública de presupuesto compartido (/p/:token)', () => {
  it('pide el código alfanumérico antes de mostrar el presupuesto y el botón Descargar PDF', async () => {
    const token = 'tokenPublicoDePrueba12345678901234567890123';
    window.history.replaceState({}, '', `/p/${token}`);
    const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === `/api/share/${token}` && (!options?.method || options.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            requires_code: true,
            issuer_name: 'Gabriel Electricidad',
          }),
        };
      }
      if (path === `/api/share/${token}/unlock` && options?.method === 'POST') {
        const body = JSON.parse(String(options.body));
        if (body.code !== 'K7M9P2') {
          return {
            ok: false,
            status: 403,
            json: async () => ({error: 'Código incorrecto.'}),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            version: 2,
            created_at: '2026-12-03T12:00:00Z',
            issuer_name: 'Gabriel Electricidad',
            issuer_phone: '11 5555-1234',
            client_name: 'Martín',
            project_name: 'Cambio de tablero cocina',
            validity_days: 20,
            labor_cents: 6500000,
            total_cents: 10700000,
            pdf_path: `/api/share/${token}/pdf`,
            items: [
              {
                name: 'Diferencial 2x40A 30mA',
                unit: 'u',
                quantity: '1',
                price_cents: 4200000,
                total_cents: 4200000,
              },
            ],
          }),
        };
      }
      throw new Error(`unexpected fetch: ${path}`);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();

    render(<App />);

    // Antes de validar el código, NO muestra datos del presupuesto ni el botón PDF.
    expect(await screen.findByRole('heading', {name: 'Ingresá el código para ver el presupuesto'})).toBeTruthy();
    expect(screen.getByText(/Gabriel Electricidad/)).toBeTruthy();
    expect(screen.queryByText('Cambio de tablero cocina')).toBeNull();
    expect(screen.queryByRole('link', {name: 'Descargar PDF'})).toBeNull();
    expect(screen.queryByRole('button', {name: 'Ingresar'})).toBeNull();
    expect(fetcher.mock.calls.some(([url]) => url === '/api/me')).toBe(false);

    // Código incorrecto muestra alerta y mantiene bloqueado el presupuesto.
    const codeInput = screen.getByLabelText('Código de validación');
    await user.type(codeInput, 'MAL123');
    await user.click(screen.getByRole('button', {name: 'Ver presupuesto'}));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringMatching(/código incorrecto/i));
    expect(screen.queryByText('Cambio de tablero cocina')).toBeNull();

    // Código correcto desbloquea la vista legible y el botón Descargar PDF.
    await user.clear(codeInput);
    await user.type(codeInput, 'K7M9P2');
    await user.click(screen.getByRole('button', {name: 'Ver presupuesto'}));

    expect(await screen.findByText(/Cambio de tablero cocina/)).toBeTruthy();
    expect(screen.getByText(/Tel: 11 5555-1234/)).toBeTruthy();
    expect(screen.getByText('Diferencial 2x40A 30mA')).toBeTruthy();
    expect(screen.getByText(/válido por 20 días/i)).toBeTruthy();
    const downloadLink = screen.getByRole('link', {name: 'Descargar PDF'});
    expect(downloadLink.getAttribute('href')).toBe(`/api/share/${token}/pdf`);
    expect(downloadLink.hasAttribute('download')).toBe(true);
  });

  it('muestra un aviso claro cuando el enlace venció o fue revocado (404)', async () => {
    window.history.replaceState({}, '', '/p/tokenRevocado123456789012345678901234567890');
    vi.stubGlobal('fetch', vi.fn(async () => ({ok: false, status: 404, text: async () => 'not found'})));

    render(<App />);

    expect(await screen.findByRole('heading', {name: 'Presupuesto no disponible'})).toBeTruthy();
    expect(screen.getByText(/venció o fue revocado/i)).toBeTruthy();
    expect(screen.queryByRole('link', {name: 'Descargar PDF'})).toBeNull();
  });

  it('usa Cuenta Propia como emisor por defecto cuando issuer_name está vacío', async () => {
    const token = 'tokenSinEmisor12345678901234567890123456789';
    window.history.replaceState({}, '', `/p/${token}`);
    const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === `/api/share/${token}` && (!options?.method || options.method === 'GET')) {
        return {ok: true, status: 200, json: async () => ({requires_code: true, issuer_name: ''})};
      }
      if (path === `/api/share/${token}/unlock` && options?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            version: 1,
            created_at: '2026-12-04T12:00:00Z',
            issuer_name: '',
            issuer_phone: '',
            client_name: 'Ana',
            project_name: 'Reparación general',
            validity_days: 15,
            labor_cents: 1500000,
            total_cents: 1500000,
            pdf_path: `/api/share/${token}/pdf`,
            items: [],
          }),
        };
      }
      throw new Error(`unexpected fetch: ${path}`);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByText('Cuenta Propia')).toBeTruthy();
    expect(screen.queryByText(/EmonPlan/i)).toBeNull();

    await user.type(screen.getByLabelText('Código de validación'), 'ABC123');
    await user.click(screen.getByRole('button', {name: 'Ver presupuesto'}));

    expect(await screen.findByText(/Reparación general/)).toBeTruthy();
    expect(screen.getByText('Cuenta Propia')).toBeTruthy();
    expect(screen.queryByText(/EmonPlan/i)).toBeNull();
  });
});
