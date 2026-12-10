// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {App} from './main';
import {buildBoardPdfBytes, buildBoardSvg, slugifyBoardName} from './studioExport';
import {
  breaker, button, draftKey, earth, materialRow, materialsMode, neutral, openStudio,
  parseOrthogonalPoints, path, redo, savedDraft, saveHistoryExample, slot, undo,
} from './studioTestHelpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('SP1-01 cambia entre gabinetes 12, 18 y 24 módulos (2 rieles), conecta entre rieles y bloquea achicar con piezas ocupadas', async () => {
  const user = await openStudio();
  const cabinet = screen.getByLabelText('Tamaño de gabinete');
  expect(cabinet).toHaveProperty('value', '12');

  await user.selectOptions(cabinet, '18');
  expect(screen.getAllByRole('button', {name: /^Posición \d+: libre$/})).toHaveLength(18);

  await user.selectOptions(cabinet, '24');
  expect(screen.getAllByRole('button', {name: /^Posición \d+: libre$/})).toHaveLength(24);
  expect(screen.getByText('0 de 24 módulos ocupados')).toBeTruthy();

  await user.click(button(/Térmica.*2 módulos/));
  await user.click(slot(1));
  await user.click(button(/Bornera N.*1 módulo/));
  await user.click(slot(13));
  expect(slot(13, 'Bornera N')).toBeTruthy();

  await user.click(button('Conectar'));
  await user.click(button(breaker));
  await user.click(button('Bornera N, posición 13, N superior'));
  const interRailPath = path(0);
  expect(interRailPath).toBeTruthy();
  const ys = [...interRailPath!.matchAll(/V(\d+)/g)].map(match => Number(match[1]));
  expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(200);

  await user.selectOptions(cabinet, '12');
  expect(cabinet).toHaveProperty('value', '24');
  expect(screen.getByText(/liberá las posiciones/i)).toBeTruthy();
  expect(slot(13, 'Bornera N')).toBeTruthy();

  cleanup();
  const reopened = await openStudio();
  expect(screen.getByLabelText('Tamaño de gabinete')).toHaveProperty('value', '24');
  expect(slot(1, 'Térmica')).toBeTruthy();
  expect(slot(13, 'Bornera N')).toBeTruthy();
  await reopened.click(button('Conectar'));
  expect(screen.getByTestId('studio-wire-0')).toBeTruthy();
});

it('SP1-02 monta catálogo ampliado, agrupa por atributo de compra y soporta Deshacer/Rehacer', async () => {
  const user = await openStudio();
  await user.selectOptions(screen.getByLabelText('Tamaño de gabinete'), '24');

  await user.click(button(/Térmica 4P.*4 módulos/));
  await user.click(slot(1));
  await user.click(button(/Diferencial 4P.*4 módulos/));
  await user.click(slot(5));
  await user.click(button(/Descargador DPS.*2 módulos/));
  await user.click(slot(9));
  await user.click(button(/Térmica 1P.*1 módulo/));
  await user.click(slot(11));
  await user.click(button(/Peine de distribución.*1 módulo/));
  await user.click(slot(12));

  await user.click(button(/^Térmica\s*2 módulos/));
  await user.click(slot(13));
  await user.click(button(/^Térmica\s*2 módulos/));
  await user.click(slot(15));

  await user.click(button('Mover Térmica, posiciones 13–14'));
  await user.selectOptions(screen.getByLabelText('Especificación de compra'), '16A');
  await user.click(button('Mover Térmica, posiciones 15–16'));
  await user.selectOptions(screen.getByLabelText('Especificación de compra'), '20A');

  await user.click(materialsMode());
  expect(materialRow(/^Térmica 16A.*2 módulos.*1$/)).toBeTruthy();
  expect(materialRow(/^Térmica 20A.*2 módulos.*1$/)).toBeTruthy();
  expect(materialRow(/^Térmica 4P.*4 módulos.*1$/)).toBeTruthy();
  expect(materialRow(/^Diferencial 4P.*4 módulos.*1$/)).toBeTruthy();
  expect(materialRow(/^Descargador DPS.*2 módulos.*1$/)).toBeTruthy();
  expect(materialRow(/^Térmica 1P.*1 módulo.*1$/)).toBeTruthy();
  expect(materialRow(/^Peine de distribución.*1 módulo.*1$/)).toBeTruthy();

  await user.click(undo());
  expect(materialRow(/^Térmica 16A.*2 módulos.*1$/)).toBeTruthy();
  expect(materialRow(/^Térmica\s+2 módulos DIN.*1$/)).toBeTruthy();
  expect(screen.queryByRole('row', {name: /^Térmica 20A/})).toBeNull();

  await user.click(redo());
  expect(materialRow(/^Térmica 20A.*2 módulos.*1$/)).toBeTruthy();
});

it('SP1-03 exporta e importa JSON válido y rechaza archivos corruptos o fuera de rango sin dañar el tablero', async () => {
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero principal',
    supply: 'trifasico',
    cabinet: 24,
    components: [
      {id: 1, kind: 'breaker', position: 1, spec: '16A'},
      {id: 2, kind: 'neutral', position: 13},
    ],
    segments: [{from: {componentId: 1, terminal: 'L1'}, to: {componentId: 2, terminal: 'N'}, color: 'azul', section: 2.5}],
  }));

  let exportedBlob: Blob | null = null;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
    exportedBlob = blob as Blob;
    return 'blob:studio-test';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  const user = await openStudio();
  await user.click(button('Exportar JSON'));
  expect(anchorClick).toHaveBeenCalledTimes(1);
  expect(exportedBlob).not.toBeNull();
  const exportedText = await exportedBlob!.text();
  const parsed = JSON.parse(exportedText);
  expect(parsed).toMatchObject({schemaVersion: 1, name: 'Tablero principal', supply: 'trifasico', cabinet: 24});

  // Abrir tablero diferente y probar rechazos antes de importar el válido.
  cleanup();
  localStorage.clear();
  const user2 = await openStudio();
  await user2.click(button(/Bornera PE.*1 módulo/));
  await user2.click(slot(2));
  const beforeImport = localStorage.getItem(draftKey);

  const fileInput = screen.getByLabelText('Importar JSON') as HTMLInputElement;
  const corruptFile = new File(['{no-valido'], 'roto.json', {type: 'application/json'});
  await user2.upload(fileInput, corruptFile);
  expect(screen.getByText(/no es un JSON válido/i)).toBeTruthy();
  expect(localStorage.getItem(draftKey)).toBe(beforeImport);
  expect(slot(2, 'Bornera PE')).toBeTruthy();

  const outOfRangeFile = new File([JSON.stringify({
    schemaVersion: 1,
    name: 'Invalido',
    supply: 'monofasico',
    cabinet: 12,
    components: [{id: 1, kind: 'neutral', position: 15}],
    segments: [],
  })], 'fuera-rango.json', {type: 'application/json'});
  await user2.upload(fileInput, outOfRangeFile);
  expect(screen.getByText(/no es un JSON válido/i)).toBeTruthy();
  expect(localStorage.getItem(draftKey)).toBe(beforeImport);

  const validFile = new File([exportedText], 'tablero.json', {type: 'application/json'});
  await user2.upload(fileInput, validFile);
  expect(screen.getByLabelText('Nombre del proyecto')).toHaveProperty('value', 'Tablero principal');
  expect(screen.getByLabelText('Tipo de alimentación')).toHaveProperty('value', 'trifasico');
  expect(screen.getByLabelText('Tamaño de gabinete')).toHaveProperty('value', '24');
  expect(slot(1, 'Térmica 16A')).toBeTruthy();
  expect(slot(13, 'Bornera N')).toBeTruthy();
  expect(savedDraft().components[0]).toEqual({id: 1, kind: 'breaker', position: 1, spec: '16A'});
});

it('SP1-04 suma componentes DIN y gabinete opcional a una obra sin pisar precios existentes y excluye cables', async () => {
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero cocina',
    supply: 'monofasico',
    components: [
      {id: 1, kind: 'breaker', position: 1, spec: '16A'},
      {id: 2, kind: 'breaker', position: 3, spec: '16A'},
      {id: 3, kind: 'dps', position: 5},
    ],
    segments: [
      {from: {componentId: 1, terminal: 'L1'}, to: {componentId: 3, terminal: 'L'}, color: 'azul', section: 2.5},
    ],
  }));

  const calls: Array<{url: string; method: string; body?: any}> = [];
  let nextMaterialId = 50;
  let nextLineId = 200;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({url, method, body});

    if (url === '/api/me') return {ok: true, status: 200, json: async () => ({email: 'owner@test'})};
    if (url === '/api/profile') return {ok: true, status: 200, json: async () => ({business_name: '', phone: '', validity_days: 15})};
    if (url === '/api/projects' && method === 'GET') {
      return {ok: true, status: 200, json: async () => [{id: 7, name: 'Casa López', client_id: 1, status: 'pendiente'}]};
    }
    if (url === '/api/materials' && method === 'GET') {
      return {ok: true, status: 200, json: async () => [
        {id: 10, name: 'Térmica 16A', category: 'Tablero', unit: 'u', price_cents: 1500000, supplier: 'Casa Luz'},
      ]};
    }
    if (url === '/api/materials' && method === 'POST') {
      return {ok: true, status: 201, json: async () => ({id: nextMaterialId++, ...body})};
    }
    if (url === '/api/project-materials' && method === 'GET') {
      return {ok: true, status: 200, json: async () => [
        {id: 99, project_id: 7, material_id: 10, quantity: 1},
      ]};
    }
    if (url.startsWith('/api/project-materials') && method === 'PUT') {
      return {ok: true, status: 200, json: async () => ({id: 99, ...body})};
    }
    if (url === '/api/project-materials' && method === 'POST') {
      return {ok: true, status: 201, json: async () => ({id: nextLineId++, ...body})};
    }
    return {ok: true, status: 200, json: async () => []};
  });

  const user = userEvent.setup();
  vi.stubGlobal('fetch', fetchMock);
  render(<App />);
  await user.click(await screen.findByRole('button', {name: 'Mis datos'}));
  await user.click(await screen.findByRole('button', {name: 'Modo avanzado'}));
  await user.click(await screen.findByRole('button', {name: /^Studio avanzado/}));

  await user.click(materialsMode());
  const workSelect = await screen.findByLabelText('Obra de destino');
  await user.selectOptions(workSelect, '7');
  expect(screen.getByLabelText(/Incluir gabinete DIN/i)).toHaveProperty('checked', true);
  const includeCables = screen.getByLabelText(/Incluir cables estimados/i);
  expect(includeCables).toHaveProperty('checked', true);
  await user.click(includeCables);
  expect(includeCables).toHaveProperty('checked', false);

  await user.click(button('Sumar a obra'));
  await screen.findByText(/sumados a Casa López/i);

  const createdMaterials = calls.filter(c => c.url === '/api/materials' && c.method === 'POST').map(c => c.body);
  expect(createdMaterials).toEqual([
    {name: 'Descargador DPS', category: 'Tablero', unit: 'u', price_cents: 0, supplier: ''},
    {name: 'Gabinete DIN 12 módulos', category: 'Tablero', unit: 'u', price_cents: 0, supplier: ''},
  ]);
  expect(calls.some(c => c.url.startsWith('/api/materials/') && c.method === 'PUT')).toBe(false);

  const updatedLine = calls.find(c => c.url === '/api/project-materials/99' && c.method === 'PUT');
  expect(updatedLine?.body).toEqual({project_id: 7, material_id: 10, quantity: 3});

  const createdLines = calls.filter(c => c.url === '/api/project-materials' && c.method === 'POST').map(c => c.body);
  expect(createdLines).toEqual([
    {project_id: 7, material_id: 50, quantity: 1},
    {project_id: 7, material_id: 51, quantity: 1},
  ]);

  // Evita doble envío silencioso y ofrece atajo directo para abrir la obra.
  expect(button('Ya sumado a esta obra').hasAttribute('disabled')).toBe(true);
  await user.click(button('Abrir Casa López'));
  await screen.findByRole('heading', {name: '¿Qué materiales lleva?'});
});

it('SP1-UX muestra edición de pieza montada arriba del catálogo, separa tramos inter-riel y avisa si no hay obras', async () => {
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero UX',
    supply: 'trifasico',
    cabinet: 24,
    components: [
      {id: 1, kind: 'breaker', position: 1},
      {id: 2, kind: 'neutral', position: 13},
      {id: 3, kind: 'earth', position: 14},
    ],
    segments: [
      {from: {componentId: 1, terminal: 'L1', side: 'bottom'}, to: {componentId: 2, terminal: 'N', side: 'top'}, color: 'azul', section: 4},
      {from: {componentId: 1, terminal: 'L2', side: 'bottom'}, to: {componentId: 3, terminal: 'PE', side: 'top'}, color: 'marron', section: 4},
    ],
  }));
  const user = await openStudio();
  await user.click(button('Mover Térmica, posiciones 1–2'));
  const catalogSection = screen.getByRole('region', {name: 'Montar'});
  const specSelect = within(catalogSection).getByLabelText('Especificación de compra');
  const catalogList = catalogSection.querySelector('ul')!;
  expect(Boolean(specSelect.compareDocumentPosition(catalogList) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

  await user.click(button('Conectar'));
  const p0 = path(0)!;
  const p1 = path(1)!;
  const trunk0 = /H(-?\d+)V/.exec(p0)?.[1];
  const trunk1 = /H(-?\d+)V/.exec(p1)?.[1];
  expect(trunk0).not.toBe(trunk1);

  await user.click(materialsMode());
  await screen.findByText(/Todavía no tenés obras creadas/i);

  const fsButton = button('Pantalla completa');
  expect(fsButton.getAttribute('aria-pressed')).toBe('false');
  await user.click(fsButton);
  expect(button('Salir de pantalla completa').getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelector('.studio.studio-fullscreen')).not.toBeNull();
  await user.keyboard('{Escape}');
  expect(document.querySelector('.studio.studio-fullscreen')).toBeNull();
  expect(button('Pantalla completa').getAttribute('aria-pressed')).toBe('false');
});

