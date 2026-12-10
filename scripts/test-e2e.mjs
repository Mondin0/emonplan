import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from '../frontend/node_modules/playwright/index.mjs';
import { extractPdfText } from './pdf-text.mjs';

let base = process.env.E2E_URL;
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    window.__prints = 0;
    window.print = () => { window.__prints += 1; };
    window.__openedUrls = [];
    const originalOpen = window.open.bind(window);
    window.open = (url, target, features) => {
      if (typeof url === 'string' && url.startsWith('https://wa.me/')) {
        window.__openedUrls.push({ url, target, features });
        return {};
      }
      return originalOpen(url, target, features);
    };
  });
  await page.goto(base);
  const lessonButton = name => page.getByRole('button', { name, exact: true });
  const nav = () => page.getByRole('navigation', { name: 'Principal' });
  const openMore = async target => {
    await nav().getByRole('button', { name: 'Mis datos', exact: true }).click();
    await page.getByRole('heading', { name: 'Mis datos', exact: true, level: 2 }).waitFor();
    await page.getByRole('button', { name: 'Modo avanzado', exact: true }).click();
    await page.getByRole('heading', { name: 'Modo avanzado', exact: true, level: 2 }).waitFor();
    await page.getByRole('button', { name: target }).click();
  };
  const openStudioDesktop = () => openMore(/^Studio avanzado/);
  const diagram = name => page.getByRole('img', { name, exact: true });
  assert.equal(await lessonButton('Capacitación').count(), 0);
  await page.getByLabel('Usuario').fill(process.env.OWNER_EMAIL);
  await page.getByLabel('Contraseña').fill(process.env.OWNER_PASSWORD);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await page.getByRole('heading', { name: 'Tus trabajos', exact: true, level: 2 }).waitFor();
  assert.deepEqual(await nav().getByRole('button').allTextContents(), ['Trabajos', 'Mis precios', 'Mis datos']);
  assert.equal(await nav().evaluate(el => getComputedStyle(el).position), 'static');

  // Guardar Mis datos del PDF en PostgreSQL.
  await nav().getByRole('button', { name: 'Mis datos', exact: true }).click();
  await page.getByLabel('Tu nombre o emprendimiento').fill('Gabriel Electricidad');
  await page.getByLabel('Tu teléfono / WhatsApp').fill('11 5555-1234');
  await page.getByLabel('Validez del presupuesto (días)').fill('20');
  await lessonButton('Guardar datos').click();
  await page.getByText('Datos guardados para tus próximos presupuestos.', { exact: true }).waitFor();

  const studioSession = await page.context().storageState();
  const studioSlot = (surface, position, occupant = 'libre') =>
    surface.getByRole('button', {name: `Posición ${position}: ${occupant}`, exact: true});
  const studioMaterials = surface => surface.getByRole('group', {name: 'Modo del tablero'})
    .getByRole('button', {name: 'Materiales', exact: true});
  async function confirmStudioKeyboardFocus(target) {
    assert.equal(await target.evaluate(element => element === document.activeElement && element.matches(':focus-visible')), true);
    assert.equal(await target.evaluate(element => parseFloat(getComputedStyle(element).outlineWidth) > 0 &&
      getComputedStyle(element).outlineStyle !== 'none'), true);
  }
  await openStudioDesktop();
  await page.getByRole('heading', {name: 'Gabinete DIN'}).waitFor();
  assert.equal(await page.getByRole('button', {name: /^Posición \d+: libre$/}).count(), 12);
  await page.getByLabel('Nombre del proyecto').fill('Tablero del taller');
  await page.getByLabel('Tipo de alimentación').selectOption('trifasico');
  await page.getByRole('button', {name: /Térmica.*2 módulos/}).click();
  await studioSlot(page, 12).click();
  await page.getByText('La pieza no cabe en esa posición.').waitFor();
  await studioSlot(page, 11).click();
  await studioSlot(page, 12, 'Térmica').waitFor();
  await page.getByRole('button', {name: /Diferencial.*2 módulos/}).click();
  await studioSlot(page, 10).click();
  await page.getByText('Hay posiciones ocupadas en ese destino.').waitFor();

  // El primer destino libre para el diferencial es 2–3 si la posición 1 está ocupada.
  await page.getByRole('button', {name: /Bornera N.*1 módulo/}).click();
  await studioSlot(page, 1).click();
  await page.getByRole('button', {name: /Diferencial.*2 módulos/}).press('Space');
  await confirmStudioKeyboardFocus(studioSlot(page, 2));
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await studioSlot(page, 3, 'Diferencial').waitFor();
  await lessonButton('Deshacer').click();
  await lessonButton('Deshacer').click();

  await page.reload();
  await openStudioDesktop();
  assert.equal(await page.getByLabel('Nombre del proyecto').inputValue(), 'Tablero del taller');
  assert.equal(await page.getByLabel('Tipo de alimentación').inputValue(), 'trifasico');
  await studioSlot(page, 11, 'Térmica').waitFor();
  const mountedBreaker = page.getByRole('button', {name: 'Mover Térmica, posiciones 11–12'});
  await mountedBreaker.focus();
  await page.keyboard.press('Enter');
  await confirmStudioKeyboardFocus(studioSlot(page, 1));
  for (let position = 1; position < 9; position++) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await studioSlot(page, 9, 'Térmica').waitFor();
  await studioSlot(page, 10, 'Térmica').waitFor();
  await studioSlot(page, 11).waitFor();
  await studioSlot(page, 12).waitFor();

  await page.getByRole('button', {name: /Bornera N.*1 módulo/}).click();
  await studioSlot(page, 5).click();
  await page.getByRole('button', {name: /Bornera PE.*1 módulo/}).click();
  await studioSlot(page, 7).click();
  await lessonButton('Conectar').click();
  const breakerTerminal = lessonButton('Térmica, posición 9, L1 superior');
  const neutralTerminal = lessonButton('Bornera N, posición 5, N superior');
  const earthTerminal = lessonButton('Bornera PE, posición 7, PE inferior');
  await breakerTerminal.click();
  await breakerTerminal.click();
  assert.equal(await page.getByTestId(/^studio-wire-/).count(), 0);
  await breakerTerminal.click();
  await neutralTerminal.click();
  await page.getByLabel('Color', {exact: true}).selectOption('azul');
  await page.getByLabel('Sección nominal (mm²)').fill('2.5');
  await earthTerminal.click();
  await breakerTerminal.click();
  await page.getByLabel('Color', {exact: true}).selectOption('azul');
  await page.getByLabel('Sección nominal (mm²)').fill('2.5');
  await neutralTerminal.click();
  await earthTerminal.click();
  const keptWire = lessonButton('Bornera N, posición 5, N superior → Bornera PE, posición 7, PE inferior');
  await page.getByLabel('Color', {exact: true}).selectOption('verde-amarillo');
  await page.getByLabel('Sección nominal (mm²)').fill('4');
  const oldRoute = await page.getByTestId('studio-wire-0').getAttribute('d');
  await lessonButton('Montar').click();
  await lessonButton('Mover Térmica, posiciones 9–10').click();
  await studioSlot(page, 11).click();
  await lessonButton('Conectar').click();
  assert.notEqual(await page.getByTestId('studio-wire-0').getAttribute('d'), oldRoute);
  await page.reload();
  await openStudioDesktop();
  await lessonButton('Conectar').click();
  await lessonButton('Térmica, posición 11, L1 superior → Bornera N, posición 5, N superior').click();
  assert.equal(await page.getByLabel('Color', {exact: true}).inputValue(), 'azul');
  assert.equal(await page.getByLabel('Sección nominal (mm²)').inputValue(), '2.5');
  await lessonButton('Montar').click();
  await lessonButton('Mover Térmica, posiciones 11–12').click();
  await lessonButton('Quitar Térmica').click();
  await studioSlot(page, 11).waitFor();
  await studioSlot(page, 12).waitFor();
  await studioSlot(page, 5, 'Bornera N').waitFor();
  await studioSlot(page, 7, 'Bornera PE').waitFor();
  await lessonButton('Conectar').click();
  assert.equal(await page.getByTestId(/^studio-wire-/).count(), 1);
  await keptWire.click();
  assert.equal(await page.getByLabel('Color', {exact: true}).inputValue(), 'verde-amarillo');
  assert.equal(await page.getByLabel('Sección nominal (mm²)').inputValue(), '4');
  await studioMaterials(page).click();
  const blueTramos = page.getByRole('row', {name: /^Azul.*2,5 mm².*2\s+\d+,\d+\s*m/});
  assert.equal(await blueTramos.count(), 0);
  await lessonButton('Deshacer').focus();
  await page.keyboard.press('Enter');
  await blueTramos.waitFor();
  await page.getByRole('row', {name: /^Térmica.*2 módulos.*1$/}).waitFor();
  await lessonButton('Rehacer').click();
  assert.equal(await blueTramos.count(), 0);
  await lessonButton('Deshacer').click();
  await page.reload();
  await openStudioDesktop();
  await studioMaterials(page).click();
  await blueTramos.waitFor();
  assert.equal(await lessonButton('Deshacer').getAttribute('aria-disabled'), 'true');
  assert.equal(await lessonButton('Rehacer').getAttribute('aria-disabled'), 'true');

  const touchContext = await browser.newContext({storageState: studioSession, hasTouch: true, isMobile: true, viewport: {width: 390, height: 844}});
  try {
    const touchPage = await touchContext.newPage();
    await touchPage.goto(base);
    const touchNav = touchPage.getByRole('navigation', {name: 'Principal'});
    assert.equal(await touchNav.evaluate(el => getComputedStyle(el).position), 'fixed');
    const navBox = await touchNav.boundingBox();
    assert.ok(navBox && navBox.height >= 44 && navBox.y + navBox.height >= 840);
    const openStudioTouch = async () => {
      await touchNav.getByRole('button', {name: 'Mis datos', exact: true}).tap();
      await touchPage.getByRole('button', {name: 'Modo avanzado', exact: true}).tap();
      await touchPage.getByRole('button', {name: /^Studio avanzado/}).tap();
    };
    await openStudioTouch();
    await touchPage.getByRole('button', {name: /Bornera PE.*1 módulo/}).tap();
    await studioSlot(touchPage, 1).tap();
    await studioSlot(touchPage, 1, 'Bornera PE').waitFor();
    await touchPage.getByRole('button', {name: /Bornera N.*1 módulo/}).tap();
    await studioSlot(touchPage, 4).tap();
    const touchButton = name => touchPage.getByRole('button', {name, exact: true});
    await touchButton('Conectar').tap();
    await touchButton('Bornera PE, posición 1, PE superior').tap();
    await touchButton('Bornera N, posición 4, N superior').tap();
    await touchButton('Bornera PE, posición 1, PE inferior').tap();
    await touchButton('Bornera N, posición 4, N inferior').tap();
    assert.equal(await touchPage.getByTestId(/^studio-wire-/).count(), 2);
    await touchButton('Eliminar tramo').tap();
    assert.equal(await touchPage.getByTestId(/^studio-wire-/).count(), 1);
    await touchButton('Bornera PE, posición 1, PE superior → Bornera N, posición 4, N superior').waitFor();
    await studioMaterials(touchPage).tap();
    await touchPage.getByRole('row', {name: /^Sin asignar.*Sin sección.*1\s+\d+,\d+\s*m/}).waitFor();
    await touchButton('Deshacer').tap();
    await touchPage.getByRole('row', {name: /^Sin asignar.*Sin sección.*2\s+\d+,\d+\s*m/}).waitFor();
    await touchButton('Rehacer').tap();
    await touchPage.getByRole('row', {name: /^Sin asignar.*Sin sección.*1\s+\d+,\d+\s*m/}).waitFor();
    await touchButton('Deshacer').tap();
    const earthRow = touchPage.getByRole('row', {name: /^Bornera PE.*1 módulo.*1$/});
    const neutralRow = touchPage.getByRole('row', {name: /^Bornera N.*1 módulo.*1$/});
    const twoWires = touchPage.getByRole('row', {name: /^Sin asignar.*Sin sección.*2\s+\d+,\d+\s*m/});
    await touchButton('Montar').tap();
    await touchButton('Mover Bornera PE, posición 1').tap();
    await touchButton('Quitar Bornera PE').tap();
    await studioMaterials(touchPage).tap();
    await earthRow.waitFor({state: 'detached'});
    await neutralRow.waitFor();
    await touchPage.getByText('Todavía no hay tramos.', {exact: true}).waitFor();
    await studioSlot(touchPage, 1).waitFor();
    assert.equal(await touchPage.getByTestId(/^studio-wire-/).count(), 0);
    await touchButton('Deshacer').tap();
    await earthRow.waitFor();
    await neutralRow.waitFor();
    await twoWires.waitFor();
    await studioSlot(touchPage, 1, 'Bornera PE').waitFor();
    assert.equal(await touchPage.getByTestId(/^studio-wire-/).count(), 2);

    await touchPage.reload();
    await openStudioTouch();
    await studioMaterials(touchPage).tap();
    await earthRow.waitFor();
    await neutralRow.waitFor();
    await twoWires.waitFor();
    await studioSlot(touchPage, 1, 'Bornera PE').waitFor();
    await studioSlot(touchPage, 4, 'Bornera N').waitFor();
    assert.equal(await touchPage.getByTestId(/^studio-wire-/).count(), 2);
    assert.equal(await touchButton('Deshacer').getAttribute('aria-disabled'), 'true');
    assert.equal(await touchButton('Rehacer').getAttribute('aria-disabled'), 'true');
    assert.equal(await touchPage.evaluate(() => document.documentElement.scrollWidth), 390);
  } finally {
    await touchContext.close();
  }
  await nav().getByRole('button', { name: 'Trabajos', exact: true }).click();

  const projectMvp = 'Casa de Martín';
  const clientMvp = 'Martín Piloto';
  const cableMvp = 'Cable Piloto';
  const pilotApi = async name => {
    const response = await page.request.get(`${base}/api/${name}`);
    assert.equal(response.status(), 200);
    return response.json();
  };
  assert.deepEqual(await pilotApi('projects'), []);
  assert.deepEqual(await pilotApi('clients'), []);
  assert.deepEqual(await pilotApi('materials'), []);
  await page.setViewportSize({width: 390, height: 844});
  await lessonButton('+ Nuevo presupuesto').click();
  await page.getByLabel('Nombre del cliente').fill(clientMvp);
  await page.getByLabel('¿Qué trabajo vas a hacer?').fill(projectMvp);
  await lessonButton('Siguiente').click();
  await page.getByRole('heading', { name: '¿Qué materiales lleva?', exact: true }).waitFor();
  const pilotWork = (await pilotApi('projects')).find(row => row.name === projectMvp);

  await lessonButton('Siguiente: Mano de obra').click();
  const pilotLabor = page.getByLabel('Mano de obra (pesos)', { exact: true });
  await pilotLabor.fill('100,255');
  await lessonButton('Generar presupuesto').click();
  await page.getByRole('alert').filter({ hasText: /importe en pesos/ }).waitFor();
  await pilotLabor.fill('100,25');
  await lessonButton('Generar presupuesto').click();
  await page.getByRole('heading', { name: `Así lo recibe ${clientMvp}`, exact: true }).waitFor();

  async function verifyPilotPdf(version, total) {
    const downloadLink = page.getByRole('link', { name: 'Descargar PDF', exact: true });
    await downloadLink.waitFor();
    const versionBtn = page.getByRole('button', { name: `Ver versión ${version}`, exact: true });
    if (await versionBtn.count()) {
      await versionBtn.click();
      await page.getByText(`Versión ${version}`, { exact: true }).first().waitFor();
    }
    const href = await downloadLink.getAttribute('href');
    const id = /^\/api\/quotations\/(\d+)\/pdf$/.exec(href)?.[1];
    assert.ok(id);
    const [download] = await Promise.all([
      page.waitForEvent('download'), downloadLink.click(),
    ]);
    assert.equal(download.suggestedFilename(), `presupuesto-${id}.pdf`);
    const data = readFileSync(await download.path());
    assert.equal(data.subarray(0, 5).toString(), '%PDF-');
    const content = extractPdfText(data);
    assert.ok(content.includes('Gabriel Electricidad'));
    assert.ok(content.includes('11 5555-1234'));
    assert.ok(content.includes(`Cliente: ${clientMvp}`));
    assert.ok(content.includes(`versión ${version}`));
    assert.ok(content.includes(`Proyecto: ${projectMvp}`));
    assert.ok(content.includes(`Total: $${total}`));
    assert.ok(content.includes('20 días'));
  }

  await verifyPilotPdf(1, '100,25');
  await lessonButton('Editar ítems').click();
  await lessonButton('+ Cargar material nuevo').click();
  await page.getByLabel('Nombre del material').fill(cableMvp);
  await page.getByLabel('Unidad', { exact: true }).fill('m');
  await page.getByLabel('Precio por unidad (pesos)').fill('125,00');
  await page.getByLabel('Proveedor (opcional)').fill('Electricidad Centro');
  const pilotQuantity = page.getByLabel('Cantidad', { exact: true });
  await pilotQuantity.fill('0');
  await lessonButton('Guardar material').click();
  await page.getByRole('alert').filter({ hasText: /cantidad mayor a cero/ }).waitFor();
  await pilotQuantity.fill('2');
  await lessonButton('Guardar material').click();
  await page.getByText(/Electricidad Centro/).waitFor();
  const pilotMaterial = (await pilotApi('materials')).find(item => item.name === cableMvp);
  assert.equal(pilotMaterial.supplier, 'Electricidad Centro');
  assert.equal(pilotMaterial.price_cents, 12500);
  await lessonButton('Siguiente: Mano de obra').click();
  await lessonButton('Generar presupuesto').click();
  await verifyPilotPdf(2, '350,25');
  await page.getByLabel('WhatsApp del cliente (opcional)').fill('11 7777-8888');
  const [shareLinkPost, clientPhonePut] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && /\/api\/quotations\/\d+\/share-link$/.test(r.url())),
    page.waitForResponse(r => r.request().method() === 'PUT' && /\/api\/clients\/\d+$/.test(r.url())),
    lessonButton('Enviar por WhatsApp').click(),
  ]);
  assert.equal(shareLinkPost.status(), 200);
  assert.equal(clientPhonePut.status(), 200);
  await page.getByText('Abrimos WhatsApp con el mensaje y el link temporal del presupuesto.', { exact: true }).waitFor();
  const openedWa = await page.evaluate(() => window.__openedUrls);
  assert.equal(openedWa.length, 1);
  assert.match(openedWa[0].url, /^https:\/\/wa\.me\/5491177778888\?text=/);
  assert.equal(openedWa[0].target, '_blank');
  assert.equal(openedWa[0].features, 'noopener,noreferrer');
  const decodedWaText = decodeURIComponent(openedWa[0].url.split('text=')[1]);
  assert.match(decodedWaText, /Hola, Martín Piloto\.[\s\S]*Casa de Martín[\s\S]*Podés verlo y descargar el PDF acá: https?:\/\/[^\s]+\/p\/[A-Za-z0-9_-]{43}\nCódigo de validación: [A-Z2-9]{6}\n[\s\S]*Gabriel Electricidad[\s\S]*11 5555-1234/);
  const shareMatch = /(https?:\/\/[^\s]+)\/p\/([A-Za-z0-9_-]{43})\nCódigo de validación: ([A-Z2-9]{6})/.exec(decodedWaText);
  assert.ok(shareMatch);
  const [shareUrl, shareOrigin, shareToken, accessCode] = [
    `${shareMatch[1]}/p/${shareMatch[2]}`,
    shareMatch[1],
    shareMatch[2],
    shareMatch[3],
  ];
  assert.equal((await pilotApi('clients')).find(c => c.name === clientMvp)?.phone, '11 7777-8888');

  // Vista pública con código de validación alfanumérico + botón Descargar PDF visible.
  const anonContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    // Sin validar el código, el PDF directo devuelve 403.
    assert.equal((await anonContext.request.get(`${shareOrigin}/api/share/${shareToken}/pdf`)).status(), 403);

    const anonPage = await anonContext.newPage();
    await anonPage.goto(shareUrl);
    await anonPage.getByRole('heading', { name: 'Ingresá el código para ver el presupuesto', exact: true }).waitFor();
    assert.equal(await anonPage.getByText(projectMvp).count(), 0);
    assert.equal(await anonPage.getByRole('link', { name: 'Descargar PDF', exact: true }).count(), 0);

    // Código incorrecto mantiene bloqueado el presupuesto.
    await anonPage.getByLabel('Código de validación').fill('MAL999');
    await anonPage.getByRole('button', { name: 'Ver presupuesto', exact: true }).click();
    await anonPage.getByRole('alert').filter({ hasText: /Código incorrecto/ }).waitFor();

    // Código correcto (en minúsculas y con guion) desbloquea la vista y el botón PDF visible.
    await anonPage.getByLabel('Código de validación').fill(`${accessCode.slice(0, 3).toLowerCase()}-${accessCode.slice(3).toLowerCase()}`);
    await anonPage.getByRole('button', { name: 'Ver presupuesto', exact: true }).click();

    await anonPage.getByText('Gabriel Electricidad', { exact: true }).waitFor();
    await anonPage.getByText(/Tel: 11 5555-1234/).waitFor();
    await anonPage.getByText(new RegExp(clientMvp)).waitFor();
    await anonPage.getByText(new RegExp(projectMvp)).waitFor();
    await anonPage.getByText(cableMvp, { exact: false }).waitFor();
    await anonPage.getByText(/válido por 20 días/i).waitFor();
    assert.equal(await anonPage.evaluate(() => document.documentElement.scrollWidth), 390);

    const publicDownloadLink = anonPage.getByRole('link', { name: 'Descargar PDF', exact: true });
    assert.equal(await publicDownloadLink.getAttribute('href'), `/api/share/${shareToken}/pdf`);
    const downloadStyle = await publicDownloadLink.evaluate(el => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, color: s.color };
    });
    assert.equal(downloadStyle.bg, 'rgb(8, 109, 100)');
    assert.equal(downloadStyle.color, 'rgb(255, 255, 255)');
    const [publicDownload] = await Promise.all([
      anonPage.waitForEvent('download'),
      publicDownloadLink.click(),
    ]);
    const publicPdfBytes = readFileSync(await publicDownload.path());
    assert.equal(publicPdfBytes.subarray(0, 5).toString(), '%PDF-');
    const publicPdfText = extractPdfText(publicPdfBytes);
    assert.ok(publicPdfText.includes('Gabriel Electricidad'));
    assert.ok(publicPdfText.includes(`Cliente: ${clientMvp}`));
    assert.ok(publicPdfText.includes(`Proyecto: ${projectMvp}`));
    assert.ok(publicPdfText.includes('Total: $350,25'));

    const publicPdfHeadersResp = await anonContext.request.get(`${shareOrigin}/api/share/${shareToken}/pdf`);
    assert.equal(publicPdfHeadersResp.status(), 200);
    assert.equal(publicPdfHeadersResp.headers()['cache-control'], 'private, no-store');
    assert.equal(publicPdfHeadersResp.headers()['x-robots-tag'], 'noindex, nofollow');

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    await lessonButton('Copiar mensaje para WhatsApp').click();
    await page.getByText('Mensaje copiado. Pegalo en WhatsApp para compartir el presupuesto.', { exact: true }).waitFor();
    const copiedText = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(copiedText.includes(shareUrl));
    assert.ok(copiedText.includes(`Código de validación: ${accessCode}`));
    assert.match(copiedText, /Hola, Martín Piloto\.[\s\S]*Casa de Martín[\s\S]*Gabriel Electricidad/);

    // Revocar el enlace invalida tanto la vista legible como el PDF (incluso con cookie).
    const [revokeResp] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'DELETE' && /\/api\/quotations\/\d+\/share-links$/.test(r.url())),
      lessonButton('Revocar enlace').click(),
    ]);
    assert.equal(revokeResp.status(), 204);
    await page.getByText('Enlace revocado. El link anterior dejó de funcionar.', { exact: true }).waitFor();
    await anonPage.reload();
    await anonPage.getByRole('heading', { name: 'Presupuesto no disponible', exact: true }).waitFor();
    assert.equal((await anonContext.request.get(`${shareOrigin}/api/share/${shareToken}`)).status(), 404);
    assert.equal((await anonContext.request.get(`${shareOrigin}/api/share/${shareToken}/pdf`)).status(), 404);
  } finally {
    await anonContext.close();
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.setViewportSize({width: 1280, height: 720});

  await nav().getByRole('button', { name: 'Mis precios', exact: true }).click();
  await page.getByRole('heading', { name: 'Mis precios', exact: true, level: 2 }).waitFor();
  await page.getByText(cableMvp, { exact: true }).waitFor();
  await page.getByText(/Electricidad Centro/).waitFor();
  assert.equal(await page.getByText(/centavos/i).count(), 0);
  assert.equal(await page.locator('table').count(), 0);

  // Segunda obra: prueba Tablero visual → Presupuesto guardado en PostgreSQL.
  await nav().getByRole('button', { name: 'Trabajos', exact: true }).click();
  await lessonButton('+ Nuevo presupuesto').click();
  await page.getByLabel('Elegir cliente guardado (opcional)').selectOption(String(pilotWork.client_id));
  await page.getByLabel('¿Qué trabajo vas a hacer?').fill('Segunda obra piloto');
  await lessonButton('Siguiente').click();
  await page.getByRole('heading', { name: '¿Qué materiales lleva?', exact: true }).waitFor();
  assert.equal(await page.getByText(cableMvp, { exact: true }).count(), 0);
  assert.equal((await pilotApi('clients')).length, 1);
  await page.getByRole('button', { name: /Armar tablero visual/ }).click();
  await page.getByRole('button', { name: /\+ Diferencial 2x40A 30mA/ }).click();
  await page.getByRole('button', { name: /\+ Térmica 2x16A \(tomas\)/ }).click();
  await page.getByText('4 / 12 módulos', { exact: true }).waitFor();
  await page.getByRole('button', { name: /Sumar 2 piezas al presupuesto/ }).click();
  await page.getByText('Diferencial 2x40A 30mA', { exact: true }).waitFor();
  await page.getByText('Térmica 2x16A (tomas)', { exact: true }).waitFor();
  const secondWork = (await pilotApi('projects')).find(row => row.name === 'Segunda obra piloto');
  const savedBoard = await pilotApi(`projects/${secondWork.id}/board-design`);
  assert.equal(savedBoard.parts.length, 2);

  await nav().getByRole('button', { name: 'Trabajos', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: new RegExp(projectMvp) }).click();
  await verifyPilotPdf(1, '100,25');

  await openMore(/^Capacitación/);
  await lessonButton('Iluminación').press('Enter');
  await page.getByRole('heading', { name: 'Iluminación' }).waitFor();
  await page.keyboard.press('Tab');
  assert.equal(await lessonButton('Interruptor').evaluate(element => element === document.activeElement), true);
  await page.keyboard.press('Enter');
  assert.equal(await lessonButton('Interruptor').getAttribute('aria-pressed'), 'true');
  await lessonButton('Lámpara').click();
  assert.equal(await lessonButton('Lámpara').getAttribute('aria-pressed'), 'true');
  const openDiagram = await diagram('Iluminación').innerHTML();
  await lessonButton('Cerrado').press('Enter');
  assert.notEqual(await diagram('Iluminación').innerHTML(), openDiagram);
  await page.getByText('El contacto completa el lazo.', { exact: false }).waitFor();
  await lessonButton('Abierto').press('Enter');
  assert.equal(await diagram('Iluminación').innerHTML(), openDiagram);
  await lessonButton('Volver a lecciones').click();
  await lessonButton('Disparo del diferencial').click();
  const normalDiagram = await diagram('Disparo del diferencial').innerHTML();
  await lessonButton('Fuga hipotética').press('Enter');
  assert.notEqual(await diagram('Disparo del diferencial').innerHTML(), normalDiagram);
  await page.getByText('Antes del disparo, parte de la corriente', { exact: false }).waitFor();
  await lessonButton('Normal').press('Enter');
  assert.equal(await diagram('Disparo del diferencial').innerHTML(), normalDiagram);

  const practiceWrites = [];
  const recordWrite = request => {
    if (request.url().includes('/api/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method())) {
      practiceWrites.push(request.method());
    }
  };
  page.on('request', recordWrite);
  await page.setViewportSize({width: 390, height: 844});
  await openMore(/^Capacitación/);
  await page.getByRole('heading', {name: 'Electricidad domiciliaria'}).waitFor();
  assert.equal(await page.locator('.lesson-module').count(), 7);
  assert.equal(await page.locator('.lesson-catalog button').count(), 38);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  const lessonTitles = await page.locator('.lesson-catalog button').allTextContents();
  for (const title of lessonTitles) {
    await lessonButton(title).press('Enter');
    const teachingDiagram = page.getByRole('figure', {name: 'Diagrama didáctico'});
    await teachingDiagram.waitFor({state: 'visible'});
    assert.equal(await teachingDiagram.locator('figcaption').isVisible(), true, title);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, title);
    await lessonButton('Volver a lecciones').press('Enter');
  }
  await lessonButton('Mapa de una instalación domiciliaria').press('Enter');
  const flow = page.getByRole('list', {name: 'Recorrido', exact: true});
  const direction = () => flow.evaluate(list => getComputedStyle(list).flexDirection);
  assert.equal(await direction(), 'column');
  await page.setViewportSize({width: 1280, height: 720});
  assert.equal(await direction(), 'row');
  await page.setViewportSize({width: 390, height: 844});
  await lessonButton('Volver a lecciones').press('Enter');
  await lessonButton('Tanque y cisterna con una bomba').press('Enter');
  await lessonButton('Cisterna baja').press('Enter');
  await page.getByText('Bomba detenida', {exact: true}).waitFor();
  await lessonButton('Ambos permisos').press('Enter');
  await page.getByText('Bomba en marcha', {exact: true}).waitFor();
  await lessonButton('Volver a lecciones').press('Enter');
  await lessonButton('Llave de un punto y dos lámparas').press('Enter');
  const doubleLamp = diagram('Llave de un punto y dos lámparas');
  const bothOn = await doubleLamp.innerHTML();
  await lessonButton('Falla en lámpara 1').press('Enter');
  assert.notEqual(await doubleLamp.innerHTML(), bothOn);
  await page.getByText(/la lámpara 2 sigue encendida/i).waitFor();
  await lessonButton('La lámpara 2 sigue funcionando').press('Enter');
  await page.getByText(/^Correcto\./).waitFor();
  await lessonButton('Volver a lecciones').press('Enter');
  assert.equal(await lessonButton('Llave de un punto y dos lámparas').evaluate(element => element === document.activeElement), true);
  await lessonButton('Pelacables').press('Enter');
  const stripper = page.getByRole('img', {name: /pelacables manual con mordazas/i});
  await stripper.waitFor();
  await stripper.evaluate(image => image.decode());
  await lessonButton('Volver a lecciones').click();
  await lessonButton('Automático en modo cisterna').press('Enter');
  await lessonButton('Nivel alto').press('Enter');
  await page.getByText('La bomba arranca para sacar agua', {exact: false}).waitFor();
  await lessonButton('Nivel bajo').press('Enter');
  await page.getByText('La bomba se detiene al alcanzar el nivel bajo', {exact: false}).waitFor();
  await lessonButton('Volver a lecciones').press('Enter');
  await lessonButton('Fotocélula de cuatro hilos').press('Enter');
  await lessonButton('Noche').press('Enter');
  await page.getByText('Lámpara encendida', {exact: true}).waitFor();
  await lessonButton('Entre fase conmutada y neutro de salida').press('Enter');
  await page.getByText(/^Correcto[.]/).waitFor();
  await lessonButton('Volver a lecciones').press('Enter');
  await lessonButton('Cómo buscar una pérdida').press('Enter');
  await lessonButton('Circuito, hora, humedad y cargas conectadas').press('Enter');
  await page.getByText(/^Correcto\./).waitFor();
  await lessonButton('Siguiente lección').press('Enter');
  await lessonButton('Ir a Trabajos').press('Enter');
  await page.getByRole('heading', {name: 'Tus trabajos', exact: true, level: 2}).waitFor();
  await page.getByText(projectMvp, {exact: true}).waitFor();
  await openMore(/^Clientes/);
  await page.getByRole('heading', {name: 'Clientes', exact: true, level: 2}).waitFor();
  await page.getByText(clientMvp, {exact: true}).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await lessonButton('Mis precios').click();
  await page.getByRole('heading', {name: 'Mis precios', exact: true, level: 2}).waitFor();
  await page.getByText(cableMvp, {exact: true}).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  page.off('request', recordWrite);
  assert.deepEqual(practiceWrites, []);
  await page.setViewportSize({width: 1280, height: 720});

  // Datos de ejemplo (U1-U6): carga repetible dentro de la base del entorno aislado.
  const sql = input => execFileSync('docker', ['compose', '-f', 'compose.yaml', '--env-file', '/dev/null', 'exec', '-T', 'db',
    'psql', '-At', '-v', 'ON_ERROR_STOP=1', '-U', 'cuentapropia', '-d', 'cuentapropia'],
    { input, encoding: 'utf8' }).trim();
  assert.equal(sql("SELECT to_regclass('example_seeds') IS NOT NULL"), 't', 'Las migraciones deben preparar el registro de seeds');
  // Exercise the upgrade from the original name-only registry without touching the installed schema.
  const migration = readFileSync('backend/migrations/005_example_seeds.sql', 'utf8');
  const legacy = sql(`BEGIN;
    CREATE SCHEMA legacy_seed_test;
    SET LOCAL search_path TO legacy_seed_test, public;
    CREATE TABLE example_seeds(name text PRIMARY KEY);
    INSERT INTO example_seeds VALUES ('v1');
    ${migration}
    SELECT name FROM example_seeds WHERE client_id IS NULL;
    ROLLBACK;`);
  assert.ok(legacy.split('\n').includes('v1'), 'La actualización debe conservar las marcas anteriores');
  const seedExamples = () => sql(readFileSync('scripts/ejemplos.sql'));
  seedExamples();
  assert.equal(sql("SELECT count(*) FROM activities WHERE description='Visita de ejemplo'"), '1');
  sql("UPDATE projects SET description='Edición local' WHERE name='Proyecto de ejemplo'; DELETE FROM activities WHERE description='Visita de ejemplo' RETURNING id");
  seedExamples();
  assert.equal(sql("SELECT count(*) FROM projects WHERE description='Edición local'"), '1');
  assert.equal(sql("SELECT count(*) FROM activities WHERE description='Visita de ejemplo'"), '0');

  async function create(section, values) {
    await openMore(section);
    for (const [label, value] of Object.entries(values)) {
      const field = page.getByLabel(label);
      if (await field.evaluate(element => element.tagName === 'SELECT')) {
        await field.locator('option').filter({ hasText: value }).waitFor({ state: 'attached' });
        await field.selectOption({ label: value });
      } else {
        await field.fill(value);
      }
    }
    const response = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/api/'));
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    const result = await response;
    assert.equal(result.status(), 200, `${section}: ${await result.text()}`);
    return (await result.json()).id;
  }

  await openMore(/^Clientes/);
  await lessonButton('Agregar cliente').click();
  await page.getByLabel('Nombre', { exact: true }).fill('Cliente E2E');
  const clientResp = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/clients'));
  await lessonButton('Guardar cliente').click();
  assert.equal((await clientResp).status(), 200);
  await page.getByText('Cliente E2E', { exact: true }).waitFor();

  const project = await create('Proyectos', { Nombre: 'Proyecto E2E', 'ID de cliente': 'Cliente E2E' });
  const boardE2E = await create('Tableros', { 'ID de proyecto': 'Proyecto E2E', Nombre: 'Tablero E2E' });
  const circuitE2E = await create('Circuitos', { 'ID de tablero': 'Tablero E2E', Identificador: 'C1', 'Potencia (W)': '100', 'Tensión (V)': '220', Protección: '10 A', 'Sección (mm²)': '2.5', 'Longitud (m)': '5' });
  await openMore(/^Capacitación/);
  await openMore(/^Clientes/);
  await page.getByText('Cliente E2E', { exact: true }).waitFor();
  await openMore('Proyectos');
  await page.getByRole('cell', { name: 'Proyecto E2E', exact: true }).waitFor();

  // Unifilar por obra (U1-U5).
  // U1: el menú general ya no tiene el acceso unificado.
  assert.equal(await page.getByRole('button', { name: 'Unifilar', exact: true }).count(), 0);

  const apiGet = async path => (await (await page.request.get(`${base}/api/${path}`)).json());
  const demoWorks = (await apiGet('projects')).filter(p => p.name.startsWith('[Demo cableado]'));
  assert.equal(demoWorks.length, 20);
  for (const work of demoWorks) {
    const schemes = await apiGet('projects/'+work.id+'/schemes');
    assert.equal(schemes.length, 4);
  }
  const demoSchemes = await apiGet('projects/'+demoWorks[0].id+'/schemes');
  assert.equal(demoSchemes.length, 4);
  for (const item of demoSchemes) {
    const drawing = await apiGet('projects/'+demoWorks[0].id+'/schemes/'+item.id);
    assert.ok(drawing.parts.length >= 3 && drawing.wires.length >= 4);
  }
  // Nodos y aristas esperados, derivados de la API: cada obra expone exactamente sus propios nodos,
  // identificados por ID de base de datos (sin ambigüedad con texto accesible duplicado).
  const nodosEsperados = u => u.boards.flatMap(b => [
    `unifilar-node-board-${b.id}`,
    ...b.circuits.map(c => `unifilar-node-circuit-${c.id}`),
    ...(b.circuits.length ? [] : [`unifilar-node-empty-${b.id}`]),
  ]).sort();
  const aristasEsperadas = u => u.boards.flatMap(b => b.circuits.map(c => ({
    testid: `unifilar-edge-${c.id}`, source: `board-${b.id}`, target: `circuit-${c.id}`,
  })));
  const nodosVisibles = async () => (await page.locator('[data-testid^="unifilar-node-"]')
    .evaluateAll(els => els.map(e => e.getAttribute('data-testid') ?? ''))).sort();
  const aristasVisibles = async () => (await page.locator('[data-testid^="unifilar-edge-"]')
    .evaluateAll(els => els.map(e => ({ testid: e.getAttribute('data-testid') ?? '', source: e.getAttribute('data-source') ?? '', target: e.getAttribute('data-target') ?? '' }))))
    .sort((a, b) => a.testid.localeCompare(b.testid));
  async function verificarDiagrama(obra) {
    const u = await apiGet(`projects/${obra.id}/unifilar`);
    // Los nodos y aristas aparecen recién cuando ReactFlow mide los nodos: esperar antes de comparar.
    await page.getByTestId(`unifilar-node-board-${u.boards[0].id}`).waitFor();
    const aristasEsperadasDeObra = aristasEsperadas(u);
    if (aristasEsperadasDeObra.length) {
      await page.getByTestId(aristasEsperadasDeObra[0].testid).waitFor();
    }
    assert.deepEqual(await nodosVisibles(), nodosEsperados(u), `nodos propios de ${obra.name}`);
    assert.deepEqual(await aristasVisibles(), aristasEsperadasDeObra.sort((a, b) => a.testid.localeCompare(b.testid)), `aristas de ${obra.name}`);
    return u;
  }
  const circuitosDe = u => u.boards.flatMap(b => b.circuits.map(c => ({ ...c, board: b.name })));
  async function verUnifilar(obra) {
    const boton = page.getByRole('row', { name: new RegExp(obra) }).getByRole('button', { name: /Ver unifilar/ });
    await boton.waitFor();
    await boton.focus();
    await page.keyboard.press('Enter'); // U1: apertura con el teclado.
  }
  const volver = page.getByRole('button', { name: 'Volver a Proyectos' });
  const taller = (await apiGet('projects')).find(p => p.name === 'Taller Sur');
  await verUnifilar('Taller Sur');
  await page.getByRole('heading', { name: 'Taller Sur' }).waitFor();
  // U3: nodos propios exactos, aristas correctas, protección visible y aviso de tablero vacío.
  const uTaller = await verificarDiagrama(taller);
  const circuito = circuitosDe(uTaller).find(c => c.identifier === 'C1' && c.description === 'Torno');
  assert.match(await page.getByTestId(`unifilar-node-circuit-${circuito.id}`).textContent(), /C1 · Torno · Dato ficticio/);
  await page.getByTestId(`unifilar-node-empty-${uTaller.boards.find(b => b.name === 'Tablero de reserva').id}`).waitFor();
  // Impresión/PDF: el botón dispara la impresión del navegador.
  await page.getByRole('button', { name: 'Imprimir o guardar como PDF' }).click();
  assert.equal(await page.evaluate(() => window.__prints), 1);
  await volver.click();
  await page.getByRole('heading', { name: 'Proyectos', level: 2 }).waitFor();
  // U2: cada obra muestra exactamente sus propios nodos; nada de Taller Sur asoma en la otra.
  await verUnifilar('Proyecto de ejemplo');
  const ejemplo = (await apiGet('projects')).find(p => p.name === 'Proyecto de ejemplo');
  const uEjemplo = await verificarDiagrama(ejemplo);
  const iluminacion = circuitosDe(uEjemplo).find(c => c.description === 'Iluminación de ejemplo');
  assert.match(await page.getByTestId(`unifilar-node-circuit-${iluminacion.id}`).textContent(), /C1 · Iluminación de ejemplo/);
  assert.equal(await page.getByTestId(`unifilar-node-circuit-${circuito.id}`).count(), 0);
  await volver.click();
  await verUnifilar('Taller Sur');
  await page.getByRole('heading', { name: 'Taller Sur' }).waitFor();
  assert.equal(await page.getByTestId(`unifilar-node-circuit-${iluminacion.id}`).count(), 0);
  await volver.click();
  // U3: tablero único sin circuitos en Obra en montaje.
  await verUnifilar('Obra en montaje');
  const montaje = (await apiGet('projects')).find(p => p.name === 'Obra en montaje');
  const uMontaje = await verificarDiagrama(montaje);
  await page.getByTestId(`unifilar-node-empty-${uMontaje.boards[0].id}`).waitFor();
  await volver.click();
  // U4: obra sin tableros.
  await verUnifilar('Obra vacía');
  await page.getByText('Esta obra todavía no tiene tableros.').waitFor();
  await volver.click();
  // U5: ID inválido y obra inexistente en la API.
  assert.equal((await page.request.get(`${base}/api/projects/abc/unifilar`)).status(), 400);
  assert.equal((await page.request.get(`${base}/api/projects/999999/unifilar`)).status(), 404);
  // U5: fallo de lectura en el navegador: error visible, sin mensaje de obra vacía y con salida.
  await page.route('**/api/projects/*/unifilar', route => route.abort());
  await verUnifilar('Taller Sur');
  const alerta = page.getByRole('alert');
  await alerta.waitFor();
  assert.ok((await alerta.textContent()).length > 0);
  assert.equal(await page.getByText('Esta obra todavía no tiene tableros.').count(), 0);
  await page.unroute('**/api/projects/*/unifilar');
  await volver.click();
  await page.getByRole('heading', { name: 'Proyectos', level: 2 }).waitFor();
  // Vista por obra del proyecto creado en este recorrido: nodos y aristas exactos por ID.
  await verUnifilar('Proyecto E2E');
  await page.getByRole('heading', { name: 'Proyecto E2E' }).waitFor();
  await page.getByTestId(`unifilar-node-circuit-${circuitE2E}`).waitFor();
  await page.getByTestId(`unifilar-edge-${circuitE2E}`).waitFor();
  assert.deepEqual(await nodosVisibles(), [`unifilar-node-board-${boardE2E}`, `unifilar-node-circuit-${circuitE2E}`]);
  assert.deepEqual(await aristasVisibles(), [{ testid: `unifilar-edge-${circuitE2E}`, source: `board-${boardE2E}`, target: `circuit-${circuitE2E}` }]);
  // El circuito creado sin descripción muestra identificador y protección.
  assert.equal(await page.getByTestId(`unifilar-node-circuit-${circuitE2E}`).textContent(), 'C1 · 10 A');
  await volver.click();
  const button = name => page.getByRole('button', {name, exact:true});
  const enterSchemes = async () => { await button('Esquemas de Proyecto E2E').click(); };
  await enterSchemes();
  await button('Ejemplo de dos puntos').click();
  await page.getByLabel('Tensión nominal (V)').fill('220');
  await page.getByText('Lámpara 1 · Encendida · camino cerrado · 220 V').waitFor();
  await button('Accionar Conmutador 1').click();
  await page.getByText(/Lámpara 1 · Apagada/).waitFor();
  await button('Accionar Conmutador 2').click();
  await page.getByText(/Lámpara 1 · Encendida/).waitFor();
  const body = await page.getByText('Conmutador 1', {exact:true}).boundingBox();
  await page.mouse.move(body.x+15,body.y+8);
  await page.mouse.down();
  await page.mouse.move(body.x+45,body.y+45,{steps:8});
  await page.mouse.up();
  await button('Guardar esquema').click();
  await page.getByText('Esquema guardado.').waitFor();
  const schemePath = 'projects/'+project+'/schemes';
  const [savedScheme] = await apiGet(schemePath);
  const savedDrawing = await apiGet(schemePath+'/'+savedScheme.id);
  assert.notEqual(savedDrawing.parts.find(p=>p.id==='s1').x,220);
  assert.equal(savedDrawing.wires.length,6);
  assert.equal((await page.request.get(base+'/api/projects/'+taller.id+'/schemes/'+savedScheme.id)).status(),404);
  const badDrawing = {...savedDrawing,wires:[{kind:'Fase',from:'src.bad',to:'lamp.L'}]};
  assert.equal((await page.request.put(base+'/api/'+schemePath+'/'+savedScheme.id,{headers:{Origin:base},data:badDrawing})).status(),400);
  await page.reload();
  await openMore('Proyectos');
  await enterSchemes();
  await button('Abrir Luz de escalera').click();
  await page.getByText(/Lámpara 1 · Encendida · camino cerrado · 220 V/).waitFor();
  await page.getByLabel('Nombre del esquema').fill('Escalera norte');
  await button('Guardar esquema').click();
  await button('Abrir Escalera norte').waitFor();
  assert.equal((await apiGet(schemePath)).length,1);
  await button('Hoja en blanco').click();
  for(const k of ['alimentación','interruptor simple','lámpara'])await button('Agregar '+k).click();
  async function connectPins(kind,from,to){
    await page.getByLabel('Tipo de cable').selectOption(kind);
    await button(from).press('Enter');
    await button(to).press('Enter');
  }
  await connectPins('Fase','Alimentación 1 borne L','Interruptor simple 1 borne C');
  await connectPins('Retorno','Interruptor simple 1 borne 1','Lámpara 1 borne L');
  await connectPins('Neutro','Alimentación 1 borne N','Lámpara 1 borne N');
  await button('Accionar Interruptor simple 1').click();
  await page.getByText(/Lámpara 1 · Encendida/).waitFor();
  await page.getByText('Cables y componentes (3 cables)').click();
  await button('Quitar cable').last().click();
  await page.getByText(/Lámpara 1 · Apagada/).waitFor();
  await lessonButton('Mis precios').click();
  await lessonButton('Agregar material').click();
  await page.getByLabel('Nombre del material').fill('Cable E2E');
  await page.getByLabel('Unidad', { exact: true }).fill('m');
  await page.getByLabel('Precio por unidad (pesos)').fill('125,00');
  const matResp = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/materials'));
  await lessonButton('Guardar material').click();
  assert.equal((await matResp).status(), 200);
  await page.getByText('Cable E2E', { exact: true }).waitFor();
  await create('Cómputo', { 'ID de proyecto': 'Proyecto E2E', 'ID de material': 'Cable E2E', Cantidad: '2' });
  const quote = await create('Presupuestos', { 'Obra del presupuesto': 'Proyecto E2E', 'Mano de obra (pesos)': '100,25' });
  const quoteRow = page.getByRole('row').filter({ has: page.locator(`a[href="/api/quotations/${quote}/pdf"]`) });
  await quoteRow.getByRole('cell', { name: 'Proyecto E2E', exact: true }).waitFor();
  await quoteRow.getByRole('cell', { name: '1', exact: true }).waitFor();
  await quoteRow.getByRole('cell', { name: /\$\s*350,25/ }).waitFor();
  const pdf = await page.request.get(`${base}/api/quotations/${quote}/pdf`);
  assert.equal(pdf.status(), 200);
  assert.match(pdf.headers()['content-type'], /^application\/pdf/);
  assert.equal((await pdf.body()).subarray(0, 5).toString(), '%PDF-');
  const pdfText = async response => extractPdfText(await response.body());
  assert.match(await pdfText(pdf), /Proyecto: Proyecto E2E\s/);
  async function renameProject(name) {
    const response = await page.request.put(`${base}/api/projects/${project}`, {
      headers: { Origin: base }, data: { name }
    });
    assert.equal(response.status(), 200);
  }
  await renameProject('Obra renombrada');
  const downloadedAgain = await page.request.get(`${base}/api/quotations/${quote}/pdf`);
  assert.match(await pdfText(downloadedAgain), /Proyecto: Proyecto E2E\s/);
  await renameProject('Proyecto E2E');
  await create('Actividades', { 'ID de proyecto': 'Proyecto E2E', Descripción: 'Visita E2E', Fecha: '2026-11-16' });

  await openMore('Planos');
  const select = page.getByLabel('Proyecto', { exact: true });
  await select.locator('option').filter({ hasText: 'Proyecto E2E' }).waitFor({ state: 'attached' });
  await select.selectOption(String(project));
  await page.getByText('Este proyecto todavía no tiene plano.').waitFor();
  const png = async color => Buffer.from(await page.evaluate(color => {
    const canvas = document.createElement('canvas'); canvas.width = 2; canvas.height = 2;
    const context = canvas.getContext('2d'); context.fillStyle = color; context.fillRect(0, 0, 2, 2);
    return canvas.toDataURL('image/png').split(',')[1];
  }, color), 'base64');
  async function upload(data) {
    await page.getByLabel('Imagen del plano (obligatorio)').setInputFiles({ name: 'plano.png', mimeType: 'image/png', buffer: data });
    const response = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/plan-image'));
    await page.getByRole('button', { name: 'Guardar plano' }).click();
    assert.equal((await response).status(), 204);
    await page.getByText('Plano guardado.').waitFor();
    await page.getByAltText('Plano cargado del proyecto').waitFor();
  }
  await upload(await png('red'));
  const replacement = await png('blue');
  await upload(replacement);
  async function checkImage() {
    const response = await page.request.get(`${base}/api/projects/${project}/plan-image`);
    assert.equal(response.status(), 200);
    assert.deepEqual(await response.body(), replacement);
  }
  await checkImage();

  // Studio Paquete 1 (SP1-01..SP1-04): gabinete 24 (2 rieles), atributos, JSON y envío a obra real.
  const preExistingMatResp = await page.request.post(`${base}/api/materials`, {
    headers: { Origin: base },
    data: { name: 'Térmica 16A', category: 'Tablero', unit: 'u', price_cents: 1500000, supplier: 'Electro E2E' },
  });
  assert.equal(preExistingMatResp.status(), 200);
  const preExistingMat = await preExistingMatResp.json();
  const preExistingLineResp = await page.request.post(`${base}/api/project-materials`, {
    headers: { Origin: base },
    data: { project_id: project, material_id: preExistingMat.id, quantity: 1 },
  });
  assert.equal(preExistingLineResp.status(), 200);

  await page.evaluate(() => {
    localStorage.removeItem('cuentapropia.studio.v1');
    localStorage.removeItem('emonplan.studio.v1');
  });
  await openStudioDesktop();
  const cabinetSelect = page.getByLabel('Tamaño de gabinete', { exact: true });
  await cabinetSelect.selectOption('24');
  assert.equal(await page.getByRole('button', { name: /^Posición \d+: libre$/ }).count(), 24);
  await page.getByRole('button', { name: /^Térmica\s*2 módulos/ }).click();
  await studioSlot(page, 1).click();
  await page.getByRole('button', { name: /^Térmica\s*2 módulos/ }).click();
  await studioSlot(page, 3).click();
  await page.getByRole('button', { name: /Descargador DPS.*2 módulos/ }).click();
  await studioSlot(page, 5).click();
  await page.getByRole('button', { name: /Bornera N.*1 módulo/ }).click();
  await studioSlot(page, 13).click();

  await lessonButton('Mover Térmica, posiciones 1–2').click();
  await page.getByLabel('Especificación de compra', { exact: true }).selectOption('16A');
  await lessonButton('Mover Térmica, posiciones 3–4').click();
  await page.getByLabel('Especificación de compra', { exact: true }).selectOption('16A');

  await lessonButton('Conectar').click();
  await lessonButton('Térmica 16A, posición 1, L1 superior').click();
  await lessonButton('Bornera N, posición 13, N superior').click();
  await page.getByTestId('studio-wire-0').waitFor();
  await page.getByLabel('Color', { exact: true }).selectOption('azul');
  await page.getByLabel('Sección nominal (mm²)').fill('2.5');
  await page.getByLabel('Sección nominal (mm²)').press('Enter');
  const routeBeforeBend = await page.getByTestId('studio-wire-0').getAttribute('d');
  await lessonButton('Agregar quiebre').click();
  const routeAfterBend = await page.getByTestId('studio-wire-0').getAttribute('d');
  assert.notEqual(routeAfterBend, routeBeforeBend);

  await cabinetSelect.selectOption('12');
  assert.equal(await cabinetSelect.inputValue(), '24');
  await page.getByText(/liberá las posiciones 13–24/i).waitFor();

  const [jsonDownload] = await Promise.all([
    page.waitForEvent('download'),
    lessonButton('Exportar JSON').click(),
  ]);
  const jsonText = readFileSync(await jsonDownload.path(), 'utf8');
  assert.equal(JSON.parse(jsonText).cabinet, 24);
  assert.equal(JSON.parse(jsonText).moduleMm, 18);
  assert.equal(JSON.parse(jsonText).reservePercent, 20);

  const [pngDownload] = await Promise.all([
    page.waitForEvent('download'),
    lessonButton('Exportar PNG').click(),
  ]);
  const pngBytes = readFileSync(await pngDownload.path());
  assert.deepEqual(Array.from(pngBytes.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  const [pdfDownload] = await Promise.all([
    page.waitForEvent('download'),
    lessonButton('Exportar PDF').click(),
  ]);
  const pdfBytes = readFileSync(await pdfDownload.path());
  assert.equal(pdfBytes.subarray(0, 8).toString('ascii'), '%PDF-1.4');

  const importInput = page.getByLabel('Importar JSON', { exact: true });
  await importInput.setInputFiles({ name: 'roto.json', mimeType: 'application/json', buffer: Buffer.from('{roto') });
  await page.getByText(/no es un JSON válido/i).waitFor();
  assert.equal(await cabinetSelect.inputValue(), '24');

  await importInput.setInputFiles({ name: 'tablero-24.json', mimeType: 'application/json', buffer: Buffer.from(jsonText) });
  await page.getByText('Tablero importado desde JSON.', { exact: true }).waitFor();
  await studioSlot(page, 1, 'Térmica 16A').waitFor();
  await studioSlot(page, 13, 'Bornera N').waitFor();

  await studioMaterials(page).click();
  await page.getByRole('row', { name: /^Térmica 16A.*2 módulos.*2$/ }).waitFor();
  await page.getByRole('row', { name: /^Descargador DPS.*2 módulos.*1$/ }).waitFor();
  await page.getByRole('row', { name: /^Azul.*2,5 mm².*1\s+\d+,\d+\s*m/ }).waitFor();
  const targetWorkSelect = page.getByLabel('Obra de destino', { exact: true });
  await targetWorkSelect.locator('option').filter({ hasText: 'Proyecto E2E' }).waitFor({ state: 'attached' });
  await targetWorkSelect.selectOption(String(project));
  await lessonButton('Sumar a obra').click();
  await page.getByText(/Materiales sumados a Proyecto E2E\./).waitFor();

  const allMatsAfter = await (await page.request.get(`${base}/api/materials`)).json();
  const allLinesAfter = await (await page.request.get(`${base}/api/project-materials`)).json();
  const projectLinesAfter = allLinesAfter.filter(row => row.project_id === project);
  const breakerMatAfter = allMatsAfter.find(row => row.id === preExistingMat.id);
  assert.equal(breakerMatAfter.price_cents, 1500000);
  assert.equal(Number(projectLinesAfter.find(row => row.material_id === preExistingMat.id).quantity), 3);
  const dpsMat = allMatsAfter.find(row => row.name === 'Descargador DPS');
  const cabinetMat = allMatsAfter.find(row => row.name === 'Gabinete DIN 24 módulos');
  const cableMat = allMatsAfter.find(row => row.name === 'Cable unipolar 2,5 mm² (Azul)');
  assert.equal(dpsMat.price_cents, 0);
  assert.equal(cabinetMat.price_cents, 0);
  assert.equal(cableMat.category, 'Cables');
  assert.equal(cableMat.unit, 'm');
  assert.equal(cableMat.price_cents, 0);
  assert.equal(Number(projectLinesAfter.find(row => row.material_id === dpsMat.id).quantity), 1);
  assert.equal(Number(projectLinesAfter.find(row => row.material_id === cabinetMat.id).quantity), 1);
  const cableQty = Number(projectLinesAfter.find(row => row.material_id === cableMat.id).quantity);
  assert.ok(cableQty >= 0.5 && (cableQty * 2) % 1 === 0);

  // Registro público (/registro), aislamiento multi-usuario, cuenta propia y gestión de usuarios por admin.
  const registeredCtx = await browser.newContext();
  try {
    const regPage = await registeredCtx.newPage();
    await regPage.goto(`${base}/registro`);
    await regPage.getByRole('heading', { name: 'Crear cuenta', exact: true, level: 2 }).waitFor();
    await regPage.getByLabel('Nombre completo').fill('Martina Electricista');
    await regPage.getByLabel('Correo electrónico').fill('martina@example.invalid');
    await regPage.getByLabel('Contraseña').fill('martina-clave-1');
    await regPage.getByRole('button', { name: 'Crear cuenta', exact: true }).click();
    await regPage.getByRole('heading', { name: 'Tus trabajos', exact: true, level: 2 }).waitFor();
    assert.equal(new URL(regPage.url()).pathname, '/');

    // Aislamiento: Martina no ve proyectos, clientes ni precios del administrador.
    for (const resName of ['projects', 'clients', 'materials', 'quotations']) {
      const resp = await regPage.request.get(`${base}/api/${resName}`);
      assert.equal(resp.status(), 200);
      assert.deepEqual(await resp.json(), []);
    }
    // Martina no puede acceder al panel de administración de usuarios.
    assert.equal((await regPage.request.get(`${base}/api/users`)).status(), 403);

    // Martina actualiza su nombre y cambia su contraseña desde Mis datos.
    await regPage.getByRole('navigation', { name: 'Principal' }).getByRole('button', { name: 'Mis datos', exact: true }).click();
    await regPage.getByRole('heading', { name: 'Mi cuenta' }).waitFor();
    assert.equal(await regPage.getByRole('button', { name: 'Gestionar usuarios', exact: true }).count(), 0);
    await regPage.getByLabel('Nombre completo').fill('Martina Roldán');
    await regPage.getByRole('button', { name: 'Guardar cuenta', exact: true }).click();
    await regPage.getByText('Cuenta actualizada.', { exact: true }).waitFor();
    await regPage.getByLabel('Contraseña actual').fill('martina-clave-1');
    await regPage.getByLabel('Nueva contraseña').fill('martina-clave-2');
    await regPage.getByRole('button', { name: 'Cambiar contraseña', exact: true }).click();
    await regPage.getByText('Contraseña actualizada.', { exact: true }).waitFor();

    // Cierra sesión y vuelve a entrar con la nueva contraseña.
    await regPage.getByRole('main').getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
    await regPage.getByRole('button', { name: 'Ingresar', exact: true }).waitFor();
    await regPage.getByLabel('Usuario').fill('martina@example.invalid');
    await regPage.getByLabel('Contraseña').fill('martina-clave-2');
    await regPage.getByRole('button', { name: 'Ingresar', exact: true }).click();
    await regPage.getByRole('heading', { name: 'Tus trabajos', exact: true, level: 2 }).waitFor();

    // Administrador abre Mis datos → Gestionar usuarios, crea a Diego, desactiva a Martina y elimina a Diego.
    await nav().getByRole('button', { name: 'Mis datos', exact: true }).click();
    await page.getByRole('button', { name: 'Gestionar usuarios', exact: true }).click();
    await page.getByRole('heading', { name: 'Usuarios', exact: true, level: 2 }).waitFor();
    await page.getByText('Martina Roldán', { exact: true }).waitFor();

    await page.getByRole('button', { name: 'Agregar usuario', exact: true }).click();
    await page.getByLabel('Nombre completo').fill('Diego Instalador');
    await page.getByLabel('Correo electrónico').fill('diego@example.invalid');
    await page.getByLabel('Rol', { exact: true }).selectOption('user');
    await page.getByLabel('Contraseña').fill('diego-clave-1');
    await page.getByRole('button', { name: 'Crear usuario', exact: true }).click();
    await page.getByText('Diego Instalador', { exact: true }).waitFor();

    // Desactivar a Martina revoca inmediatamente su sesión activa.
    await page.getByRole('button', { name: 'Desactivar Martina Roldán', exact: true }).click();
    await page.getByRole('button', { name: 'Activar Martina Roldán', exact: true }).waitFor();
    assert.equal((await regPage.request.get(`${base}/api/me`)).status(), 401);

    // Eliminar a Diego con confirmación.
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Eliminar Diego Instalador', exact: true }).click();
    await page.getByText('Diego Instalador', { exact: true }).waitFor({ state: 'detached' });
  } finally {
    await registeredCtx.close();
  }

  const composeFiles = ['-f', 'compose.yaml'];
  if (existsSync('compose.ci.yaml')) composeFiles.push('-f', 'compose.ci.yaml');
  if (existsSync('compose.ci-image.yaml')) composeFiles.push('-f', 'compose.ci-image.yaml');
  const composeArgs = ['compose', ...composeFiles, '--env-file', '/dev/null'];
  execFileSync('docker', [...composeArgs, 'stop'], { stdio: 'inherit' });
  execFileSync('docker', [...composeArgs, 'up', '-d', '--no-build', '--wait', '--wait-timeout', '180'], { stdio: 'inherit' });
  base = `http://${execFileSync('docker', [...composeArgs, 'port', 'app', '8080'], { encoding: 'utf8' }).trim()}`;
  await page.goto(base);
  const usersAfterRestart = await page.request.get(`${base}/api/users`);
  assert.equal(usersAfterRestart.status(), 200);
  const usersListAfter = await usersAfterRestart.json();
  assert.ok(usersListAfter.some(u => u.email === 'martina@example.invalid' && u.name === 'Martina Roldán' && u.active === false));
  assert.ok(!usersListAfter.some(u => u.email === 'diego@example.invalid'));
  await nav().getByRole('button', { name: 'Trabajos', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(projectMvp) }).click();
  await verifyPilotPdf(2, '350,25');
  await openMore('Planos');
  await select.locator('option').filter({ hasText: 'Proyecto E2E' }).waitFor({ state: 'attached' });
  await select.selectOption(String(project));
  await page.getByAltText('Plano cargado del proyecto').waitFor();
  await checkImage();
  const projects = await page.request.get(`${base}/api/projects`);
  assert.ok((await projects.json()).some(row => row.id === project && row.name === 'Proyecto E2E'));
  assert.deepEqual(await apiGet(schemePath+'/'+savedScheme.id), {...savedDrawing,name:'Escalera norte'});
  console.log('E2E: flujo completo, reemplazo de plano y persistencia tras reinicio verificados');
} finally {
  await browser.close();
}
