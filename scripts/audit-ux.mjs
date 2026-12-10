#!/usr/bin/env node
/**
 * Cuenta Propia UX & Responsive Control Gate (sin capturas).
 * Audita geometría DOM/SVG, above-the-fold, ergonomía táctil, entregables PNG/PDF y cero errores
 * en 4 viewports reales (1280×720, 1024×768, 390×844 táctil y 360×740 táctil).
 *
 * Uso:
 *   node scripts/audit-ux.mjs                  # levanta Docker Compose efímero y lo destruye al terminar
 *   E2E_URL=http://... OWNER_EMAIL=... OWNER_PASSWORD=... node scripts/audit-ux.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../frontend/node_modules/playwright/index.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manageDocker = !process.env.E2E_URL;
const projectName = `cuentapropia-ux-gate-${randomBytes(4).toString('hex')}`;
const ownerEmail = process.env.OWNER_EMAIL || 'ux-gate@example.invalid';
const ownerPassword = process.env.OWNER_PASSWORD || randomBytes(16).toString('hex');
const composeEnv = {
  ...process.env,
  COMPOSE_PROJECT_NAME: projectName,
  POSTGRES_PASSWORD: randomBytes(16).toString('hex'),
  OWNER_EMAIL: ownerEmail,
  OWNER_PASSWORD: ownerPassword,
  PORT: '0',
  BIND_ADDR: '127.0.0.1',
};

const composeFiles = existsSync(resolve(repoRoot, 'compose.ci.yaml'))
  ? ['-f', 'compose.yaml', '-f', 'compose.ci.yaml']
  : ['-f', 'compose.yaml'];

function compose(args, capture = false) {
  return execFileSync('docker', ['compose', ...composeFiles, '--env-file', '/dev/null', ...args], {
    cwd: repoRoot,
    env: composeEnv,
    stdio: capture ? ['ignore', 'pipe', 'ignore'] : ['ignore', 'ignore', 'pipe'],
    encoding: 'utf8',
  });
}

function parseOrthogonalPoints(d) {
  const tokens = d.match(/[MHV]|-?\d+(?:\.\d+)?/g) ?? [];
  const pts = [];
  let i = 0;
  let x = 0;
  let y = 0;
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M') {
      x = Number(tokens[i++]);
      y = Number(tokens[i++]);
      pts.push({ x, y });
    } else if (cmd === 'H') {
      x = Number(tokens[i++]);
      pts.push({ x, y });
    } else if (cmd === 'V') {
      y = Number(tokens[i++]);
      pts.push({ x, y });
    } else {
      throw new Error(`Comando SVG no ortogonal "${cmd}" en ${d}`);
    }
  }
  for (let k = 1; k < pts.length; k++) {
    assert.ok(pts[k].x === pts[k - 1].x || pts[k].y === pts[k - 1].y, `Tramo diagonal en ${d}`);
  }
  return pts;
}

async function collectCommonControls(page, label) {
  const info = await page.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
    const smallControls = [];
    for (const el of document.querySelectorAll('.studio button, .studio .studio-file-btn, .studio .studio-check, .studio input:not([type="file"]):not([type="checkbox"]), .studio select')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.height < 43.5) {
        smallControls.push({
          tag: el.tagName,
          text: (el.textContent || el.getAttribute('aria-label') || el.id || '').trim().slice(0, 40),
          height: Math.round(r.height * 10) / 10,
        });
      }
    }
    const clipped = [];
    for (const box of document.querySelectorAll('.studio-inspector, .studio-project, .studio-project-summary')) {
      const br = box.getBoundingClientRect();
      if (br.width === 0 && br.height === 0) continue;
      for (const el of box.querySelectorAll('input, select, button')) {
        const er = el.getBoundingClientRect();
        if (er.width === 0 && er.height === 0) continue;
        if (er.right > br.right + 2 || er.left < br.left - 2) {
          clipped.push({
            id: el.id || (el.textContent || '').trim().slice(0, 30),
            elRight: Math.round(er.right),
            boxRight: Math.round(br.right),
          });
        }
      }
    }
    return { docOverflow, smallControls, clipped };
  });
  assert.ok(info.docOverflow <= 1, `[${label}] Desborde horizontal: ${info.docOverflow}px`);
  assert.deepEqual(info.smallControls, [], `[${label}] Controles < 44px`);
  assert.deepEqual(info.clipped, [], `[${label}] Controles recortados`);
  return info;
}

async function auditPageTargets(page, selector, label) {
  const info = await page.evaluate(sel => {
    const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
    const smallControls = [];
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.height < 43.5 || r.width < 43.5) {
        smallControls.push({
          tag: el.tagName,
          text: (el.textContent || el.getAttribute('aria-label') || el.id || '').trim().slice(0, 40),
          width: Math.round(r.width * 10) / 10,
          height: Math.round(r.height * 10) / 10,
        });
      }
    }
    return { docOverflow, smallControls };
  }, selector);
  assert.ok(info.docOverflow <= 1, `[${label}] Desborde horizontal: ${info.docOverflow}px`);
  assert.deepEqual(info.smallControls, [], `[${label}] Controles < 44x44px`);
  return info;
}

async function auditViewport(browser, base, storageState, cfg, errors, failedRequests) {
  // 1) Auditar página pública de registro (/registro) en el mismo viewport
  const guestCtx = await browser.newContext({
    viewport: { width: cfg.w, height: cfg.h },
    hasTouch: cfg.touch,
    isMobile: cfg.touch,
  });
  const guestPage = await guestCtx.newPage();
  guestPage.on('console', msg => {
    if (msg.type() === 'error' && !msg.text().includes('status of 401')) {
      errors.push(`[${cfg.name}/registro] console.error: ${msg.text()}`);
    }
  });
  guestPage.on('pageerror', err => errors.push(`[${cfg.name}/registro] pageerror: ${err.message}`));
  await guestPage.goto(`${base}/registro`);
  await guestPage.getByRole('heading', { name: 'Crear cuenta', level: 2 }).waitFor();
  await auditPageTargets(guestPage, '.login button, .login a, .login input', `${cfg.name}/registro`);
  await guestCtx.close();

  // 2) Auditar sesión autenticada (Mis datos, Usuarios y Studio avanzado)
  const ctx = await browser.newContext({
    storageState,
    viewport: { width: cfg.w, height: cfg.h },
    hasTouch: cfg.touch,
    isMobile: cfg.touch,
    acceptDownloads: true,
  });
  const page = await ctx.newPage();
  page.on('console', msg => {
    if (msg.type() === 'error' && !msg.text().includes('status of 401')) {
      errors.push(`[${cfg.name}] console.error: ${msg.text()}`);
    }
  });
  page.on('pageerror', err => errors.push(`[${cfg.name}] pageerror: ${err.message}`));
  page.on('response', res => {
    if (res.status() >= 400 && !res.url().includes('/api/me')) {
      failedRequests.push(`[${cfg.name}] ${res.status()} ${res.url()}`);
    }
  });

  await page.goto(base);
  await page.getByRole('navigation', { name: 'Principal' }).getByRole('button', { name: 'Mis datos', exact: true }).click();
  await page.getByRole('heading', { name: 'Mi cuenta' }).waitFor();
  await auditPageTargets(page, 'main button, main input, main select', `${cfg.name}/mis-datos`);
  await page.getByRole('button', { name: 'Gestionar usuarios', exact: true }).click();
  await page.getByRole('heading', { name: 'Usuarios', level: 2 }).waitFor();
  await page.getByRole('button', { name: 'Agregar usuario', exact: true }).click();
  await auditPageTargets(page, '.users-view button, .users-view input, .users-view select', `${cfg.name}/usuarios`);
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();

  await page.evaluate(cabinet => {
    localStorage.setItem('cuentapropia.studio.v1', JSON.stringify({
      name: 'Tablero Eléctrico Casa',
      supply: 'trifasico',
      cabinet,
      moduleMm: 18,
      reservePercent: 20,
      components: [
        { id: 1, kind: 'differential', position: 1, spec: '40A 30mA' },
        { id: 2, kind: 'breaker', position: 3, spec: '20A' },
        { id: 3, kind: 'breaker1p', position: 5, spec: '16A' },
        { id: 4, kind: 'dps', position: 6 },
        { id: 5, kind: 'neutral', position: cabinet === 24 ? 13 : 11 },
        { id: 6, kind: 'earth', position: cabinet === 24 ? 14 : 12 },
      ],
      segments: [
        { from: { componentId: 1, terminal: 'L' }, to: { componentId: 2, terminal: 'L1' }, color: 'marron', section: 4 },
        { from: { componentId: 1, terminal: 'N' }, to: { componentId: 5, terminal: 'N' }, color: 'azul', section: 4 },
        { from: { componentId: 3, terminal: 'L1', side: 'bottom' }, to: { componentId: 6, terminal: 'PE', side: 'bottom' }, color: 'verde-amarillo', section: 2.5 },
      ],
    }));
  }, cfg.cabinet);

  await page.reload();
  await page.getByRole('navigation', { name: 'Principal' }).getByRole('button', { name: 'Mis datos', exact: true }).click();
  await page.getByRole('button', { name: 'Modo avanzado', exact: true }).click();
  await page.getByRole('button', { name: /^Studio avanzado/ }).click();
  await page.getByRole('heading', { name: 'Gabinete DIN' }).waitFor();

  await collectCommonControls(page, `${cfg.name}/montar`);

  const montar = await page.evaluate(() => {
    const board = document.querySelector('.studio-board')?.getBoundingClientRect();
    const workspace = document.querySelector('.studio-workspace');
    const cols = workspace ? getComputedStyle(workspace).gridTemplateColumns.trim().split(/\s+/).length : 1;
    const parts = Array.from(document.querySelectorAll('.studio-part')).map(el => {
      const r = el.getBoundingClientRect();
      const span = el.querySelector('span');
      const sr = span?.getBoundingClientRect();
      const lh = span ? parseFloat(getComputedStyle(span).lineHeight) || 14 : 14;
      return {
        text: span?.textContent?.trim(),
        w: Math.round(r.width),
        labelLines: sr ? Math.round(sr.height / lh) : 0,
      };
    });
    return {
      boardTopY: board ? Math.round(board.top) : 9999,
      boardVisiblePx: board ? Math.max(0, Math.round(Math.min(board.bottom, window.innerHeight) - Math.max(board.top, 0))) : 0,
      workspaceCols: cols,
      parts,
    };
  });

  // Invariantes de above-the-fold y layout por clase de viewport
  assert.ok(
    montar.boardTopY <= cfg.maxBoardTopY,
    `[${cfg.name}] boardTopY=${montar.boardTopY}px supera el máximo ${cfg.maxBoardTopY}px`,
  );
  assert.equal(montar.workspaceCols, cfg.expectedCols, `[${cfg.name}] Columnas de workspace esperadas: ${cfg.expectedCols}`);
  for (const part of montar.parts) {
    assert.ok(part.labelLines <= 2, `[${cfg.name}] Pieza "${part.text}" rompió en ${part.labelLines} líneas (máx 2)`);
  }

  // Modo Conectar: tiradores 44x44, visibilidad del tablero al editar recorrido y arrastre sin scroll involuntario
  await page.getByRole('button', { name: 'Conectar', exact: true }).click();
  await page.getByRole('button', { name: /Diferencial 40A 30mA, posición 1, N superior →/ }).click();
  await page.getByRole('button', { name: cfg.touch ? 'Agregar quiebre rápido' : 'Agregar quiebre', exact: true }).click();
  await collectCommonControls(page, `${cfg.name}/conectar`);

  const conectar = await page.evaluate(isMobile => {
    const handles = Array.from(document.querySelectorAll('[data-testid^="studio-handle-"]')).map(el => {
      const r = el.getBoundingClientRect();
      return {
        id: el.getAttribute('data-testid'),
        w: Math.round(r.width),
        h: Math.round(r.height),
        text: (el.textContent || '').trim(),
      };
    });
    const activeRouteBar = isMobile
      ? document.querySelector('.studio-mobile-route-bar')
      : document.querySelector('.studio-route-nudge');
    const barVisible = activeRouteBar ? getComputedStyle(activeRouteBar).display !== 'none' : false;
    activeRouteBar?.scrollIntoView({ block: 'nearest' });
    const boardRect = document.querySelector('.studio-board')?.getBoundingClientRect();
    const boardVisibleWhenEditing = boardRect
      ? Math.max(0, Math.round(Math.min(boardRect.bottom, window.innerHeight) - Math.max(boardRect.top, 0)))
      : 0;
    return { handles, barVisible, boardVisibleWhenEditing };
  }, cfg.touch);

  assert.ok(conectar.handles.length >= 3, `[${cfg.name}] Deben existir tiradores del tramo`);
  for (const h of conectar.handles) {
    assert.ok(h.w >= 43 && h.h >= 43, `[${cfg.name}] Tirador ${h.id} < 44x44 (${h.w}x${h.h})`);
    assert.ok(h.text === '↕' || h.text === '↔', `[${cfg.name}] Tirador ${h.id} sin flecha ↕/↔`);
  }
  assert.ok(conectar.barVisible, `[${cfg.name}] Controles de recorrido no visibles`);
  assert.ok(
    conectar.boardVisibleWhenEditing >= 200,
    `[${cfg.name}] Edición a ciegas: solo ${conectar.boardVisibleWhenEditing}px del tablero visibles al editar recorrido`,
  );

  // Arrastrar tirador horizontal en vivo verificando ortogonalidad y cero scroll lateral del gabinete
  const h0Loc = page.getByTestId('studio-handle-0');
  await h0Loc.scrollIntoViewIfNeeded();
  const scrollBefore = await page.evaluate(() => document.querySelector('.studio-cabinet').scrollLeft);
  const pathBefore = await page.getByTestId('studio-wire-1').getAttribute('d');
  const h0Box = await h0Loc.boundingBox();
  assert.ok(h0Box, `[${cfg.name}] studio-handle-0 sin boundingBox`);
  await page.mouse.move(h0Box.x + h0Box.width / 2, h0Box.y + h0Box.height / 2);
  await page.mouse.down();
  await page.mouse.move(h0Box.x + h0Box.width / 2, h0Box.y + h0Box.height / 2 + 16, { steps: 5 });
  await page.mouse.up();
  const pathAfter = await page.getByTestId('studio-wire-1').getAttribute('d');
  const scrollAfter = await page.evaluate(() => document.querySelector('.studio-cabinet').scrollLeft);
  assert.notEqual(pathAfter, pathBefore, `[${cfg.name}] El arrastre del tirador no movió el cable`);
  parseOrthogonalPoints(pathAfter);
  assert.equal(scrollAfter, scrollBefore, `[${cfg.name}] El gabinete scrolleó horizontalmente durante el arrastre`);

  // Materiales: controles y tabla sin desbordes ni recortes
  await page.getByRole('button', { name: 'Materiales', exact: true }).click();
  await collectCommonControls(page, `${cfg.name}/materiales`);

  // Fullscreen: cubre navegación, bloquea body scroll y deja el tablero bien arriba
  await page.getByRole('button', { name: 'Pantalla completa' }).click();
  const fs = await page.evaluate(() => {
    const el = document.querySelector('.studio.studio-fullscreen');
    const board = document.querySelector('.studio-board')?.getBoundingClientRect();
    const fsZ = el ? parseInt(getComputedStyle(el).zIndex || '0', 10) : 0;
    return {
      fsZ,
      bodyOverflow: document.body.style.overflow,
      boardTopY: board ? Math.round(board.top) : 9999,
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  assert.ok(fs.fsZ >= 1000, `[${cfg.name}] Fullscreen z-index insuficiente: ${fs.fsZ}`);
  assert.equal(fs.bodyOverflow, 'hidden', `[${cfg.name}] Fullscreen debe bloquear scroll del body`);
  assert.ok(fs.boardTopY <= cfg.maxFsBoardTopY, `[${cfg.name}] Fullscreen boardTopY=${fs.boardTopY}px supera ${cfg.maxFsBoardTopY}px`);
  assert.ok(fs.docOverflow <= 1, `[${cfg.name}] Fullscreen con desborde horizontal: ${fs.docOverflow}px`);
  await page.getByRole('button', { name: 'Salir de pantalla completa' }).click();

  // Validar entregables PNG y PDF 100% offline en Laptop 18m (A4 Landscape + branding)
  if (cfg.checkExports) {
    let httpCount = 0;
    const onReq = req => { if (/^https?:/.test(req.url())) httpCount += 1; };
    page.on('request', onReq);
    const [pngDl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar PNG' }).click()]);
    const [pdfDl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar PDF' }).click()]);
    page.off('request', onReq);
    assert.equal(httpCount, 0, 'PNG/PDF deben generarse offline (0 requests HTTP)');
    assert.equal(pngDl.suggestedFilename(), 'tablero-electrico-casa.png');
    assert.equal(pdfDl.suggestedFilename(), 'tablero-electrico-casa.pdf');
    const pngBuf = readFileSync(await pngDl.path());
    assert.deepEqual(Array.from(pngBuf.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const pdfStr = readFileSync(await pdfDl.path()).toString('latin1');
    assert.ok(pdfStr.startsWith('%PDF-1.4'));
    assert.ok(pdfStr.includes('FICHA T\xc9CNICA DE TABLERO DIN'));
    assert.ok(pdfStr.includes('GABRIEL ELECTRICIDAD'));
    assert.ok(pdfStr.includes('/MediaBox [0 0 841.89 595.28]'));
    assert.match(pdfStr, /P\xe1gina 1 \/ \d+/);
  }

  console.log(
    `[OK ${cfg.name}] cols=${montar.workspaceCols} boardTopY=${montar.boardTopY}px fsBoardTopY=${fs.boardTopY}px editBoardVis=${conectar.boardVisibleWhenEditing}px handles=${conectar.handles.length} (44x44)`,
  );
  await ctx.close();
}

let browser;
try {
  let base = process.env.E2E_URL;
  if (manageDocker) {
    console.log('Levantando instancia Docker efímera para control UX...');
    compose(['up', '-d', '--build', '--wait', '--wait-timeout', '180']);
    base = `http://${compose(['port', 'app', '8080'], true).trim()}`;
  }
  browser = await chromium.launch();

  const loginCtx = await browser.newContext();
  const p = await loginCtx.newPage();
  await p.goto(base);
  assert.equal((await p.getByRole('heading', { level: 1 }).textContent())?.trim(), 'Cuenta Propia');
  await p.getByText('De ahora en más, trabajá por cuenta propia', { exact: true }).waitFor();
  await p.getByLabel('Usuario').fill(ownerEmail);
  await p.getByLabel('Contraseña').fill(ownerPassword);
  await p.getByRole('button', { name: 'Ingresar' }).click();
  await p.getByRole('heading', { name: 'Tus trabajos' }).waitFor();

  await p.getByRole('navigation', { name: 'Principal' }).getByRole('button', { name: 'Mis datos', exact: true }).click();
  await p.getByLabel('Tu nombre o emprendimiento').fill('Gabriel Electricidad');
  await p.getByLabel('Tu teléfono / WhatsApp').fill('11 5555-1234');
  await p.getByRole('button', { name: 'Guardar datos' }).click();
  await p.getByText('Datos guardados para tus próximos presupuestos.').waitFor();

  const storageState = await loginCtx.storageState();
  await loginCtx.close();

  const errors = [];
  const failedRequests = [];
  const matrix = [
    { name: 'Desktop 1280x720 (24m)', w: 1280, h: 720, touch: false, cabinet: 24, expectedCols: 2, maxBoardTopY: 330, maxFsBoardTopY: 185 },
    { name: 'Laptop 1024x768 (18m)', w: 1024, h: 768, touch: false, cabinet: 18, expectedCols: 2, maxBoardTopY: 360, maxFsBoardTopY: 185, checkExports: true },
    { name: 'Mobile 390x844 (24m)', w: 390, h: 844, touch: true, cabinet: 24, expectedCols: 1, maxBoardTopY: 360, maxFsBoardTopY: 220 },
    { name: 'Mobile 360x740 (18m)', w: 360, h: 740, touch: true, cabinet: 18, expectedCols: 1, maxBoardTopY: 360, maxFsBoardTopY: 220 },
  ];

  await Promise.all(matrix.map(cfg => auditViewport(browser, base, storageState, cfg, errors, failedRequests)));

  assert.deepEqual(errors, [], `Errores de consola/página: ${errors.join('; ')}`);
  assert.deepEqual(failedRequests, [], `Peticiones HTTP fallidas: ${failedRequests.join('; ')}`);
  console.log('CONTROL UX (4 VIEWPORTS DESKTOP + MOBILE) SUPERADO SIN REGRESIONES.');
} finally {
  if (browser) await browser.close();
  if (manageDocker) {
    try { compose(['down', '--volumes', '--rmi', 'local', '--remove-orphans']); } catch {}
  }
}
