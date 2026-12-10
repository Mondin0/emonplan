import React from 'react';
import {render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {vi} from 'vitest';
import {App} from './main';

export const draftKey = 'cuentapropia.studio.v1';
export const slot = (position: number, occupancy = 'libre') =>
  screen.getByRole('button', {name: `Posición ${position}: ${occupancy}`});
export const button = (name: string | RegExp) => screen.getByRole('button', {name});
export const breaker = 'Térmica, posición 1, L1 superior';
export const neutral = 'Bornera N, posición 5, N superior';
export const earth = 'Bornera PE, posición 7, PE inferior';
export const path = (index: number) => screen.getByTestId(`studio-wire-${index}`).getAttribute('d');

export async function openStudio() {
  const user = userEvent.setup();
  vi.stubGlobal('fetch', vi.fn(async () => ({ok: true, status: 200, json: async () => []})));
  render(React.createElement(App));
  await user.click(await screen.findByRole('button', {name: 'Mis datos'}));
  await user.click(await screen.findByRole('button', {name: 'Modo avanzado'}));
  await user.click(await screen.findByRole('button', {name: /^Studio avanzado/}));
  return user;
}

export function saveHistoryExample() {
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

export const undo = () => button('Deshacer');
export const redo = () => button('Rehacer');
export const savedDraft = () => JSON.parse(localStorage.getItem(draftKey)!);
export const materialsMode = () => within(screen.getByRole('group', {name: 'Modo del tablero'})).getByRole('button', {name: 'Materiales'});
export const materialRow = (name: RegExp) => within(screen.getByRole('region', {name: 'Materiales'})).getByRole('row', {name});

export function parseOrthogonalPoints(d: string) {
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
