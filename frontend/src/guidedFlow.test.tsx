// @vitest-environment jsdom
import {cleanup, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {App} from './main';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const okJson = (data: unknown) => ({ok: true, status: 200, json: async () => data});

describe('Flujo guiado de 4 pasos y 3 pestañas', () => {
  it('muestra 3 pestañas limpias y recorre los 4 pasos incluyendo Tablero visual → Presupuesto', async () => {
    const clients: any[] = [];
    const projects: any[] = [];
    const materials: any[] = [];
    const projectMaterials: any[] = [];
    const quotations: any[] = [];
    const boards: Record<number, any> = {};
    let profile = {business_name: 'Gabriel Electricidad', phone: '11 5555-1234', validity_days: 15};
    let nextId = 1;

    const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      const body = options?.body ? JSON.parse(String(options.body)) : undefined;

      if (path === '/api/me') return okJson({authenticated: true});
      if (path === '/api/profile') {
        if (method === 'PUT') { profile = body; return okJson(profile); }
        return okJson(profile);
      }
      if (path === '/api/clients') {
        if (method === 'POST') {
          const item = {id: nextId++, ...body};
          clients.push(item);
          return okJson({id: item.id});
        }
        return okJson([...clients]);
      }
      if (path === '/api/projects') {
        if (method === 'POST') {
          const item = {id: nextId++, status: 'pendiente', ...body};
          projects.push(item);
          return okJson({id: item.id});
        }
        return okJson([...projects]);
      }
      if (path === '/api/materials') {
        if (method === 'POST') {
          const item = {id: nextId++, ...body};
          materials.push(item);
          return okJson({id: item.id});
        }
        return okJson([...materials]);
      }
      if (path === '/api/project-materials') {
        if (method === 'POST') {
          const item = {id: nextId++, ...body};
          projectMaterials.push(item);
          return okJson({id: item.id});
        }
        return okJson([...projectMaterials]);
      }
      if (path.startsWith('/api/project-materials/') && method === 'PUT') {
        const id = Number(path.split('/').pop());
        const idx = projectMaterials.findIndex(x => x.id === id);
        if (idx >= 0) projectMaterials[idx] = {...projectMaterials[idx], ...body};
        return okJson({id});
      }
      if (path === '/api/quotations') {
        if (method === 'POST') {
          const matsTotal = projectMaterials
            .filter(pm => pm.project_id === body.project_id)
            .reduce((sum, pm) => {
              const m = materials.find(x => x.id === pm.material_id);
              return sum + Math.round(pm.quantity * (m?.price_cents ?? 0));
            }, 0);
          const proj = projects.find(p => p.id === body.project_id);
          const version = quotations.filter(q => q.project_id === body.project_id).length + 1;
          const q = {
            id: nextId++,
            project_id: body.project_id,
            project_name: proj?.name ?? '',
            version,
            labor_cents: body.labor_cents,
            total_cents: matsTotal + body.labor_cents,
            issuer_name: profile.business_name,
            issuer_phone: profile.phone,
            validity_days: profile.validity_days,
          };
          quotations.push(q);
          return okJson({id: q.id});
        }
        return okJson([...quotations]);
      }
      const boardMatch = /^\/api\/projects\/(\d+)\/board-design$/.exec(path);
      if (boardMatch) {
        const pid = Number(boardMatch[1]);
        if (method === 'PUT') { boards[pid] = body; return okJson(body); }
        return okJson(boards[pid] ?? {parts: []});
      }
      return okJson([]);
    });

    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    render(<App/>);

    const nav = await screen.findByRole('navigation', {name: 'Principal'});
    expect(within(nav).getAllByRole('button').map(b => b.textContent)).toEqual(['Trabajos', 'Mis precios', 'Mis datos']);

    await user.click(await screen.findByRole('button', {name: '+ Nuevo presupuesto'}));
    await screen.findByRole('heading', {name: '¿Para quién es el trabajo?'});
    await user.type(screen.getByLabelText('Nombre del cliente'), 'Martín');
    await user.type(screen.getByLabelText('¿Qué trabajo vas a hacer?'), 'Cambio de tablero cocina');
    await user.click(screen.getByRole('button', {name: 'Siguiente'}));

    await screen.findByRole('heading', {name: '¿Qué materiales lleva?'});
    await user.click(screen.getByRole('button', {name: /Armar tablero visual/}));
    await screen.findByRole('heading', {name: 'Tocá las piezas para armarlo'});
    await user.click(screen.getByRole('button', {name: /\+ Diferencial 2x40A 30mA/}));
    await user.click(screen.getByRole('button', {name: /\+ Térmica 2x16A \(tomas\)/}));
    await user.click(screen.getByRole('button', {name: /\+ Térmica 2x16A \(tomas\)/}));
    expect(screen.getByText('6 / 12 módulos')).toBeTruthy();

    await user.click(screen.getByRole('button', {name: /Sumar 3 piezas al presupuesto/}));
    await screen.findByRole('heading', {name: '¿Qué materiales lleva?'});
    expect(await screen.findByText('Diferencial 2x40A 30mA')).toBeTruthy();
    expect(screen.getByText('Térmica 2x16A (tomas)')).toBeTruthy();

    await user.click(screen.getByRole('button', {name: 'Siguiente: Mano de obra'}));
    await screen.findByRole('heading', {name: '¿Cuánto cobrás de mano de obra?'});
    await user.type(screen.getByLabelText('Mano de obra (pesos)'), '65.000');
    await user.click(screen.getByRole('button', {name: 'Generar presupuesto'}));

    await screen.findByRole('heading', {name: 'Así lo recibe Martín'});
    expect(screen.getByText('Gabriel Electricidad')).toBeTruthy();
    expect(screen.getByText(/Tel: 11 5555-1234/)).toBeTruthy();
    expect(screen.getByText(/válido por 15 días/i)).toBeTruthy();
    expect(screen.getByRole('link', {name: 'Descargar PDF'}).getAttribute('href')).toMatch(/^\/api\/quotations\/\d+\/pdf$/);
    expect(screen.getByRole('button', {name: 'Copiar mensaje para WhatsApp'})).toBeTruthy();
  });

  it('guarda Mis datos en /api/profile y da acceso discreto al Modo avanzado', async () => {
    let profile = {business_name: '', phone: '', validity_days: 15};
    const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === '/api/me') return okJson({authenticated: true});
      if (path === '/api/profile') {
        if (options?.method === 'PUT') {
          profile = JSON.parse(String(options.body));
          return okJson(profile);
        }
        return okJson(profile);
      }
      return okJson([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    render(<App/>);

    const nav = await screen.findByRole('navigation', {name: 'Principal'});
    await user.click(within(nav).getByRole('button', {name: 'Mis datos'}));
    await screen.findByRole('heading', {name: 'Mis datos', level: 2});

    await user.type(screen.getByLabelText('Tu nombre o emprendimiento'), 'Electro Sur');
    await user.type(screen.getByLabelText('Tu teléfono / WhatsApp'), '11 4000-9999');
    const daysInput = screen.getByLabelText('Validez del presupuesto (días)');
    await user.clear(daysInput);
    await user.type(daysInput, '10');
    await user.click(screen.getByRole('button', {name: 'Guardar datos'}));

    await waitFor(() => expect(profile).toEqual({
      business_name: 'Electro Sur',
      phone: '11 4000-9999',
      validity_days: 10,
    }));
    expect(await screen.findByText('Datos guardados para tus próximos presupuestos.')).toBeTruthy();

    await user.click(screen.getByRole('button', {name: 'Modo avanzado'}));
    await screen.findByRole('heading', {name: 'Modo avanzado', level: 2});
    expect(screen.getByRole('button', {name: /^Clientes/})).toBeTruthy();
    expect(screen.getByRole('button', {name: /^Studio avanzado/})).toBeTruthy();
    expect(screen.getByRole('button', {name: /^Capacitación/})).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Planos'})).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Proyectos'})).toBeTruthy();
  });
});
