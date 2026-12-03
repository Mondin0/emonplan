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
    let shareLinkCounter = 0;
    const revokedQuotationIds: number[] = [];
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
      const clientMatch = /^\/api\/clients\/(\d+)$/.exec(path);
      if (clientMatch && method === 'PUT') {
        const id = Number(clientMatch[1]);
        const idx = clients.findIndex(c => c.id === id);
        if (idx >= 0) clients[idx] = {...clients[idx], ...body};
        return okJson({id});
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
      const shareCreateMatch = /^\/api\/quotations\/(\d+)\/share-link$/.exec(path);
      if (shareCreateMatch && method === 'POST') {
        shareLinkCounter += 1;
        const tok = `tok-${shareCreateMatch[1]}-${shareLinkCounter}`;
        return okJson({
          path: `/p/${tok}`,
          pdf_path: `/api/share/${tok}/pdf`,
          url: '',
          access_code: 'K7M9P2',
          expires_at: '2026-12-18T12:00:00Z',
        });
      }
      const shareRevokeMatch = /^\/api\/quotations\/(\d+)\/share-links$/.exec(path);
      if (shareRevokeMatch && method === 'DELETE') {
        revokedQuotationIds.push(Number(shareRevokeMatch[1]));
        return {ok: true, status: 204, json: async () => null};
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

    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => ({} as Window));
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await screen.findByRole('heading', {name: 'Así lo recibe Martín'});
    expect(screen.getByText('Gabriel Electricidad')).toBeTruthy();
    expect(screen.getByText(/Tel: 11 5555-1234/)).toBeTruthy();
    expect(screen.getByText(/válido por 15 días/i)).toBeTruthy();
    expect(screen.getByRole('link', {name: 'Descargar PDF'}).getAttribute('href')).toMatch(/^\/api\/quotations\/\d+\/pdf$/);
    expect(screen.getByRole('button', {name: 'Enviar por WhatsApp'})).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Copiar mensaje para WhatsApp'})).toBeTruthy();

    // Sin teléfono cargado: genera el link temporal y abre wa.me sin número (sin descarga local automática).
    await user.click(screen.getByRole('button', {name: 'Enviar por WhatsApp'}));
    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(1));
    expect(anchorClickSpy).not.toHaveBeenCalled();
    const [urlSinTelefono, targetSinTelefono, featuresSinTelefono] = openSpy.mock.calls[0];
    expect(String(urlSinTelefono)).toMatch(/^https:\/\/wa\.me\/\?text=/);
    const decodedSinTelefono = decodeURIComponent(String(urlSinTelefono).split('text=')[1]);
    expect(decodedSinTelefono).toContain('Hola, Martín.');
    expect(decodedSinTelefono).toContain('Cambio de tablero cocina');
    expect(decodedSinTelefono).toContain('Gabriel Electricidad');
    expect(decodedSinTelefono).toContain('11 5555-1234');
    expect(decodedSinTelefono).toMatch(/\/p\/tok-\d+-1(?:\s|$)/);
    expect(decodedSinTelefono).toContain('Código de validación: K7M9P2');
    expect(targetSinTelefono).toBe('_blank');
    expect(featuresSinTelefono).toBe('noopener,noreferrer');
    expect(await screen.findByRole('status')).toHaveProperty('textContent', expect.stringMatching(/WhatsApp.*link/i));
    expect(screen.getByText(/K7M9P2/)).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Revocar enlace'})).toBeTruthy();

    // Teléfono inválido: muestra error y no abre WhatsApp.
    const waPhoneInput = screen.getByLabelText('WhatsApp del cliente (opcional)');
    await user.type(waPhoneInput, '123');
    await user.click(screen.getByRole('button', {name: 'Enviar por WhatsApp'}));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringMatching(/número de WhatsApp válido/i));
    expect(openSpy).toHaveBeenCalledTimes(1);

    // Con teléfono válido: reutiliza el link vigente, abre wa.me con número normalizado y guarda el teléfono.
    await user.clear(waPhoneInput);
    await user.type(waPhoneInput, '11 6666-7777');
    await user.click(screen.getByRole('button', {name: 'Enviar por WhatsApp'}));
    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(2));
    expect(String(openSpy.mock.calls[1][0])).toMatch(/^https:\/\/wa\.me\/5491166667777\?text=/);
    expect(decodeURIComponent(String(openSpy.mock.calls[1][0]).split('text=')[1])).toMatch(/\/p\/tok-\d+-1(?:\s|$)/);
    await waitFor(() => expect(clients[0]?.phone).toBe('11 6666-7777'));

    // Si el navegador bloquea la ventana emergente, ofrece un enlace directo de respaldo.
    openSpy.mockReturnValueOnce(null);
    await user.click(screen.getByRole('button', {name: 'Enviar por WhatsApp'}));
    const fallbackLink = await screen.findByRole('link', {name: 'abrí WhatsApp acá'});
    expect(fallbackLink.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/5491166667777\?text=/);
    expect(fallbackLink.getAttribute('target')).toBe('_blank');

    // Revocar enlace llama a DELETE y limpia el link activo.
    await user.click(screen.getByRole('button', {name: 'Revocar enlace'}));
    await waitFor(() => expect(revokedQuotationIds).toHaveLength(1));
    expect(screen.queryByRole('button', {name: 'Revocar enlace'})).toBeNull();

    openSpy.mockRestore();
    anchorClickSpy.mockRestore();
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

  it('advierte en Paso 2 y Paso 3 cuando la obra tiene materiales sin precio ($0), permite editar el precio inline y abrir Studio avanzado para esa obra', async () => {
    const materials = [
      {id: 10, name: 'Descargador DPS', category: 'Tablero', unit: 'u', price_cents: 0, supplier: ''},
      {id: 11, name: 'Térmica 16A', category: 'Tablero', unit: 'u', price_cents: 1500000, supplier: ''},
    ];
    const lines = [
      {id: 1, project_id: 5, material_id: 10, quantity: 1},
      {id: 2, project_id: 5, material_id: 11, quantity: 2},
    ];
    const updatedMaterials: Array<{id: number; body: any}> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (url === '/api/me') return okJson({email: 'owner@test'});
      if (url === '/api/profile') return okJson({business_name: 'Gabi', phone: '', validity_days: 15});
      if (url === '/api/clients') return okJson([{id: 1, name: 'Ana'}]);
      if (url === '/api/projects') return okJson([{id: 5, client_id: 1, name: 'Tablero Ana', status: 'pendiente'}]);
      if (url === '/api/materials' && method === 'GET') return okJson(materials.map(m => ({...m})));
      const matPut = /^\/api\/materials\/(\d+)$/.exec(url);
      if (matPut && method === 'PUT') {
        const id = Number(matPut[1]);
        updatedMaterials.push({id, body});
        const idx = materials.findIndex(m => m.id === id);
        if (idx >= 0) materials[idx] = {...materials[idx], ...body};
        return okJson({id});
      }
      if (url === '/api/project-materials' && method === 'GET') return okJson(lines.map(l => ({...l})));
      const pmPut = /^\/api\/project-materials\/(\d+)$/.exec(url);
      if (pmPut && method === 'PUT') {
        const id = Number(pmPut[1]);
        const idx = lines.findIndex(l => l.id === id);
        if (idx >= 0) lines[idx] = {...lines[idx], quantity: body.quantity};
        return okJson({id});
      }
      if (url === '/api/quotations') return okJson([]);
      if (url === '/api/projects/5/board-design') return okJson({parts: []});
      return okJson([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    render(<App/>);

    await user.click(await screen.findByRole('button', {name: /Tablero Ana/}));
    await screen.findByRole('heading', {name: '¿Qué materiales lleva?'});
    expect(await screen.findByText(/1 material sin precio \(\$0\)/i)).toBeTruthy();

    // Verificar aviso también en Paso 3 y volver a Paso 2 para cargar precio inline.
    await user.click(screen.getByRole('button', {name: 'Siguiente: Mano de obra'}));
    await screen.findByRole('heading', {name: '¿Cuánto cobrás de mano de obra?'});
    expect(screen.getByText(/1 material sin precio \(\$0\)/i)).toBeTruthy();
    await user.click(screen.getByRole('button', {name: '← Atrás'}));
    await screen.findByRole('heading', {name: '¿Qué materiales lleva?'});

    await user.click(screen.getByRole('button', {name: 'Editar cantidad de Descargador DPS'}));
    const priceInput = screen.getByLabelText('Precio unitario de Descargador DPS (pesos)');
    await user.clear(priceInput);
    await user.type(priceInput, '18.500');
    await user.click(screen.getByRole('button', {name: 'Guardar'}));

    await waitFor(() => expect(updatedMaterials).toHaveLength(1));
    expect(updatedMaterials[0]).toEqual({
      id: 10,
      body: {name: 'Descargador DPS', category: 'Tablero', unit: 'u', price_cents: 1850000, supplier: ''},
    });
    expect(screen.queryByText(/material sin precio/i)).toBeNull();
    expect(screen.getByText(/\$\s*48\.500/)).toBeTruthy();

    // Enlace directo a Studio avanzado con la obra preseleccionada en Materiales.
    await user.click(screen.getByRole('button', {name: /Abrir Studio avanzado/i}));
    await screen.findByRole('heading', {name: 'Gabinete DIN'});
    await user.click(within(screen.getByRole('group', {name: 'Modo del tablero'})).getByRole('button', {name: 'Materiales'}));
    await waitFor(() => expect(screen.getByLabelText('Obra de destino')).toHaveProperty('value', '5'));
  });
});
