// @vitest-environment jsdom
import {cleanup, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {App} from './main';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const jsonResponse = (data: unknown) => ({ok: true, status: 200, json: async () => data});

describe('Mobile-First · 3 pestañas y directorios en tarjetas', () => {
  it('MF-01: arranca directo en Trabajos con 3 pestañas limpias y abre Modo avanzado', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ok: false, status: 401, text: async () => ''})
      .mockResolvedValueOnce({ok: true, status: 204})
      .mockImplementation(async (path: string) => {
        if (path === '/api/projects') return jsonResponse([{id: 7, name: 'Casa de Martín', client_id: 4, status: 'pendiente'}]);
        if (path === '/api/clients') return jsonResponse([{id: 4, name: 'Martín'}]);
        if (path === '/api/profile') return jsonResponse({business_name: '', phone: '', validity_days: 15});
        return jsonResponse([]);
      });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    render(<App/>);

    await user.type(screen.getByLabelText('Usuario'), 'electricista@example.com');
    await user.type(screen.getByLabelText('Contraseña'), 'clave-segura-12');
    await user.click(screen.getByRole('button', {name: 'Ingresar'}));

    await screen.findByRole('heading', {name: 'Tus trabajos', level: 2});
    expect(screen.getByRole('button', {name: '+ Nuevo presupuesto'})).toBeTruthy();
    expect(screen.queryByText('Resumen')).toBeNull();
    expect(screen.queryByText('Capacitación en electricidad domiciliaria')).toBeNull();

    const nav = screen.getByRole('navigation', {name: 'Principal'});
    const buttons = within(nav).getAllByRole('button');
    expect(buttons.map(button => button.textContent)).toEqual(['Trabajos', 'Mis precios', 'Mis datos']);
    expect(within(nav).getByRole('button', {name: 'Trabajos'}).getAttribute('aria-current')).toBe('page');

    await user.click(within(nav).getByRole('button', {name: 'Mis datos'}));
    await user.click(await screen.findByRole('button', {name: 'Modo avanzado'}));
    await user.click(await screen.findByRole('button', {name: /^Studio avanzado/}));
    expect(await screen.findByRole('heading', {name: 'Gabinete DIN'})).toBeTruthy();
  });

  it('MF-03: Mis precios muestra tarjetas en pesos sin centavos y despliega el formulario al pedirlo', async () => {
    const materials = [
      {id: 9, name: 'Cable 2,5 mm²', category: 'Cables', unit: 'm', price_cents: 12500, supplier: 'Electricidad Centro'},
    ];
    let nextId = 10;
    const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === '/api/materials' && options?.method === 'POST') {
        const body = JSON.parse(String(options.body));
        const created = {id: nextId++, ...body};
        materials.push(created);
        return jsonResponse({id: created.id});
      }
      if (path.startsWith('/api/materials/') && options?.method === 'PUT') {
        const id = Number(path.split('/').pop());
        const body = JSON.parse(String(options.body));
        const index = materials.findIndex(item => item.id === id);
        if (index >= 0) materials[index] = {id, ...body};
        return jsonResponse({id});
      }
      if (path.startsWith('/api/materials/') && options?.method === 'DELETE') {
        const id = Number(path.split('/').pop());
        const index = materials.findIndex(item => item.id === id);
        if (index >= 0) materials.splice(index, 1);
        return {ok: true, status: 204};
      }
      if (path === '/api/materials') return jsonResponse([...materials]);
      return jsonResponse([]);
    });
    vi.stubGlobal('fetch', fetcher);
    vi.stubGlobal('confirm', vi.fn(() => true));
    const user = userEvent.setup();
    render(<App/>);

    const nav = await screen.findByRole('navigation', {name: 'Principal'});
    await user.click(within(nav).getByRole('button', {name: 'Mis precios'}));

    await screen.findByRole('heading', {name: 'Mis precios', level: 2});
    expect(await screen.findByText('Cable 2,5 mm²')).toBeTruthy();
    expect(screen.getByText(/\$\s*125,00/)).toBeTruthy();
    expect(screen.getByText(/Electricidad Centro/)).toBeTruthy();
    expect(screen.queryByText(/centavos/i)).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByLabelText('Precio por unidad (pesos)')).toBeNull();

    await user.click(screen.getByRole('button', {name: 'Agregar material'}));
    await user.type(screen.getByLabelText('Nombre del material'), 'Térmica 2x16');
    await user.type(screen.getByLabelText('Unidad'), 'u');
    const priceInput = screen.getByLabelText('Precio por unidad (pesos)');
    await user.type(priceInput, '100,255');
    await user.type(screen.getByLabelText('Proveedor (opcional)'), 'Casa Luz');
    await user.click(screen.getByRole('button', {name: 'Guardar material'}));

    expect(fetcher.mock.calls.some(([path, opts]) => path === '/api/materials' && opts?.method === 'POST')).toBe(false);
    expect(screen.getByLabelText('Nombre del material')).toHaveProperty('value', 'Térmica 2x16');

    await user.clear(priceInput);
    await user.type(priceInput, '1.250,50');
    await user.click(screen.getByRole('button', {name: 'Guardar material'}));

    await screen.findByText('Térmica 2x16');
    const postCall = fetcher.mock.calls.find(([path, opts]) => path === '/api/materials' && opts?.method === 'POST');
    expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({
      name: 'Térmica 2x16',
      category: '',
      unit: 'u',
      price_cents: 125050,
      supplier: 'Casa Luz',
    });
    expect(screen.getByText(/\$\s*1\.250,50/)).toBeTruthy();

    await user.click(screen.getByRole('button', {name: 'Editar Cable 2,5 mm²'}));
    expect(screen.getByLabelText('Precio por unidad (pesos)')).toHaveProperty('value', '125,00');
    await user.clear(screen.getByLabelText('Precio por unidad (pesos)'));
    await user.type(screen.getByLabelText('Precio por unidad (pesos)'), '200,00');
    await user.click(screen.getByRole('button', {name: 'Guardar cambios'}));
    await waitFor(() => expect(screen.getByText(/\$\s*200,00/)).toBeTruthy());

    await user.click(screen.getByRole('button', {name: 'Eliminar Térmica 2x16'}));
    await waitFor(() => expect(screen.queryByText('Térmica 2x16')).toBeNull());
  });

  it('MF-04 y MF-07: Modo avanzado agrupa Clientes en tarjetas, Capacitación, herramientas técnicas y Cerrar sesión', async () => {
    const clients = [{id: 4, name: 'Martín', phone: '11-5555-0001', email: '', address: 'Calle 1'}];
    let nextId = 5;
    const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === '/api/clients' && options?.method === 'POST') {
        const body = JSON.parse(String(options.body));
        const created = {id: nextId++, ...body};
        clients.push(created);
        return jsonResponse({id: created.id});
      }
      if (path.startsWith('/api/clients/') && options?.method === 'PUT') {
        const id = Number(path.split('/').pop());
        const body = JSON.parse(String(options.body));
        const index = clients.findIndex(item => item.id === id);
        if (index >= 0) clients[index] = {id, ...body};
        return jsonResponse({id});
      }
      if (path.startsWith('/api/clients/') && options?.method === 'DELETE') {
        const id = Number(path.split('/').pop());
        const index = clients.findIndex(item => item.id === id);
        if (index >= 0) clients.splice(index, 1);
        return {ok: true, status: 204};
      }
      if (path === '/api/clients') return jsonResponse([...clients]);
      if (path === '/api/logout') return {ok: true, status: 204};
      return jsonResponse([]);
    });
    vi.stubGlobal('fetch', fetcher);
    vi.stubGlobal('confirm', vi.fn(() => true));
    const user = userEvent.setup();
    render(<App/>);

    const nav = await screen.findByRole('navigation', {name: 'Principal'});
    await user.click(within(nav).getByRole('button', {name: 'Mis datos'}));
    await user.click(await screen.findByRole('button', {name: 'Modo avanzado'}));
    await screen.findByRole('heading', {name: 'Modo avanzado', level: 2});

    await user.click(screen.getByRole('button', {name: /^Clientes/}));
    await screen.findByRole('heading', {name: 'Clientes', level: 2});
    expect(await screen.findByText('Martín')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();

    await user.click(screen.getByRole('button', {name: 'Agregar cliente'}));
    await user.type(screen.getByLabelText('Nombre'), 'Laura');
    await user.type(screen.getByLabelText('Teléfono'), '11-4444-2222');
    await user.click(screen.getByRole('button', {name: 'Guardar cliente'}));
    await screen.findByText('Laura');
    expect(screen.getByText(/11-4444-2222/)).toBeTruthy();

    await user.click(screen.getByRole('button', {name: 'Editar Laura'}));
    await user.clear(screen.getByLabelText('Teléfono'));
    await user.type(screen.getByLabelText('Teléfono'), '11-9999-8888');
    await user.click(screen.getByRole('button', {name: 'Guardar cambios'}));
    await waitFor(() => expect(screen.getByText(/11-9999-8888/)).toBeTruthy());

    await user.click(screen.getByRole('button', {name: 'Eliminar Laura'}));
    await waitFor(() => expect(screen.queryByText('Laura')).toBeNull());

    await user.click(within(nav).getByRole('button', {name: 'Mis datos'}));
    const mainArea = screen.getByRole('main');
    await user.click(within(mainArea).getByRole('button', {name: 'Cerrar sesión'}));
    expect(await screen.findByRole('button', {name: 'Ingresar'})).toBeTruthy();
  });

  it('muestra la marca Cuenta Propia sin rayo y el slogan en ingreso y navegación', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ok: false, status: 401, text: async () => ''})
      .mockResolvedValueOnce({ok: true, status: 204})
      .mockImplementation(async (path: string) => {
        if (path === '/api/profile') return jsonResponse({business_name: '', phone: '', validity_days: 15});
        return jsonResponse([]);
      });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    render(<App/>);

    const loginHeading = await screen.findByRole('heading', {level: 1});
    expect(loginHeading.textContent).toBe('Cuenta Propia');
    expect(screen.getByText('De ahora en más, trabajá por cuenta propia')).toBeTruthy();
    expect(document.title).toBe('Cuenta Propia');

    await user.type(screen.getByLabelText('Usuario'), 'oficio@example.com');
    await user.type(screen.getByLabelText('Contraseña'), 'clave-segura-12');
    await user.click(screen.getByRole('button', {name: 'Ingresar'}));

    await screen.findByRole('heading', {name: 'Tus trabajos', level: 2});
    expect(screen.getByRole('heading', {level: 1}).textContent).toBe('Cuenta Propia');
    expect(screen.getByText('CUENTA PROPIA')).toBeTruthy();
    expect(screen.getByText('De ahora en más, trabajá por cuenta propia')).toBeTruthy();
    expect(document.title).toBe('Tus trabajos · Cuenta Propia');
  });
});
