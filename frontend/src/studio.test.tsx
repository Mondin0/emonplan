// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {App} from './main';
import {buildBoardPdfBytes, buildBoardSvg, slugifyBoardName} from './studioExport';

const draftKey = 'cuentapropia.studio.v1';
const slot = (position: number, occupancy = 'libre') =>
  screen.getByRole('button', {name: `Posición ${position}: ${occupancy}`});
const button = (name: string | RegExp) => screen.getByRole('button', {name});
const breaker = 'Térmica, posición 1, L1 superior';
const neutral = 'Bornera N, posición 5, N superior';
const earth = 'Bornera PE, posición 7, PE inferior';
const path = (index: number) => screen.getByTestId(`studio-wire-${index}`).getAttribute('d');

async function openStudio() {
  const user = userEvent.setup();
  vi.stubGlobal('fetch', vi.fn(async () => ({ok: true, status: 200, json: async () => []})));
  render(<App />);
  await user.click(await screen.findByRole('button', {name: 'Mis datos'}));
  await user.click(await screen.findByRole('button', {name: 'Modo avanzado'}));
  await user.click(await screen.findByRole('button', {name: /^Studio avanzado/}));
  return user;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('abre Studio con un gabinete DIN vacío y las cuatro familias de montaje', async () => {
  await openStudio();

  expect(screen.getByRole('heading', {name: 'Studio avanzado'})).toBe(document.activeElement);
  expect(screen.getByRole('heading', {name: 'Gabinete DIN'})).toBeTruthy();
  expect(screen.getAllByRole('button', {name: /^Posición \d+: libre$/})).toHaveLength(12);
  expect(screen.getByLabelText('Nombre del proyecto')).toHaveProperty('value', 'Tablero sin título');
  expect(screen.getByLabelText('Tipo de alimentación')).toHaveProperty('value', 'monofasico');
  const catalog = within(screen.getByRole('region', {name: 'Montar'}));
  for (const name of [/Térmica.*2 módulos/, /Diferencial.*2 módulos/, /Bornera N.*1 módulo/, /Bornera PE.*1 módulo/]) {
    expect(catalog.getByRole('button', {name})).toBeTruthy();
  }
});

it('recupera los datos del proyecto y el montaje al volver a abrir Studio', async () => {
  const user = await openStudio();
  const name = screen.getByLabelText('Nombre del proyecto');
  await user.clear(name);
  await user.type(name, 'Tablero del taller');
  await user.selectOptions(screen.getByLabelText('Tipo de alimentación'), 'trifasico');
  await user.click(screen.getByRole('button', {name: /Térmica.*2 módulos/}));
  await user.click(slot(11));
  expect(slot(11, 'Térmica')).toBeTruthy();
  expect(slot(12, 'Térmica')).toBeTruthy();

  cleanup();
  await openStudio();
  expect(screen.getByLabelText('Nombre del proyecto')).toHaveProperty('value', 'Tablero del taller');
  expect(screen.getByLabelText('Tipo de alimentación')).toHaveProperty('value', 'trifasico');
  expect(slot(11, 'Térmica')).toBeTruthy();
  expect(slot(12, 'Térmica')).toBeTruthy();
  expect(screen.getByText('Guardado en este navegador')).toBeTruthy();
});

it('rechaza desbordes y solapamientos y conserva la identidad al mover una pieza', async () => {
  const user = await openStudio();
  await user.click(screen.getByRole('button', {name: /Térmica.*2 módulos/}));
  await user.click(slot(12));
  expect(screen.getByText('La pieza no cabe en esa posición.')).toBeTruthy();
  expect(slot(12)).toBeTruthy();
  await user.click(slot(11));
  const before = localStorage.getItem(draftKey)!;
  const originalId = JSON.parse(before).components[0].id;

  await user.click(screen.getByRole('button', {name: /Bornera N.*1 módulo/}));
  await user.click(slot(12, 'Térmica'));
  expect(screen.getByText('Hay posiciones ocupadas en ese destino.')).toBeTruthy();
  expect(localStorage.getItem(draftKey)).toBe(before);
  await user.click(slot(9));

  await user.click(screen.getByRole('button', {name: 'Mover Térmica, posiciones 11–12'}));
  await user.click(slot(9, 'Bornera N'));
  expect(screen.getByText('Hay posiciones ocupadas en ese destino.')).toBeTruthy();
  expect(slot(12, 'Térmica')).toBeTruthy();
  await user.click(slot(10));
  expect(slot(10, 'Térmica')).toBeTruthy();
  expect(slot(11, 'Térmica')).toBeTruthy();
  expect(slot(12)).toBeTruthy();
  expect(slot(9, 'Bornera N')).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(draftKey)!).components[0].id).toBe(originalId);
});

it('mantiene las ediciones visibles y avisa si el navegador bloquea el guardado', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {throw new DOMException('Bloqueado', 'QuotaExceededError');});
  const user = await openStudio();
  await user.selectOptions(screen.getByLabelText('Tipo de alimentación'), 'trifasico');

  expect(screen.getByLabelText('Tipo de alimentación')).toHaveProperty('value', 'trifasico');
  expect(screen.getByText('No se pudo guardar el borrador en este navegador.')).toBeTruthy();
});

it('ST-03 conecta bornes distintos, edita el tramo y recupera su recorrido al mover y recargar', async () => {
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero existente',
    supply: 'monofasico',
    components: [{id: 1, kind: 'breaker', position: 1}, {id: 2, kind: 'neutral', position: 5}],
    segments: [],
  }));
  const user = await openStudio();
  await user.click(button('Conectar'));
  await user.click(button(breaker));
  await user.click(button(breaker));
  expect(screen.queryByTestId('studio-wire-0')).toBeNull();
  await user.click(button(breaker));
  await user.click(button(neutral));
  const originalPath = path(0);
  expect(originalPath).toMatch(/^M\d+ \d+V\d+H\d+V\d+$/);
  const name = `${breaker} → ${neutral}`;
  expect(button(name).getAttribute('aria-pressed')).toBe('true');
  await user.selectOptions(screen.getByLabelText('Color'), 'azul');
  await user.type(screen.getByLabelText('Sección nominal (mm²)'), '2.5');
  await user.tab();
  expect(path(0)).toBe(originalPath);

  await user.click(button('Montar'));
  await user.click(button('Mover Térmica, posiciones 1–2'));
  await user.click(slot(3));
  cleanup();
  const reopened = await openStudio();
  await reopened.click(button('Conectar'));
  await reopened.click(button(`Térmica, posición 3, L1 superior → ${neutral}`));
  expect(path(0)).not.toBe(originalPath);
  expect(screen.getByLabelText('Color')).toHaveProperty('value', 'azul');
  expect(screen.getByLabelText('Sección nominal (mm²)')).toHaveProperty('value', '2.5');
  expect(JSON.parse(localStorage.getItem(draftKey)!).segments[0]).toMatchObject({
    from: {componentId: 1, terminal: 'L1'}, to: {componentId: 2, terminal: 'N'},
  });
});

it('ST-04 elimina la pieza y sus dos tramos, y ST-03 permite quitar solo el tramo seleccionado', async () => {
  const from = {componentId: 1, terminal: 'L1'};
  const to = {componentId: 2, terminal: 'N'};
  const pe = {componentId: 3, terminal: 'PE', side: 'bottom'};
  const kept = {from: to, to: pe, color: 'verde-amarillo', section: 4};
  const parts = [
    {id: 1, kind: 'breaker', position: 1},
    {id: 2, kind: 'neutral', position: 5},
    {id: 3, kind: 'earth', position: 7},
  ];
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero existente', supply: 'monofasico', components: parts,
    segments: [
      {from, to, color: 'azul', section: 2.5},
      {from: pe, to: from, color: 'marron', section: 1.5},
      kept,
    ],
  }));
  const user = await openStudio();
  await user.click(button('Mover Térmica, posiciones 1–2'));
  await user.click(button('Quitar Térmica'));
  expect(slot(1)).toBeTruthy();
  expect(slot(2)).toBeTruthy();
  const saved = () => JSON.parse(localStorage.getItem(draftKey)!);
  expect(saved().components).toEqual(parts.slice(1));
  expect(saved().segments).toEqual([kept]);

  await user.click(button('Conectar'));
  await user.click(button(earth));
  await user.click(button('Bornera N, posición 5, N inferior'));
  expect(screen.getAllByTestId(/^studio-wire-/)).toHaveLength(2);
  await user.click(button('Eliminar tramo'));
  expect(screen.getAllByTestId(/^studio-wire-/)).toHaveLength(1);
  expect(saved().segments).toEqual([kept]);
  expect(button(`${neutral} → ${earth}`)).toBeTruthy();
});

it('conserva los datos de un tramo guardado por versiones anteriores al mover una pieza', async () => {
  const segments = [{from: {componentId: 1, terminal: 'L1'}, to: {componentId: 2, terminal: 'N'}, color: 'azul', section: 2.5}];
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero existente',
    supply: 'monofasico',
    components: [{id: 1, kind: 'breaker', position: 1}, {id: 2, kind: 'neutral', position: 5}],
    segments,
  }));
  const user = await openStudio();
  await user.click(screen.getByRole('button', {name: 'Mover Térmica, posiciones 1–2'}));
  await user.click(slot(3));

  const draft = JSON.parse(localStorage.getItem(draftKey)!);
  expect(draft.components[0]).toEqual({id: 1, kind: 'breaker', position: 3});
  expect(draft.segments).toEqual(segments);
});

function saveHistoryExample() {
  const from = {componentId: 1, terminal: 'L1'};
  const to = {componentId: 2, terminal: 'N'};
  const pe = {componentId: 3, terminal: 'PE', side: 'bottom'};
  const draft = {
    name: 'Tablero existente', supply: 'monofasico',
    components: [
      {id: 1, kind: 'breaker', position: 1}, {id: 2, kind: 'neutral', position: 5},
      {id: 3, kind: 'earth', position: 7}, {id: 4, kind: 'breaker', position: 9},
      {id: 5, kind: 'differential', position: 11},
    ],
    segments: [
      {from, to, color: 'azul', section: 2.5},
      {from: pe, to: from, color: 'azul', section: 2.5},
      {from: to, to: pe, color: 'ninguno', section: null},
    ],
  };
  localStorage.setItem(draftKey, JSON.stringify(draft));
  return draft;
}

const undo = () => button('Deshacer');
const redo = () => button('Rehacer');
const savedDraft = () => JSON.parse(localStorage.getItem(draftKey)!);
const materialsMode = () => within(screen.getByRole('group', {name: 'Modo del tablero'})).getByRole('button', {name: 'Materiales'});
const materialRow = (name: RegExp) => within(screen.getByRole('region', {name: 'Materiales'})).getByRole('row', {name});

it('ST-01.3 conserva el historial de la sesión cuando falla el guardado', async () => {
  const original = saveHistoryExample();
  const user = await openStudio();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Cuota agotada', 'QuotaExceededError');
  });

  await user.click(button(/Bornera N.*1 módulo/));
  await user.click(slot(3));
  expect(slot(3, 'Bornera N')).toBeTruthy();
  expect(screen.getByText('No se pudo guardar el borrador en este navegador.').getAttribute('role')).toBe('status');
  await user.click(undo());
  expect(slot(3)).toBeTruthy();
  await user.click(redo());
  expect(slot(3, 'Bornera N')).toBeTruthy();
  expect(savedDraft()).toEqual(original);

  cleanup();
  await openStudio();
  expect(slot(3)).toBeTruthy();
  expect(slot(1, 'Térmica')).toBeTruthy();
  expect(undo().getAttribute('aria-disabled')).toBe('true');
  expect(redo().getAttribute('aria-disabled')).toBe('true');
});

it('ST-02 lleva el foco al primer destino válido al montar o mover con teclado', async () => {
  const original = saveHistoryExample();
  localStorage.setItem(draftKey, JSON.stringify({...original, components: original.components.slice(0, 1), segments: []}));
  const user = await openStudio();
  const catalogPart = button(/Diferencial.*2 módulos/);
  catalogPart.focus();
  await user.keyboard(' ');
  expect(document.activeElement).toBe(slot(3));
  await user.keyboard('{Enter}');
  const mountedPart = button('Mover Diferencial, posiciones 3–4');
  mountedPart.focus();
  await user.keyboard('{Enter}');
  expect(document.activeElement).toBe(slot(3, 'Diferencial'));
  await user.tab();
  await user.tab();
  await user.tab();
  await user.keyboard('{Enter}');
  expect(slot(6, 'Diferencial')).toBeTruthy();
});

it('ST-03.3 conserva una sección inválida y permite corregirla o vaciarla sin modificar el historial antes de tiempo', async () => {
  const original = saveHistoryExample();
  const user = await openStudio();
  await user.click(button('Conectar'));
  const firstWire = button(`${breaker} → ${neutral}`);
  await user.click(firstWire);
  const section = screen.getByLabelText('Sección nominal (mm²)');

  await user.clear(section);
  await user.type(section, '2,5x');
  await user.tab();
  expect(section).toHaveProperty('value', '2,5x');
  expect(section.getAttribute('aria-invalid')).toBe('true');
  const description = document.getElementById(section.getAttribute('aria-describedby')!);
  expect(description?.textContent).toMatch(/mayor que cero/);
  expect(savedDraft()).toEqual(original);
  expect(undo().getAttribute('aria-disabled')).toBe('true');

  await user.click(button(`${earth.replace('superior', 'inferior')} → ${breaker}`));
  expect(section).toHaveProperty('value', '2.5');
  expect(section.getAttribute('aria-invalid')).toBe('false');
  await user.click(firstWire);
  await user.clear(section);
  await user.tab();
  expect(savedDraft().segments[0]).toEqual({...original.segments[0], section: null});
});

it('ST-05.1 confirma con Enter sin perder el foco y guarda una sola operación al salir', async () => {
  const original = saveHistoryExample();
  const user = await openStudio();
  await user.click(button('Conectar'));
  await user.click(button(`${breaker} → ${neutral}`));
  const section = screen.getByLabelText('Sección nominal (mm²)');
  await user.clear(section);
  await user.type(section, '4{Enter}');
  expect(document.activeElement).toBe(section);
  expect(savedDraft().segments[0].section).toBe(4);
  await user.tab();
  await user.click(undo());
  expect(savedDraft()).toEqual(original);
  expect(undo().getAttribute('aria-disabled')).toBe('true');
  await user.click(redo());
  expect(savedDraft().segments[0].section).toBe(4);
  expect(redo().getAttribute('aria-disabled')).toBe('true');
});

it('ST-05.1 deshace y rehace el movimiento y la sección confirmada como acciones completas', async () => {
  const original = saveHistoryExample();
  const user = await openStudio();
  await user.click(button('Conectar'));
  const originalPath = path(0);
  await user.click(button('Montar'));
  await user.click(button('Mover Térmica, posiciones 1–2'));
  await user.click(slot(3));
  await user.click(button('Conectar'));
  const movedPath = path(0);
  expect(movedPath).not.toBe(originalPath);
  await user.click(button(`Térmica, posición 3, L1 superior → ${neutral}`));
  const section = screen.getByLabelText('Sección nominal (mm²)');
  await user.clear(section);
  await user.type(section, '14.5{Enter}');
  expect(savedDraft().segments[0]).toEqual({...original.segments[0], section: 14.5});

  await user.click(undo());
  expect(savedDraft().segments[0]).toEqual(original.segments[0]);
  expect(path(0)).toBe(movedPath);
  await user.click(undo());
  expect(savedDraft()).toEqual(original);
  expect(path(0)).toBe(originalPath);
  expect(undo().getAttribute('aria-disabled')).toBe('true');
  await user.click(redo());
  expect(path(0)).toBe(movedPath);
  await user.click(redo());
  expect(savedDraft().segments[0]).toEqual({...original.segments[0], section: 14.5});
});

it('ST-05.3 conserva Rehacer tras una maniobra inválida y lo descarta al montar otra pieza', async () => {
  const user = await openStudio();
  await user.click(button(/Térmica.*2 módulos/));
  await user.click(slot(1));
  await user.click(undo());
  expect(slot(1)).toBeTruthy();
  await user.click(button(/Diferencial.*2 módulos/));
  await user.click(slot(12));
  expect(redo().getAttribute('aria-disabled')).toBe('false');
  await user.click(slot(3));
  expect(slot(3, 'Diferencial')).toBeTruthy();
  expect(redo().getAttribute('aria-disabled')).toBe('true');
  await user.click(redo());
  expect(slot(1)).toBeTruthy();
  expect(slot(3, 'Diferencial')).toBeTruthy();
});

it('ST-06.1 y ST-06.2 agrupa piezas y tramos, y separa los tramos al cambiar una sección', async () => {
  saveHistoryExample();
  const user = await openStudio();
  await user.click(materialsMode());
  expect(materialRow(/^Térmica.*2 módulos.*2$/)).toBeTruthy();
  expect(materialRow(/^Diferencial.*2 módulos.*1$/)).toBeTruthy();
  expect(materialRow(/^Azul.*2,5 mm².*2\s+\d+,\d+\s*m/)).toBeTruthy();
  expect(materialRow(/^Sin asignar.*Sin sección.*1\s+\d+,\d+\s*m/)).toBeTruthy();
  await user.click(button('Conectar'));
  await user.click(button(`${breaker} → ${neutral}`));
  const section = screen.getByLabelText('Sección nominal (mm²)');
  await user.clear(section);
  await user.type(section, '4');
  await user.click(materialsMode());
  expect(materialRow(/^Azul.*2,5 mm².*1\s+\d+,\d+\s*m/)).toBeTruthy();
  expect(materialRow(/^Azul.*4 mm².*1\s+\d+,\d+\s*m/)).toBeTruthy();
});

it('ST-05.2 y ST-06.3 recupera la pieza y sus dos tramos desde Materiales y guarda el resultado', async () => {
  const original = saveHistoryExample();
  const user = await openStudio();
  await user.click(button('Mover Térmica, posiciones 1–2'));
  await user.click(button('Quitar Térmica'));
  const removed = {...original, components: original.components.slice(1), segments: original.segments.slice(2)};
  expect(savedDraft()).toEqual(removed);
  await user.click(materialsMode());
  expect(materialRow(/^Térmica.*2 módulos.*1$/)).toBeTruthy();
  expect(screen.queryByRole('row', {name: /^Azul/})).toBeNull();
  await user.click(undo());
  expect(savedDraft()).toEqual(original);
  expect(materialRow(/^Térmica.*2 módulos.*2$/)).toBeTruthy();
  expect(materialRow(/^Azul.*2,5 mm².*2\s+\d+,\d+\s*m/)).toBeTruthy();
  await user.click(redo());
  expect(savedDraft()).toEqual(removed);
  expect(screen.queryByRole('row', {name: /^Azul/})).toBeNull();
  await user.click(undo());

  cleanup();
  const reopened = await openStudio();
  await reopened.click(materialsMode());
  expect(materialRow(/^Térmica.*2 módulos.*2$/)).toBeTruthy();
  expect(materialRow(/^Azul.*2,5 mm².*2\s+\d+,\d+\s*m/)).toBeTruthy();
  expect(undo().getAttribute('aria-disabled')).toBe('true');
  expect(redo().getAttribute('aria-disabled')).toBe('true');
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

function parseOrthogonalPoints(d: string) {
  const tokens = d.match(/[MHV]|-?\d+(?:\.\d+)?/g) ?? [];
  const points: Array<{x: number; y: number}> = [];
  let i = 0;
  let x = 0;
  let y = 0;
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M') {
      x = Number(tokens[i++]);
      y = Number(tokens[i++]);
      points.push({x, y});
    } else if (cmd === 'H') {
      x = Number(tokens[i++]);
      points.push({x, y});
    } else if (cmd === 'V') {
      y = Number(tokens[i++]);
      points.push({x, y});
    }
  }
  return points;
}

it('SP2-01 edita recorridos ortogonales con quiebres, los persiste y soporta Deshacer/Rehacer y restablecer', async () => {
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero rutas',
    supply: 'monofasico',
    components: [
      {id: 1, kind: 'breaker', position: 1},
      {id: 2, kind: 'neutral', position: 5},
    ],
    segments: [
      {from: {componentId: 1, terminal: 'L1'}, to: {componentId: 2, terminal: 'N'}, color: 'marron', section: 2.5},
    ],
  }));

  const user = await openStudio();
  await user.click(button('Conectar'));
  const originalPath = path(0)!;
  await user.click(button(`${breaker} → ${neutral}`));

  const addBend = button('Agregar quiebre');
  const removeBend = button('Quitar último quiebre');
  const resetRoute = button('Restablecer ruta automática');
  expect(removeBend.getAttribute('aria-disabled')).toBe('true');
  expect(resetRoute.getAttribute('aria-disabled')).toBe('true');

  await user.click(addBend);
  const bentPath = path(0)!;
  expect(bentPath).not.toBe(originalPath);
  const bentPoints = parseOrthogonalPoints(bentPath);
  expect(bentPoints.length).toBe(6);
  for (let i = 1; i < bentPoints.length; i++) {
    expect(bentPoints[i].x === bentPoints[i - 1].x || bentPoints[i].y === bentPoints[i - 1].y).toBe(true);
  }
  expect(savedDraft().segments[0].waypoints).toHaveLength(4);
  expect(removeBend.getAttribute('aria-disabled')).toBe('false');
  expect(resetRoute.getAttribute('aria-disabled')).toBe('false');

  // Desplazar segmento horizontal seleccionado desde el inspector accesible.
  await user.click(button('Bajar tramo'));
  const nudgedPath = path(0)!;
  expect(nudgedPath).not.toBe(bentPath);
  expect(screen.getAllByTestId(/^studio-handle-/).length).toBeGreaterThanOrEqual(3);

  // Recargar y verificar persistencia exacta.
  cleanup();
  const reopened = await openStudio();
  await reopened.click(button('Conectar'));
  expect(path(0)).toBe(nudgedPath);
  await reopened.click(button(`${breaker} → ${neutral}`));

  // Deshacer/Rehacer sobre edición de quiebre.
  await reopened.click(button('Bajar tramo'));
  const nudgedTwice = path(0)!;
  expect(nudgedTwice).not.toBe(nudgedPath);
  await reopened.click(undo());
  expect(path(0)).toBe(nudgedPath);
  await reopened.click(redo());
  expect(path(0)).toBe(nudgedTwice);

  // Volver a seleccionar tras Rehacer, quitar último quiebre y restablecer ruta automática.
  await reopened.click(button(`${breaker} → ${neutral}`));
  await reopened.click(button('Quitar último quiebre'));
  expect(savedDraft().segments[0].waypoints).toHaveLength(2);
  await reopened.click(button('Restablecer ruta automática'));
  expect(savedDraft().segments[0].waypoints).toBeUndefined();
  expect(path(0)).toBe(originalPath);
});

it('SP2-02 restablece a ruta automática solo los tramos de la pieza movida y Deshacer recupera los quiebres', async () => {
  const custom1 = [{x: 50, y: 12}, {x: 250, y: 12}, {x: 250, y: 24}, {x: 450, y: 24}];
  const custom2 = [{x: 450, y: 18}, {x: 650, y: 18}];
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero mover',
    supply: 'monofasico',
    components: [
      {id: 1, kind: 'breaker', position: 1},
      {id: 2, kind: 'neutral', position: 5},
      {id: 3, kind: 'earth', position: 7},
    ],
    segments: [
      {from: {componentId: 1, terminal: 'L1'}, to: {componentId: 2, terminal: 'N'}, color: 'marron', section: 2.5, waypoints: custom1},
      {from: {componentId: 2, terminal: 'N'}, to: {componentId: 3, terminal: 'PE'}, color: 'verde-amarillo', section: 2.5, waypoints: custom2},
    ],
  }));

  const user = await openStudio();
  await user.click(button('Mover Térmica, posiciones 1–2'));
  await user.click(slot(3));

  expect(savedDraft().segments[0].waypoints).toBeUndefined();
  expect(savedDraft().segments[1].waypoints).toEqual(custom2);

  await user.click(undo());
  expect(savedDraft().components[0].position).toBe(1);
  expect(savedDraft().segments[0].waypoints).toEqual(custom1);
  expect(savedDraft().segments[1].waypoints).toEqual(custom2);
});

it('SP2-03 configura escala DIN y margen de reserva en Materiales, valida inválidos y persiste en localStorage y JSON', async () => {
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero escala',
    supply: 'trifasico',
    cabinet: 24,
    components: [
      {id: 1, kind: 'breaker', position: 1},
      {id: 2, kind: 'neutral', position: 13},
    ],
    segments: [
      {from: {componentId: 1, terminal: 'L1'}, to: {componentId: 2, terminal: 'N'}, color: 'azul', section: 2.5},
      {from: {componentId: 1, terminal: 'L2'}, to: {componentId: 2, terminal: 'N', side: 'bottom'}, color: 'azul', section: 2.5},
    ],
  }));

  let exportedBlob: Blob | null = null;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
    exportedBlob = blob as Blob;
    return 'blob:studio-scale';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  const user = await openStudio();
  await user.click(materialsMode());

  const scaleInput = screen.getByLabelText(/Escala DIN/i);
  const reserveInput = screen.getByLabelText(/Margen de reserva/i);
  expect(scaleInput).toHaveProperty('value', '18');
  expect(reserveInput).toHaveProperty('value', '20');
  expect(screen.getByText(/Estimación geométrica/i)).toBeTruthy();

  const rowBefore = materialRow(/^Azul.*2,5 mm²/).textContent!;
  const metersBefore = Number(/(\d+,\d+)\s*m(?!m)/.exec(rowBefore)![1].replace(',', '.'));
  expect(metersBefore).toBeGreaterThan(0);

  await user.clear(scaleInput);
  await user.type(scaleInput, '24');
  await user.tab();
  await user.clear(reserveInput);
  await user.type(reserveInput, '50');
  await user.tab();

  const rowAfter = materialRow(/^Azul.*2,5 mm²/).textContent!;
  const metersAfter = Number(/(\d+,\d+)\s*m(?!m)/.exec(rowAfter)![1].replace(',', '.'));
  expect(metersAfter).toBeGreaterThan(metersBefore);
  expect(savedDraft().moduleMm).toBe(24);
  expect(savedDraft().reservePercent).toBe(50);

  // Valores inválidos se rechazan sin dañar lo guardado.
  await user.clear(scaleInput);
  await user.type(scaleInput, '0');
  await user.tab();
  expect(scaleInput.getAttribute('aria-invalid')).toBe('true');
  expect(savedDraft().moduleMm).toBe(24);

  await user.clear(reserveInput);
  await user.type(reserveInput, '150');
  await user.tab();
  expect(reserveInput.getAttribute('aria-invalid')).toBe('true');
  expect(savedDraft().reservePercent).toBe(50);

  // Exportar e importar JSON preserva escala y margen.
  await user.click(button('Exportar JSON'));
  const exportedText = await exportedBlob!.text();
  expect(JSON.parse(exportedText)).toMatchObject({moduleMm: 24, reservePercent: 50});

  cleanup();
  localStorage.clear();
  const user2 = await openStudio();
  const fileInput = screen.getByLabelText('Importar JSON') as HTMLInputElement;
  await user2.upload(fileInput, new File([exportedText], 'escala.json', {type: 'application/json'}));
  await user2.click(materialsMode());
  expect(screen.getByLabelText(/Escala DIN/i)).toHaveProperty('value', '24');
  expect(screen.getByLabelText(/Margen de reserva/i)).toHaveProperty('value', '50');
});

it('SP2-04 suma cables estimados a la obra en unidad m redondeados a múltiplos de 0,5 m sin pisar precios existentes', async () => {
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero cables obra',
    supply: 'trifasico',
    cabinet: 24,
    components: [
      {id: 1, kind: 'breaker', position: 1, spec: '16A'},
      {id: 2, kind: 'neutral', position: 24},
    ],
    segments: [
      {from: {componentId: 1, terminal: 'L1'}, to: {componentId: 2, terminal: 'N'}, color: 'azul', section: 2.5},
      {from: {componentId: 1, terminal: 'L2', side: 'bottom'}, to: {componentId: 2, terminal: 'N', side: 'bottom'}, color: 'marron', section: 4},
      {from: {componentId: 1, terminal: 'L1', side: 'bottom'}, to: {componentId: 2, terminal: 'N'}, color: 'marron', section: 4},
    ],
  }));

  const calls: Array<{url: string; method: string; body?: any}> = [];
  let nextMaterialId = 60;
  let nextLineId = 300;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({url, method, body});

    if (url === '/api/me') return {ok: true, status: 200, json: async () => ({email: 'owner@test'})};
    if (url === '/api/profile') return {ok: true, status: 200, json: async () => ({business_name: '', phone: '', validity_days: 15})};
    if (url === '/api/projects' && method === 'GET') {
      return {ok: true, status: 200, json: async () => [{id: 8, name: 'Local Norte', client_id: 1, status: 'pendiente'}]};
    }
    if (url === '/api/materials' && method === 'GET') {
      return {ok: true, status: 200, json: async () => [
        {id: 20, name: 'Cable unipolar 2,5 mm² (Azul)', category: 'Cables', unit: 'm', price_cents: 80000, supplier: 'Distribuidora'},
      ]};
    }
    if (url === '/api/materials' && method === 'POST') {
      return {ok: true, status: 201, json: async () => ({id: nextMaterialId++, ...body})};
    }
    if (url === '/api/project-materials' && method === 'GET') {
      return {ok: true, status: 200, json: async () => [
        {id: 120, project_id: 8, material_id: 20, quantity: 1},
      ]};
    }
    if (url.startsWith('/api/project-materials') && method === 'PUT') {
      return {ok: true, status: 200, json: async () => ({id: 120, ...body})};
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
  await user.selectOptions(await screen.findByLabelText('Obra de destino'), '8');
  expect(screen.getByLabelText(/Incluir cables estimados/i)).toHaveProperty('checked', true);
  await user.click(button('Sumar a obra'));
  await screen.findByText(/sumados a Local Norte/i);

  // El cable azul existente mantiene precio y suma múltiplo de 0,5 m.
  expect(calls.some(c => c.url.startsWith('/api/materials/') && c.method === 'PUT')).toBe(false);
  const updatedAzul = calls.find(c => c.url === '/api/project-materials/120' && c.method === 'PUT');
  expect(updatedAzul?.body.quantity).toBeGreaterThanOrEqual(1.5);
  expect((updatedAzul?.body.quantity * 2) % 1).toBe(0);

  // El cable marrón nuevo se crea con category 'Cables', unit 'm' y price_cents 0.
  const createdMarron = calls
    .filter(c => c.url === '/api/materials' && c.method === 'POST')
    .map(c => c.body)
    .find(body => body.name === 'Cable unipolar 4 mm² (Marrón)');
  expect(createdMarron).toEqual({
    name: 'Cable unipolar 4 mm² (Marrón)',
    category: 'Cables',
    unit: 'm',
    price_cents: 0,
    supplier: '',
  });
  const createdLines = calls.filter(c => c.url === '/api/project-materials' && c.method === 'POST').map(c => c.body);
  const marronLine = createdLines.at(-1);
  expect(marronLine.quantity).toBeGreaterThanOrEqual(0.5);
  expect((marronLine.quantity * 2) % 1).toBe(0);
});

it('SP2-05 exporta PNG y PDF A4 offline desde Studio con texto técnico y sin llamadas al backend', async () => {
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero Principal Sur',
    supply: 'trifasico',
    cabinet: 24,
    moduleMm: 18,
    reservePercent: 20,
    components: [
      {id: 1, kind: 'breaker', position: 1, spec: '16A'},
      {id: 2, kind: 'neutral', position: 13},
    ],
    segments: [
      {
        from: {componentId: 1, terminal: 'L1'},
        to: {componentId: 2, terminal: 'N'},
        color: 'azul',
        section: 2.5,
        waypoints: [{x: 50, y: 12}, {x: -12, y: 12}, {x: -12, y: 332}, {x: 50, y: 332}],
      },
    ],
  }));

  const blobs: Array<{blob: Blob; filename: string}> = [];
  let pendingBlob: Blob | null = null;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
    pendingBlob = blob as Blob;
    return 'blob:studio-export';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (pendingBlob) blobs.push({blob: pendingBlob, filename: this.download});
  });

  // Simular rasterización de Canvas e Image en jsdom para probar el flujo completo de exportación.
  const fakeJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillStyle: '',
    fillRect: () => {},
    drawImage: () => {},
    scale: () => {},
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(cb => {
    cb(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], {type: 'image/png'}));
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(fakeJpeg);
  const OriginalImage = globalThis.Image;
  class MockImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal('Image', MockImage);

  try {
    const user = await openStudio();
    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    const callsBeforeExport = fetchMock.mock.calls.length;

    await user.click(button('Exportar PNG'));
    await screen.findByText(/PNG exportada/i);
    await user.click(button('Exportar PDF'));
    await screen.findByText(/PDF exportada/i);

    expect(fetchMock.mock.calls.length).toBe(callsBeforeExport);
    expect(blobs).toHaveLength(2);
    expect(blobs[0].filename).toBe('tablero-principal-sur.png');
    expect(blobs[0].blob.type).toBe('image/png');
    const pngHead = new Uint8Array(await blobs[0].blob.arrayBuffer()).slice(0, 4);
    expect(Array.from(pngHead)).toEqual([0x89, 0x50, 0x4e, 0x47]);

    expect(blobs[1].filename).toBe('tablero-principal-sur.pdf');
    expect(blobs[1].blob.type).toBe('application/pdf');
    const pdfText = new TextDecoder('latin1').decode(await blobs[1].blob.arrayBuffer());
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText).toContain('Tablero Principal Sur');
    expect(pdfText).toContain('16A');
    expect(pdfText).toContain('Estimaci');
    expect(pdfText).toContain('/DCTDecode');
  } finally {
    vi.stubGlobal('Image', OriginalImage);
  }
});

it('SP2-UX-01 genera PNG y PDF profesional sin tachar bornes, sin doble encabezado, con tilde, marca del instalador y A4 apaisado en 18 mód.', () => {
  expect(slugifyBoardName('Tablero sin título')).toBe('tablero-sin-titulo');
  expect(slugifyBoardName('Tablero Eléctrico Ñandú')).toBe('tablero-electrico-nandu');

  const sampleData = {
    name: 'Tablero Principal',
    supply: 'trifasico' as const,
    cabinet: 18 as const,
    columns: 18,
    rows: 1,
    moduleMm: 18,
    reservePercent: 20,
    installerName: 'Gabriel Electricidad',
    installerPhone: '11 5555-1234',
    parts: [
      {
        id: 1,
        kind: 'breaker1p',
        position: 1,
        width: 1,
        name: 'Térmica 1P',
        spec: '16A',
        label: 'Térmica 1P 16A',
        color: '#a86f23',
        terminals: ['L1'],
        isDifferential: false,
        isDps: false,
      },
    ],
    wires: [
      {points: [{x: 50, y: 32}, {x: 50, y: 5}, {x: 150, y: 5}, {x: 150, y: 32}], stroke: '#66c4ff', isGround: false},
    ],
    groupedComponents: [{label: 'Térmica 1P 16A', width: 1, count: 1}],
    groupedCables: [{label: 'Azul · Neutro', sectionText: '2,5 mm²', count: 1, estimatedMeters: 0.42, purchaseMeters: 0.5}],
    totalEstimatedMeters: 0.42,
    totalPurchaseMeters: 0.5,
  };

  const pngSvg = buildBoardSvg(sampleData);
  // Cables deben dibujarse ANTES que los bornes para no tachar L1/N/PE.
  const firstWireIdx = pngSvg.svg.indexOf('stroke="#66c4ff"');
  const firstTerminalIdx = pngSvg.svg.indexOf('>L1</text>');
  expect(firstWireIdx).toBeGreaterThan(-1);
  expect(firstTerminalIdx).toBeGreaterThan(firstWireIdx);
  // Pieza de 1 módulo conserva su amperaje 16A sin truncarlo.
  expect(pngSvg.svg).toContain('>16A</text>');
  // PNG incluye leyenda de cables.
  expect(pngSvg.svg).toContain('2,5 mm²');

  // SVG para PDF sin encabezado duplicado.
  const pdfSvg = buildBoardSvg(sampleData, {includeHeader: false, theme: 'print'});
  expect(pdfSvg.svg).not.toContain('Tablero Principal');

  const pdfBytes = buildBoardPdfBytes(sampleData, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 1800, 420);
  const pdfLatin1 = new TextDecoder('latin1').decode(pdfBytes);
  expect(pdfLatin1).toContain('FICHA T\xc9CNICA DE TABLERO DIN');
  expect(pdfLatin1).toContain('GABRIEL ELECTRICIDAD');
  expect(pdfLatin1).toContain('11 5555-1234');
  // 18 módulos usa A4 apaisado (841.89 x 595.28) para legibilidad.
  expect(pdfLatin1).toContain('/MediaBox [0 0 841.89 595.28]');
  expect(pdfLatin1).toContain('P\xe1gina 1 / 1');

  const defaultBrandPdfBytes = buildBoardPdfBytes(
    {...sampleData, installerName: undefined, installerPhone: undefined},
    new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    1800,
    420,
  );
  const defaultBrandLatin1 = new TextDecoder('latin1').decode(defaultBrandPdfBytes);
  expect(defaultBrandLatin1).toContain('CUENTA PROPIA \xb7 FICHA T\xc9CNICA DE TABLERO DIN');
  expect(defaultBrandLatin1).not.toContain('EMONPLAN');
});

it('migra borradores guardados previamente bajo emonplan.studio.v1 a cuentapropia.studio.v1', async () => {
  localStorage.setItem('emonplan.studio.v1', JSON.stringify({
    name: 'Tablero migrado',
    supply: 'monofasico',
    cabinet: 12,
    components: [{id: 1, kind: 'breaker', position: 1, spec: '20A'}],
    segments: [],
  }));
  await openStudio();
  expect((screen.getByLabelText('Nombre del proyecto') as HTMLInputElement).value).toBe('Tablero migrado');
  expect(localStorage.getItem(draftKey)).toContain('Tablero migrado');
  expect(localStorage.getItem('emonplan.studio.v1')).toBeNull();
});

it('SP2-UX-02 usa tiradores accesibles con flechas ↕/↔, limpia waypoints en cambio 24→18, preserva canal inter-riel y avisa al resetear', async () => {
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero rutas 24',
    supply: 'trifasico',
    cabinet: 24,
    components: [
      {id: 1, kind: 'breaker', position: 1},
      {id: 2, kind: 'neutral', position: 13},
    ],
    segments: [
      {from: {componentId: 1, terminal: 'L1'}, to: {componentId: 2, terminal: 'N'}, color: 'azul', section: 2.5},
    ],
  }));

  let exportedBlob: Blob | null = null;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
    exportedBlob = blob as Blob;
    return 'blob:studio-24-18';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  const user = await openStudio();
  await user.click(button('Conectar'));
  await user.click(button('Térmica, posición 1, L1 superior → Bornera N, posición 13, N superior'));

  // Tiradores accesibles con ↕ y ↔ y soporte de teclado.
  const h0 = screen.getByTestId('studio-handle-0');
  expect(h0.tagName).toBe('BUTTON');
  expect(h0.textContent).toContain('↕');
  const h1 = screen.getByTestId('studio-handle-1');
  expect(h1.textContent).toContain('↔');

  // Error de sección aparece antes de Recorrido ortogonal.
  const sectionInput = screen.getByLabelText('Sección nominal (mm²)');
  const routeHeading = screen.getByRole('heading', {name: 'Recorrido ortogonal'});
  const sectionErr = document.getElementById('studio-section-error')!;
  expect(Boolean(sectionInput.compareDocumentPosition(sectionErr) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  expect(Boolean(sectionErr.compareDocumentPosition(routeHeading) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

  // Agregar y quitar quiebre en tramo inter-riel (superior e inferior) preserva trunk y lane2.
  await user.click(button('Agregar quiebre'));
  expect(savedDraft().segments[0].waypoints).toHaveLength(6);
  await user.click(button('Quitar último quiebre'));
  const afterRemove = savedDraft().segments[0].waypoints;
  expect(afterRemove).toHaveLength(4);
  expect(afterRemove[1].x).toBeLessThan(0);
  expect(afterRemove[2].y).toBeGreaterThan(300);
  expect(afterRemove[3].y).toBeGreaterThan(300);

  await user.selectOptions(screen.getByLabelText('Segmento a mover'), '2');
  await user.click(button('Agregar quiebre'));
  expect(savedDraft().segments[0].waypoints).toHaveLength(6);
  await user.click(button('Quitar último quiebre'));
  const afterRemoveLower = savedDraft().segments[0].waypoints;
  expect(afterRemoveLower).toHaveLength(4);
  expect(afterRemoveLower[1].x).toBeLessThan(0);
  expect(afterRemoveLower[2].x).toBeLessThan(0);

  // Cambiar gabinete 24 -> 18 limpia waypoints rotos y produce JSON reimportable.
  await user.selectOptions(screen.getByLabelText('Tamaño de gabinete'), '18');
  expect(savedDraft().segments[0].waypoints).toBeUndefined();
  await user.click(button('Exportar JSON'));
  const exportedText = await exportedBlob!.text();
  const fileInput = screen.getByLabelText('Importar JSON') as HTMLInputElement;
  await user.upload(fileInput, new File([exportedText], 'tablero-18.json', {type: 'application/json'}));
  expect(screen.getByText('Tablero importado desde JSON.')).toBeTruthy();

  // Al mover una pieza con ruta manual, avisa que restableció rutas automáticas.
  await user.click(button('Conectar'));
  await user.click(button('Térmica, posición 1, L1 superior → Bornera N, posición 13, N superior'));
  await user.click(button('Agregar quiebre'));
  await user.click(button('Montar'));
  await user.click(button('Mover Térmica, posiciones 1–2'));
  await user.click(slot(3));
  expect(screen.getByText(/restableció la ruta automática/i)).toBeTruthy();
});

it('SP2-UX-03 excluye cables sin sección, permite modo reemplazar para no duplicar y muestra Volver a la obra', async () => {
  localStorage.setItem(draftKey, JSON.stringify({
    name: 'Tablero limpio',
    supply: 'monofasico',
    components: [
      {id: 1, kind: 'breaker', position: 1, spec: '16A'},
      {id: 2, kind: 'neutral', position: 5},
    ],
    segments: [
      {from: {componentId: 1, terminal: 'L1'}, to: {componentId: 2, terminal: 'N'}, color: 'ninguno', section: null},
    ],
  }));

  const calls: Array<{url: string; method: string; body?: any}> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({url, method, body});

    if (url === '/api/me') return {ok: true, status: 200, json: async () => ({email: 'owner@test'})};
    if (url === '/api/profile') return {ok: true, status: 200, json: async () => ({business_name: 'Electro Norte', phone: '11 4444-0000', validity_days: 15})};
    if (url === '/api/clients') return {ok: true, status: 200, json: async () => [{id: 1, name: 'Ana', phone: '111'}]};
    if (url === '/api/projects' && method === 'GET') {
      return {ok: true, status: 200, json: async () => [{id: 7, name: 'Casa Ana', client_id: 1, status: 'pendiente'}]};
    }
    if (url === '/api/quotations') return {ok: true, status: 200, json: async () => []};
    if (url === '/api/materials' && method === 'GET') {
      return {ok: true, status: 200, json: async () => [
        {id: 10, name: 'Térmica 16A', category: 'Tablero', unit: 'u', price_cents: 1500000, supplier: ''},
      ]};
    }
    if (url === '/api/materials' && method === 'POST') return {ok: true, status: 201, json: async () => ({id: 99, ...body})};
    if (url === '/api/project-materials' && method === 'GET') {
      return {ok: true, status: 200, json: async () => [{id: 77, project_id: 7, material_id: 10, quantity: 3}]};
    }
    if (url.startsWith('/api/project-materials') && method === 'PUT') return {ok: true, status: 200, json: async () => ({id: 77, ...body})};
    if (url === '/api/project-materials' && method === 'POST') return {ok: true, status: 201, json: async () => ({id: 78, ...body})};
    return {ok: true, status: 200, json: async () => []};
  });

  const user = userEvent.setup();
  vi.stubGlobal('fetch', fetchMock);
  render(<App />);
  // Entrar a Studio desde una obra real (QuoteWizard abre directo en Paso 2).
  await user.click(await screen.findByRole('button', {name: /Casa Ana/}));
  await user.click(await screen.findByRole('button', {name: /Abrir Studio avanzado/i}));

  // Debe mostrar botón Volver a Casa Ana de inmediato y mantener Trabajos activo en nav.
  expect(screen.getByRole('button', {name: /Volver a Casa Ana/i})).toBeTruthy();
  const nav = screen.getByRole('navigation', {name: 'Principal'});
  expect(within(nav).getByRole('button', {name: 'Trabajos'}).getAttribute('aria-current')).toBe('page');

  await user.click(materialsMode());
  // Como el único cable no tiene sección, el checkbox queda destildado y deshabilitado y avisa al usuario.
  const cablesCheck = screen.getByLabelText(/Incluir cables estimados/i) as HTMLInputElement;
  expect(cablesCheck.disabled).toBe(true);
  expect(cablesCheck.checked).toBe(false);
  expect(screen.getByText(/Asigná sección/i)).toBeTruthy();

  // Elegir modo Reemplazar cantidades para no duplicar la térmica ya cargada (tenía 3, tablero tiene 1 -> deja en 1).
  await user.selectOptions(screen.getByLabelText('Modo de envío'), 'replace');
  await user.click(button('Actualizar obra'));
  await screen.findByText(/actualizados en Casa Ana/i);

  const putLine = calls.find(c => c.url === '/api/project-materials/77' && c.method === 'PUT');
  expect(putLine?.body).toEqual({project_id: 7, material_id: 10, quantity: 1});
  expect(calls.some(c => c.url === '/api/materials' && c.method === 'POST' && /sin asignar/i.test(c.body.name))).toBe(false);
});
