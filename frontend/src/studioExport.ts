export type ExportPoint = {x: number; y: number};

export type ExportPart = {
  id: number;
  kind: string;
  position: number;
  width: number;
  name?: string;
  spec?: string;
  label: string;
  color: string;
  terminals: readonly string[];
  isDifferential: boolean;
  isDps: boolean;
};

export type ExportWire = {
  points: ExportPoint[];
  stroke: string;
  isGround: boolean;
};

export type ExportComponentGroup = {
  label: string;
  width: number;
  count: number;
};

export type ExportCableGroup = {
  label: string;
  sectionText: string;
  stroke?: string;
  count: number;
  estimatedMeters: number;
  purchaseMeters: number;
};

export type ExportBoardData = {
  name: string;
  supply: 'monofasico' | 'trifasico';
  cabinet: 12 | 18 | 24;
  columns: number;
  rows: number;
  moduleMm: number;
  reservePercent: number;
  installerName?: string;
  installerPhone?: string;
  parts: ExportPart[];
  wires: ExportWire[];
  groupedComponents: ExportComponentGroup[];
  groupedCables: ExportCableGroup[];
  totalEstimatedMeters: number;
  totalPurchaseMeters: number;
};

export type BuildSvgOptions = {
  includeHeader?: boolean;
  includeLegend?: boolean;
  theme?: 'dark' | 'print';
};

const RAIL_WIRING_HEIGHT = 280;
const RAIL_POSITION_HEIGHT = 44;
const RAIL_STRIDE = RAIL_WIRING_HEIGHT + RAIL_POSITION_HEIGHT;

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatNum(value: number, decimals = 2): string {
  return value.toFixed(decimals).replace('.', ',');
}

export function slugifyBoardName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'tablero';
}

function compactPartLines(part: ExportPart): {primary: string; secondary?: string} {
  const shortOneModNames: Record<string, string> = {
    breaker1p: 'TM 1P',
    busbar: 'Peine',
    neutral: 'Bornera N',
    earth: 'Bornera PE',
  };
  const baseName = part.width === 1 && shortOneModNames[part.kind]
    ? shortOneModNames[part.kind]
    : (part.name ?? part.label);
  if (part.spec) {
    const maxPrimary = Math.max(8, part.width * 12);
    const primary = baseName.length > maxPrimary ? `${baseName.slice(0, maxPrimary - 1)}…` : baseName;
    return {primary, secondary: part.spec};
  }
  const maxChars = Math.max(10, part.width * 12);
  return {
    primary: baseName.length > maxChars ? `${baseName.slice(0, maxChars - 1)}…` : baseName,
  };
}

export function buildBoardSvg(
  data: ExportBoardData,
  options: BuildSvgOptions = {},
): {svg: string; width: number; height: number} {
  const includeHeader = options.includeHeader ?? true;
  const includeLegend = options.includeLegend ?? includeHeader;
  const theme = options.theme ?? 'dark';
  const isPrint = theme === 'print';

  const padX = 56;
  const headerH = includeHeader ? 82 : 16;
  const showLegend = includeLegend && data.groupedCables.length > 0;
  const legendRows = showLegend ? Math.ceil(data.groupedCables.length / 3) : 0;
  const legendH = showLegend ? 32 + legendRows * 24 : 0;
  const footerPad = showLegend ? legendH + 24 : 24;

  const railAreaW = data.columns * 100;
  const railAreaH = data.rows === 2 ? RAIL_WIRING_HEIGHT + RAIL_STRIDE : RAIL_WIRING_HEIGHT;
  const width = railAreaW + padX * 2;
  const height = headerH + RAIL_POSITION_HEIGHT + railAreaH + footerPad;
  const originX = padX;
  const originY = headerH + RAIL_POSITION_HEIGHT;

  const palette = isPrint
    ? {
        outerBg: '#ffffff',
        cabinetBg: '#eef3f4',
        cabinetStroke: '#9cb2b7',
        slotBg: '#dde8ea',
        slotStroke: '#7f989e',
        slotText: '#18313a',
        emptyStroke: '#7d979d',
        wireHalo: '#ffffff',
      }
    : {
        outerBg: '#132c35',
        cabinetBg: '#263e49',
        cabinetStroke: '#859fa3',
        slotBg: '#1a3039',
        slotStroke: '#536d75',
        slotText: '#d8ebe8',
        emptyStroke: '#8fa6ae',
        wireHalo: '#a5bbc3',
      };

  const occupied = new Set<number>();
  for (const part of data.parts) {
    for (let pos = part.position; pos < part.position + part.width; pos++) occupied.add(pos);
  }

  const slotsMarkup: string[] = [];
  const partsMarkup: string[] = [];
  const terminalsMarkup: string[] = [];

  for (let rail = 0; rail < data.rows; rail++) {
    const baseY = originY + rail * RAIL_STRIDE;
    slotsMarkup.push(
      `<rect x="${originX - 8}" y="${baseY + 120}" width="${railAreaW + 16}" height="40" rx="3" fill="#b4c4c6" stroke="#6d8589" stroke-width="1.5" />`
    );
    for (let col = 1; col <= data.columns; col++) {
      const position = rail * data.columns + col;
      const x = originX + (col - 1) * 100;
      slotsMarkup.push(
        `<rect x="${x + 3}" y="${baseY - 38}" width="94" height="30" rx="4" fill="${palette.slotBg}" stroke="${palette.slotStroke}" stroke-width="1.2" />` +
        `<text x="${x + 50}" y="${baseY - 18}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="700" fill="${palette.slotText}">${String(position).padStart(2, '0')}</text>`
      );
      if (!occupied.has(position)) {
        slotsMarkup.push(
          `<rect x="${x + 4}" y="${baseY + 66}" width="92" height="148" rx="4" fill="none" stroke="${palette.emptyStroke}" stroke-width="1.5" stroke-dasharray="6 4" />`
        );
      }
    }
  }

  for (const part of data.parts) {
    const rail = Math.floor((part.position - 1) / data.columns);
    const col = ((part.position - 1) % data.columns) + 1;
    const baseY = originY + rail * RAIL_STRIDE;
    const x = originX + (col - 1) * 100 + 3;
    const w = part.width * 100 - 6;
    const y = baseY + 64;
    const h = 152;
    const {primary, secondary} = compactPartLines(part);

    const textBlock = secondary
      ? `<text x="${x + w / 2}" y="${y + h - 24}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="${part.width === 1 ? 13 : 14}" font-weight="700" fill="#18313a">${escapeXml(primary)}</text>` +
        `<rect x="${x + 10}" y="${y + h - 20}" width="${w - 20}" height="17" rx="3" fill="#102e3d" />` +
        `<text x="${x + w / 2}" y="${y + h - 7}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700" fill="#ffffff">${escapeXml(secondary)}</text>`
      : `<text x="${x + w / 2}" y="${y + h - 10}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="${part.width === 1 ? 13 : 14}" font-weight="700" fill="#18313a">${escapeXml(primary)}</text>`;

    partsMarkup.push(
      `<g>` +
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="#d5dfdd" stroke="#50696d" stroke-width="1.5" />` +
      `<rect x="${x + 6}" y="${y + 20}" width="${w - 12}" height="${secondary ? 88 : 100}" rx="4" fill="#f8faf7" />` +
      `<line x1="${x + 6}" y1="${y + 25}" x2="${x + w - 6}" y2="${y + 25}" stroke="${part.color}" stroke-width="7" />` +
      `<rect x="${x + 12}" y="${y + 52}" width="${w - 24}" height="24" rx="4" fill="#314951" />` +
      `<line x1="${x + 20}" y1="${y + 62}" x2="${x + w - 20}" y2="${y + 62}" stroke="#9caeae" stroke-width="5" stroke-linecap="round" />` +
      (part.isDifferential ? `<rect x="${x + w - 34}" y="${y + 56}" width="14" height="15" rx="3" fill="#e0b45a" />` : '') +
      (part.isDps ? `<circle cx="${x + w / 2}" cy="${y + 64}" r="6" fill="#67ba69" />` : '') +
      textBlock +
      `</g>`
    );

    part.terminals.forEach((terminal, idx) => {
      const tx = originX + (col - 1 + idx) * 100 + 50;
      const topY = baseY + 32;
      const botY = baseY + 248;
      terminalsMarkup.push(
        `<g>` +
        `<circle cx="${tx}" cy="${topY}" r="15" fill="#f5f9f8" stroke="#45656b" stroke-width="1.8" />` +
        `<text x="${tx}" y="${topY + 4}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700" fill="#102e3d">${escapeXml(terminal)}</text>` +
        `<circle cx="${tx}" cy="${botY}" r="15" fill="#f5f9f8" stroke="#45656b" stroke-width="1.8" />` +
        `<text x="${tx}" y="${botY + 4}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700" fill="#102e3d">${escapeXml(terminal)}</text>` +
        `</g>`
      );
    });
  }

  const wiresMarkup = data.wires.map(wire => {
    if (wire.points.length < 2) return '';
    const d = wire.points
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${originX + pt.x} ${originY + pt.y}`)
      .join(' ');
    return `<g fill="none" stroke-linejoin="round" stroke-linecap="round">` +
      `<path d="${d}" stroke="${palette.wireHalo}" stroke-width="7.5" />` +
      `<path d="${d}" stroke="${wire.stroke}" stroke-width="4.2" />` +
      (wire.isGround ? `<path d="${d}" stroke="#f6dd63" stroke-width="4.2" stroke-dasharray="7 6" />` : '') +
      `</g>`;
  });

  const headerMarkup: string[] = [];
  if (includeHeader) {
    const supplyLabel = data.supply === 'trifasico' ? 'Trifásico' : 'Monofásico';
    const maxTitleChars = Math.max(42, Math.floor((width - 96) / 13));
    const displayTitle = truncateText(data.name || 'Tablero sin título', maxTitleChars);
    const issuerPart = data.installerName ? `${data.installerName} · ` : '';
    const subtitle = `${issuerPart}${supplyLabel} · Gabinete DIN ${data.cabinet} módulos · ${occupied.size}/${data.cabinet} ocupados · Escala ${formatNum(data.moduleMm, data.moduleMm % 1 === 0 ? 0 : 1)} mm/mód · Reserva ${data.reservePercent}%`;
    headerMarkup.push(
      `<rect x="18" y="14" width="${width - 36}" height="56" rx="8" fill="#0d222a" stroke="#254650" stroke-width="1.5" />`,
      `<text x="36" y="39" font-family="system-ui, -apple-system, sans-serif" font-size="22" font-weight="700" fill="#ffffff">${escapeXml(displayTitle)}</text>`,
      `<text x="36" y="60" font-family="system-ui, -apple-system, sans-serif" font-size="13" fill="#bfd4d4">${escapeXml(truncateText(subtitle, Math.floor((width - 96) / 7.5)))}</text>`,
    );
  }

  const legendMarkup: string[] = [];
  if (showLegend) {
    const legendY = originY + railAreaH + 14;
    const colWidth = (width - 72) / 3;
    legendMarkup.push(
      `<rect x="18" y="${legendY}" width="${width - 36}" height="${legendH}" rx="8" fill="#0d222a" stroke="#254650" stroke-width="1.5" />`,
      `<text x="34" y="${legendY + 21}" font-family="system-ui, -apple-system, sans-serif" font-size="13" font-weight="700" fill="#8ad6cb">Cables estimados (compra sugerida en múltiplos de 0,5 m)</text>`,
    );
    data.groupedCables.forEach((cable, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const lx = 34 + col * colWidth;
      const ly = legendY + 42 + row * 24;
      const swatch = cable.stroke ?? '#b5c5d0';
      const itemText = `${cable.label} · ${cable.sectionText} (${formatNum(cable.purchaseMeters, 1)} m)`;
      legendMarkup.push(
        `<circle cx="${lx + 6}" cy="${ly - 4}" r="5.5" fill="${swatch}" stroke="#ffffff" stroke-width="1.2" />`,
        `<text x="${lx + 18}" y="${ly}" font-family="system-ui, -apple-system, sans-serif" font-size="12.5" fill="#e9f4f0">${escapeXml(truncateText(itemText, 44))}</text>`,
      );
    });
  }

  const cabinetBoxY = includeHeader ? headerH - 4 : 8;
  const cabinetBoxH = originY + railAreaH - cabinetBoxY + 10;

  // Orden de capas: riel/slots -> piezas -> cables -> bornes (los cables nunca tachan L1/N/PE).
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="${palette.outerBg}" />`,
    ...headerMarkup,
    `<rect x="18" y="${cabinetBoxY}" width="${width - 36}" height="${cabinetBoxH}" rx="8" fill="${palette.cabinetBg}" stroke="${palette.cabinetStroke}" stroke-width="${isPrint ? 2 : 4}" />`,
    ...slotsMarkup,
    ...partsMarkup,
    ...wiresMarkup,
    ...terminalsMarkup,
    ...legendMarkup,
    `</svg>`,
  ].join('');

  return {svg, width, height};
}

function renderSvgOnCanvas(
  svg: string,
  width: number,
  height: number,
  scale = 2,
  bgColor = '#132c35',
): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const svgBlob = new Blob([svg], {type: 'image/svg+xml;charset=utf-8'});
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas no disponible');
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(url);
        resolve(canvas);
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo renderizar el diagrama'));
    };
    img.src = url;
  });
}

export async function exportBoardPngBlob(data: ExportBoardData): Promise<Blob> {
  const {svg, width, height} = buildBoardSvg(data, {includeHeader: true, includeLegend: true, theme: 'dark'});
  const canvas = await renderSvgOnCanvas(svg, width, height, 2, '#132c35');
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('No se pudo generar el PNG'));
    }, 'image/png');
  });
}

function encodeWinAnsi(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const ch of text) {
    let code = ch.charCodeAt(0);
    if (ch === '–') code = 0x96;
    else if (ch === '—') code = 0x97;
    else if (ch === '…') {
      bytes.push(0x2e, 0x2e, 0x2e);
      continue;
    } else if (ch === '→') {
      bytes.push(0x2d, 0x3e);
      continue;
    } else if (code > 0xff) {
      code = 0x3f;
    }
    if (code === 0x28 || code === 0x29 || code === 0x5c) {
      bytes.push(0x5c);
    }
    bytes.push(code);
  }
  return new Uint8Array(bytes);
}

function asciiBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] ?? '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function truncateText(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars - 3)}...` : text;
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function buildBoardPdfBytes(
  data: ExportBoardData,
  jpegBytes: Uint8Array,
  imageWidthPx: number,
  imageHeightPx: number,
): Uint8Array<ArrayBuffer> {
  const landscape = data.cabinet === 18;
  const pageW = landscape ? 841.89 : 595.28;
  const pageH = landscape ? 595.28 : 841.89;
  const margin = 38;
  const contentW = pageW - margin * 2;

  const pages: Uint8Array[][] = [[]];
  let pageOps = pages[0];
  let y = pageH - margin;

  const pushAscii = (cmd: string) => {
    pageOps.push(asciiBytes(`${cmd}\n`));
  };

  const drawText = (
    text: string,
    x: number,
    baselineY: number,
    size: number,
    bold = false,
    rgb: [number, number, number] = [0.08, 0.16, 0.21],
  ) => {
    pageOps.push(
      asciiBytes(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb[0]} ${rgb[1]} ${rgb[2]} rg 1 0 0 1 ${x.toFixed(2)} ${baselineY.toFixed(2)} Tm (`),
      encodeWinAnsi(text),
      asciiBytes(`) Tj ET\n`),
    );
  };

  const ensureSpace = (needed: number, onNewPage?: () => void) => {
    if (y - needed < 56) {
      pageOps = [];
      pages.push(pageOps);
      y = pageH - margin;
      onNewPage?.();
    }
  };

  // Encabezado limpio con marca del instalador
  const headerH = data.installerPhone ? 74 : 64;
  pushAscii(`0.063 0.18 0.239 rg ${margin} ${(y - headerH).toFixed(2)} ${contentW.toFixed(2)} ${headerH} re f`);
  const topLabel = data.installerName
    ? `${truncateText(data.installerName.toUpperCase(), 42)} · FICHA TÉCNICA DE TABLERO DIN`
    : 'CUENTA PROPIA · FICHA TÉCNICA DE TABLERO DIN';
  drawText(topLabel, margin + 14, y - 19, 9, true, [0.54, 0.84, 0.80]);
  drawText(truncateText(data.name || 'Tablero sin título', landscape ? 72 : 50), margin + 14, y - 39, 16, true, [1, 1, 1]);

  const supplyLabel = data.supply === 'trifasico' ? 'Trifásico' : 'Monofásico';
  const today = new Date().toLocaleDateString('es-AR');
  const metaLine = `${supplyLabel} · Gabinete DIN ${data.cabinet} módulos · Escala ${formatNum(data.moduleMm, data.moduleMm % 1 === 0 ? 0 : 1)} mm/módulo · Reserva ${data.reservePercent}% · ${today}`;
  drawText(truncateText(metaLine, landscape ? 130 : 92), margin + 14, y - 54, 8.8, false, [0.83, 0.90, 0.92]);
  if (data.installerPhone) {
    drawText(truncateText(`Tel / WhatsApp: ${data.installerPhone}`, landscape ? 130 : 92), margin + 14, y - 66, 8.6, false, [0.76, 0.92, 0.89]);
  }
  y -= headerH + 14;

  // Diagrama del tablero (sin doble encabezado, fondo claro apto impresión)
  const maxImgW = contentW;
  const maxImgH = landscape ? 245 : 300;
  const aspect = imageWidthPx / Math.max(1, imageHeightPx);
  let drawW = maxImgW;
  let drawH = drawW / aspect;
  if (drawH > maxImgH) {
    drawH = maxImgH;
    drawW = drawH * aspect;
  }
  const imgX = margin + (contentW - drawW) / 2;
  const imgY = y - drawH;
  pushAscii(`q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${imgX.toFixed(2)} ${imgY.toFixed(2)} cm /Im1 Do Q`);
  pushAscii(`0.76 0.84 0.86 RG 0.8 w ${imgX.toFixed(2)} ${imgY.toFixed(2)} ${drawW.toFixed(2)} ${drawH.toFixed(2)} re S`);
  y = imgY - 20;

  // Tabla de Componentes
  const compCols = {
    piece: margin + 6,
    mods: margin + contentW * 0.62,
    qty: margin + contentW * 0.88,
  };
  const drawComponentsHeader = () => {
    pushAscii(`0.93 0.96 0.96 rg ${margin} ${(y - 16).toFixed(2)} ${contentW.toFixed(2)} 18 re f`);
    drawText('Pieza', compCols.piece, y - 11, 9, true);
    drawText('Módulos DIN', compCols.mods, y - 11, 9, true);
    drawText('Cantidad', compCols.qty, y - 11, 9, true);
    y -= 22;
  };

  ensureSpace(46);
  drawText('Componentes DIN', margin, y, 12, true, [0.06, 0.18, 0.24]);
  y -= 14;
  if (data.groupedComponents.length === 0) {
    drawText('No hay componentes montados en el tablero.', margin, y, 9.5, false, [0.27, 0.36, 0.40]);
    y -= 20;
  } else {
    drawComponentsHeader();
    for (const item of data.groupedComponents) {
      ensureSpace(20, () => {
        drawText('Componentes DIN (cont.)', margin, y, 11, true, [0.06, 0.18, 0.24]);
        y -= 14;
        drawComponentsHeader();
      });
      drawText(truncateText(item.label, landscape ? 76 : 52), compCols.piece, y - 8, 9.5);
      drawText(`${item.width} ${item.width === 1 ? 'módulo' : 'módulos'}`, compCols.mods, y - 8, 9.5);
      drawText(String(item.count), compCols.qty + 16, y - 8, 9.5, true);
      pushAscii(`0.85 0.90 0.91 RG 0.5 w ${margin} ${(y - 14).toFixed(2)} m ${(margin + contentW).toFixed(2)} ${(y - 14).toFixed(2)} l S`);
      y -= 18;
    }
    y -= 10;
  }

  // Tabla de Cables estimados
  const cableCols = {
    desc: margin + 6,
    count: margin + contentW * 0.54,
    est: margin + contentW * 0.67,
    buy: margin + contentW * 0.83,
  };
  const drawCablesHeader = () => {
    pushAscii(`0.93 0.96 0.96 rg ${margin} ${(y - 16).toFixed(2)} ${contentW.toFixed(2)} 18 re f`);
    drawText('Color y sección', cableCols.desc, y - 11, 9, true);
    drawText('Tramos', cableCols.count, y - 11, 9, true);
    drawText('Estimado', cableCols.est, y - 11, 9, true);
    drawText('Compra (0,5 m)', cableCols.buy, y - 11, 9, true);
    y -= 22;
  };

  ensureSpace(54);
  drawText('Cables estimados (recorrido geométrico + reserva)', margin, y, 12, true, [0.06, 0.18, 0.24]);
  y -= 14;
  if (data.groupedCables.length === 0) {
    drawText('No hay tramos de cable registrados.', margin, y, 9.5, false, [0.27, 0.36, 0.40]);
    y -= 20;
  } else {
    drawCablesHeader();
    for (const cable of data.groupedCables) {
      ensureSpace(20, () => {
        drawText('Cables estimados (cont.)', margin, y, 11, true, [0.06, 0.18, 0.24]);
        y -= 14;
        drawCablesHeader();
      });
      drawText(truncateText(`${cable.label} · ${cable.sectionText}`, landscape ? 66 : 46), cableCols.desc, y - 8, 9.5);
      drawText(String(cable.count), cableCols.count + 10, y - 8, 9.5);
      drawText(`${formatNum(cable.estimatedMeters, 2)} m`, cableCols.est, y - 8, 9.5);
      drawText(`${formatNum(cable.purchaseMeters, 1)} m`, cableCols.buy + 12, y - 8, 9.5, true);
      pushAscii(`0.85 0.90 0.91 RG 0.5 w ${margin} ${(y - 14).toFixed(2)} m ${(margin + contentW).toFixed(2)} ${(y - 14).toFixed(2)} l S`);
      y -= 18;
    }
    ensureSpace(22, () => {
      drawText('Cables estimados (cont.)', margin, y, 11, true, [0.06, 0.18, 0.24]);
      y -= 14;
      drawCablesHeader();
    });
    pushAscii(`0.89 0.96 0.94 rg ${margin} ${(y - 16).toFixed(2)} ${contentW.toFixed(2)} 18 re f`);
    drawText('Total cables estimados', cableCols.desc, y - 11, 9.5, true, [0.08, 0.35, 0.29]);
    drawText(`${formatNum(data.totalEstimatedMeters, 2)} m`, cableCols.est, y - 11, 9.5, true, [0.08, 0.35, 0.29]);
    drawText(`${formatNum(data.totalPurchaseMeters, 1)} m`, cableCols.buy + 12, y - 11, 9.5, true, [0.08, 0.35, 0.29]);
    y -= 26;
  }

  // Nota técnica en el cierre
  const disclaimer = 'Estimación geométrica basada en el recorrido dibujado, escala DIN y margen de reserva configurados por el usuario. No reemplaza verificación normativa ni cálculo eléctrico.';
  const noteLines = wrapText(disclaimer, landscape ? 132 : 94);
  ensureSpace(noteLines.length * 12 + 14);
  pushAscii(`0.80 0.87 0.88 RG 0.6 w ${margin} ${(y + 4).toFixed(2)} m ${(margin + contentW).toFixed(2)} ${(y + 4).toFixed(2)} l S`);
  y -= 10;
  for (const line of noteLines) {
    drawText(line, margin, y, 8.2, false, [0.30, 0.40, 0.44]);
    y -= 11;
  }

  // Numeración de páginas en todas las hojas
  const totalPages = pages.length;
  pages.forEach((ops, idx) => {
    const label = `Página ${idx + 1} / ${totalPages}`;
    ops.push(
      asciiBytes(`BT /F1 8 Tf 0.35 0.45 0.49 rg 1 0 0 1 ${(pageW - margin - 52).toFixed(2)} 22.00 Tm (`),
      encodeWinAnsi(label),
      asciiBytes(`) Tj ET\n`),
    );
  });

  const objects: Array<{id: number; body: Uint8Array}> = [];
  const pageIds = pages.map((_, idx) => 6 + idx * 2);

  objects.push({id: 1, body: asciiBytes('<< /Type /Catalog /Pages 2 0 R >>')});
  objects.push({
    id: 2,
    body: asciiBytes(`<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`),
  });
  objects.push({
    id: 3,
    body: asciiBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
  });
  objects.push({
    id: 4,
    body: asciiBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'),
  });
  objects.push({
    id: 5,
    body: concatBytes([
      asciiBytes(
        `<< /Type /XObject /Subtype /Image /Width ${imageWidthPx} /Height ${imageHeightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`,
      ),
      jpegBytes,
      asciiBytes('\nendstream'),
    ]),
  });

  pages.forEach((ops, idx) => {
    const pageId = 6 + idx * 2;
    const contentId = pageId + 1;
    const streamBytes = concatBytes(ops);
    objects.push({
      id: pageId,
      body: asciiBytes(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /Im1 5 0 R >> >> /Contents ${contentId} 0 R >>`,
      ),
    });
    objects.push({
      id: contentId,
      body: concatBytes([
        asciiBytes(`<< /Length ${streamBytes.length} >>\nstream\n`),
        streamBytes,
        asciiBytes('endstream'),
      ]),
    });
  });

  const pdfChunks: Uint8Array[] = [];
  const header = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  pdfChunks.push(header);
  let byteOffset = header.length;

  const offsets: number[] = new Array(objects.length + 1).fill(0);
  for (const obj of objects) {
    offsets[obj.id] = byteOffset;
    const prefix = asciiBytes(`${obj.id} 0 obj\n`);
    const suffix = asciiBytes('\nendobj\n');
    pdfChunks.push(prefix, obj.body, suffix);
    byteOffset += prefix.length + obj.body.length + suffix.length;
  }

  const xrefOffset = byteOffset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let id = 1; id <= objects.length; id++) {
    xrefLines.push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  xrefLines.push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  pdfChunks.push(asciiBytes(xrefLines.join('')));

  return concatBytes(pdfChunks);
}

export async function exportBoardPdfBlob(data: ExportBoardData): Promise<Blob> {
  const {svg, width, height} = buildBoardSvg(data, {includeHeader: false, includeLegend: false, theme: 'print'});
  const canvas = await renderSvgOnCanvas(svg, width, height, 2, '#ffffff');
  const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.96);
  const jpegBytes = dataUrlToBytes(jpegDataUrl);
  const pdfBytes = buildBoardPdfBytes(data, jpegBytes, canvas.width, canvas.height);
  return new Blob([pdfBytes], {type: 'application/pdf'});
}
