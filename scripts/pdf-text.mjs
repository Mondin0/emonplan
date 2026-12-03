import { inflateSync } from 'node:zlib';

const win1252 = new TextDecoder('windows-1252');

function readPdfLiteral(src, start) {
  const bytes = [];
  let i = start + 1;
  let depth = 1;
  while (i < src.length && depth > 0) {
    const ch = src.charCodeAt(i++);
    if (ch === 0x5c) { // '\'
      if (i >= src.length) break;
      const next = src.charCodeAt(i++);
      if (next === 0x6e) bytes.push(0x0a);      // \n
      else if (next === 0x72) bytes.push(0x0d); // \r
      else if (next === 0x74) bytes.push(0x09); // \t
      else if (next === 0x62) bytes.push(0x08); // \b
      else if (next === 0x66) bytes.push(0x0c); // \f
      else if (next === 0x0d) { if (src.charCodeAt(i) === 0x0a) i++; }
      else if (next === 0x0a) { /* line continuation */ }
      else if (next >= 0x30 && next <= 0x37) {
        let oct = String.fromCharCode(next);
        for (let k = 0; k < 2 && i < src.length; k++) {
          const d = src.charCodeAt(i);
          if (d >= 0x30 && d <= 0x37) { oct += String.fromCharCode(d); i++; }
          else break;
        }
        bytes.push(parseInt(oct, 8) & 0xff);
      } else {
        bytes.push(next);
      }
      continue;
    }
    if (ch === 0x28) { depth++; bytes.push(ch); }
    else if (ch === 0x29) { depth--; if (depth > 0) bytes.push(ch); }
    else bytes.push(ch);
  }
  return { text: win1252.decode(Uint8Array.from(bytes)), nextIndex: i };
}

function extractTextFromContentStream(streamText, lines) {
  let i = 0;
  let inArray = false;
  let arrayParts = [];
  let lastLiteral = null;

  while (i < streamText.length) {
    const ch = streamText[i];
    if (ch === '(') {
      const { text, nextIndex } = readPdfLiteral(streamText, i);
      i = nextIndex;
      if (inArray) arrayParts.push(text);
      else lastLiteral = text;
      continue;
    }
    if (ch === '[') {
      inArray = true;
      arrayParts = [];
      i++;
      continue;
    }
    if (ch === ']') {
      inArray = false;
      i++;
      continue;
    }
    if (!inArray && ch === 'T' && (streamText[i + 1] === 'j' || streamText[i + 1] === 'J')) {
      const prev = i > 0 ? streamText[i - 1] : ' ';
      const after = streamText[i + 2] ?? ' ';
      const boundary = c => /\s|[()[\]<>\/%]/.test(c);
      if (boundary(prev) && boundary(after)) {
        if (streamText[i + 1] === 'j' && lastLiteral !== null) {
          lines.push(lastLiteral);
          lastLiteral = null;
        } else if (streamText[i + 1] === 'J' && arrayParts.length > 0) {
          lines.push(arrayParts.join(''));
          arrayParts = [];
        }
        i += 2;
        continue;
      }
    }
    i++;
  }
}

export function extractPdfText(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new Error('Entrada inválida: no comienza con %PDF-');
  }
  const raw = buf.toString('latin1');
  const lines = [];
  let pos = 0;

  while (pos < raw.length) {
    const streamIdx = raw.indexOf('stream', pos);
    if (streamIdx === -1) break;
    let dataStart = streamIdx + 6;
    if (raw[dataStart] === '\r' && raw[dataStart + 1] === '\n') dataStart += 2;
    else if (raw[dataStart] === '\n') dataStart += 1;
    else { pos = dataStart; continue; }

    const endIdx = raw.indexOf('endstream', dataStart);
    if (endIdx === -1) break;
    let dataEnd = endIdx;
    if (dataEnd > dataStart && raw[dataEnd - 1] === '\n') dataEnd--;
    if (dataEnd > dataStart && raw[dataEnd - 1] === '\r') dataEnd--;

    const dictStart = Math.max(0, streamIdx - 256);
    const dict = raw.slice(dictStart, streamIdx);
    const slice = buf.subarray(dataStart, dataEnd);
    let content = null;
    if (dict.includes('/FlateDecode')) {
      try { content = inflateSync(slice).toString('latin1'); } catch { content = null; }
    } else {
      content = slice.toString('latin1');
    }
    if (content && (content.includes('Tj') || content.includes('TJ'))) {
      extractTextFromContentStream(content, lines);
    }
    pos = endIdx + 9;
  }

  return `${lines.join('\n')}\n`;
}
