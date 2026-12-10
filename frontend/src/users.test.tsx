// @vitest-environment jsdom
import {cleanup, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {App} from './main';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const jsonResponse = (data: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async (): Promise<unknown> => data,
  text: async (): Promise<string> => JSON.stringify(data),
});

const errorResponse = (status: number, message: string) => ({
  ok: false,
  status,
  json: async (): Promise<unknown> => ({error: message}),
  text: async (): Promise<string> => message,
});

describe('Registro y gestión de usuarios', () => {
  it('permite navegar a /registro, crear una cuenta nueva y entrar a Trabajos', async () => {
    const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === '/api/me') return errorResponse(401, 'unauthorized');
      if (path === '/api/register' && options?.method === 'POST') {
        const body = JSON.parse(String(options.body));
        return jsonResponse({id: 2, name: body.name, email: body.email, role: 'user', active: true}, 201);
      }
      if (path === '/api/profile') return jsonResponse({business_name: '', phone: '', validity_days: 15});
      return jsonResponse([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    render(<App/>);

    const registerLink = await screen.findByRole('link', {name: 'Crear cuenta'});
    await user.click(registerLink);

    expect(window.location.pathname).toBe('/registro');
    expect(await screen.findByRole('heading', {name: 'Crear cuenta', level: 2})).toBeTruthy();
    expect(document.title).toBe('Crear cuenta · Cuenta Propia');

    const nameInput = screen.getByLabelText('Nombre completo');
    const emailInput = screen.getByLabelText('Correo electrónico');
    const passInput = screen.getByLabelText('Contraseña') as HTMLInputElement;
    expect(passInput.getAttribute('autocomplete')).toBe('new-password');
    expect(passInput.type).toBe('password');

    await user.click(screen.getByRole('button', {name: 'Mostrar clave'}));
    expect(passInput.type).toBe('text');

    await user.type(nameInput, 'Laura Gómez');
    await user.type(emailInput, 'laura@example.com');
    await user.type(passInput, 'clave-segura-99');
    await user.click(screen.getByRole('button', {name: 'Crear cuenta'}));

    await screen.findByRole('heading', {name: 'Tus trabajos', level: 2});
    expect(window.location.pathname).toBe('/');
    const regCall = fetcher.mock.calls.find(([path, opts]) => path === '/api/register' && opts?.method === 'POST');
    expect(JSON.parse(String(regCall?.[1]?.body))).toEqual({
      name: 'Laura Gómez',
      email: 'laura@example.com',
      password: 'clave-segura-99',
    });

    // Usuario estándar no ve el botón de administración de usuarios en Mis datos
    const nav = screen.getByRole('navigation', {name: 'Principal'});
    await user.click(within(nav).getByRole('button', {name: 'Mis datos'}));
    expect(await screen.findByText('laura@example.com')).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Gestionar usuarios'})).toBeNull();
  });

  it('abre directamente la página de registro cuando la URL es /registro y muestra error si el correo existe', async () => {
    window.history.replaceState(null, '', '/registro');
    const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === '/api/me') return errorResponse(401, 'unauthorized');
      if (path === '/api/register' && options?.method === 'POST') {
        return errorResponse(409, 'Ya existe una cuenta registrada con ese correo.');
      }
      return jsonResponse([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    render(<App/>);

    await screen.findByRole('heading', {name: 'Crear cuenta', level: 2});
    await user.type(screen.getByLabelText('Nombre completo'), 'Laura');
    await user.type(screen.getByLabelText('Correo electrónico'), 'duplicado@example.com');
    await user.type(screen.getByLabelText('Contraseña'), 'clave-segura-99');
    await user.click(screen.getByRole('button', {name: 'Crear cuenta'}));

    expect((await screen.findByRole('alert')).textContent).toContain('Ya existe una cuenta registrada con ese correo.');
    await user.click(screen.getByRole('link', {name: 'Iniciar sesión'}));
    expect(window.location.pathname).toBe('/');
    expect(await screen.findByRole('button', {name: 'Ingresar'})).toBeTruthy();
  });

  it('permite al administrador crear, editar, desactivar y eliminar usuarios desde Mis datos → Usuarios', async () => {
    const users = [
      {id: 1, name: 'Admin', email: 'admin@example.com', role: 'admin', active: true, created_at: '2026-12-01T10:00:00Z'},
      {id: 2, name: 'Carlos', email: 'carlos@example.com', role: 'user', active: true, created_at: '2026-12-02T10:00:00Z'},
    ];
    let nextId = 3;
    const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      const body = options?.body ? JSON.parse(String(options.body)) : undefined;
      if (path === '/api/me') return jsonResponse({authenticated: true, user: users[0]});
      if (path === '/api/profile') return jsonResponse({business_name: '', phone: '', validity_days: 15});
      if (path === '/api/users' && method === 'GET') return jsonResponse([...users]);
      if (path === '/api/users' && method === 'POST') {
        const created = {id: nextId++, name: body.name, email: body.email, role: body.role, active: true, created_at: '2026-12-10T00:00:00Z'};
        users.push(created);
        return jsonResponse(created, 201);
      }
      const userMatch = /^\/api\/users\/(\d+)$/.exec(path);
      if (userMatch && method === 'PUT') {
        const id = Number(userMatch[1]);
        const idx = users.findIndex(u => u.id === id);
        if (idx >= 0) {
          users[idx] = {...users[idx], name: body.name, email: body.email, role: body.role, active: body.active};
          return jsonResponse(users[idx]);
        }
      }
      if (userMatch && method === 'DELETE') {
        const id = Number(userMatch[1]);
        const idx = users.findIndex(u => u.id === id);
        if (idx >= 0) users.splice(idx, 1);
        return {ok: true, status: 204};
      }
      return jsonResponse([]);
    });
    vi.stubGlobal('fetch', fetcher);
    vi.stubGlobal('confirm', vi.fn(() => true));
    const user = userEvent.setup();
    render(<App/>);

    const nav = await screen.findByRole('navigation', {name: 'Principal'});
    await user.click(within(nav).getByRole('button', {name: 'Mis datos'}));
    await user.click(await screen.findByRole('button', {name: 'Gestionar usuarios'}));

    await screen.findByRole('heading', {name: 'Usuarios', level: 2});
    expect(await screen.findByText('carlos@example.com')).toBeTruthy();

    // Crear nuevo usuario
    await user.click(screen.getByRole('button', {name: 'Agregar usuario'}));
    await user.type(screen.getByLabelText('Nombre completo'), 'Sofía Díaz');
    await user.type(screen.getByLabelText('Correo electrónico'), 'sofia@example.com');
    await user.selectOptions(screen.getByLabelText('Rol'), 'admin');
    await user.type(screen.getByLabelText('Contraseña'), 'sofia-segura-1');
    await user.click(screen.getByRole('button', {name: 'Crear usuario'}));

    expect(await screen.findByText('Sofía Díaz')).toBeTruthy();
    expect(screen.getByText('sofia@example.com')).toBeTruthy();

    // Desactivar a Carlos
    await user.click(screen.getByRole('button', {name: 'Desactivar Carlos'}));
    await waitFor(() => expect(screen.getByRole('button', {name: 'Activar Carlos'})).toBeTruthy());

    // Eliminar a Carlos
    await user.click(screen.getByRole('button', {name: 'Eliminar Carlos'}));
    await waitFor(() => expect(screen.queryByText('carlos@example.com')).toBeNull());
  });

  it('permite actualizar nombre, correo y contraseña desde Mi cuenta en Mis datos', async () => {
    let me = {id: 2, name: 'Laura', email: 'laura@example.com', role: 'user', active: true, created_at: '2026-12-01T00:00:00Z'};
    const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      const body = options?.body ? JSON.parse(String(options.body)) : undefined;
      if (path === '/api/me') return jsonResponse({authenticated: true, user: me});
      if (path === '/api/profile') return jsonResponse({business_name: '', phone: '', validity_days: 15});
      if (path === '/api/account' && method === 'PUT') {
        me = {...me, name: body.name, email: body.email};
        return jsonResponse(me);
      }
      if (path === '/api/account/password' && method === 'PUT') {
        return {ok: true, status: 204};
      }
      return jsonResponse([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    render(<App/>);

    const nav = await screen.findByRole('navigation', {name: 'Principal'});
    await user.click(within(nav).getByRole('button', {name: 'Mis datos'}));

    const nameField = await screen.findByLabelText('Nombre completo');
    await user.clear(nameField);
    await user.type(nameField, 'Laura Martínez');
    await user.click(screen.getByRole('button', {name: 'Guardar cuenta'}));
    expect(await screen.findByText('Cuenta actualizada.')).toBeTruthy();

    await user.type(screen.getByLabelText('Contraseña actual'), 'clave-vieja-1');
    await user.type(screen.getByLabelText('Nueva contraseña'), 'clave-nueva-2');
    await user.click(screen.getByRole('button', {name: 'Cambiar contraseña'}));
    expect(await screen.findByText('Contraseña actualizada.')).toBeTruthy();
  });
});
