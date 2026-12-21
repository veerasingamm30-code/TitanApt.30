// Analysis pass: outline depth histogram per volume + printed-TOC detection.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'apps', 'web', 'public', 'resources');

function flatten(items, depth = 0, out = []) {
  for (const item of items) {
    out.push({ title: String(item.title ?? '').trim(), depth });
    if (item.items?.length) flatten(item.items, depth + 1, out);
  }
  return out;
}

for (let n = 1; n <= 8; n++) {
  const file = `volume-${n}.pdf`;
  const data = new Uint8Array(readFileSync(path.join(pdfDir, file)));
  const pdf = await getDocument({ data, isEvalSupported: false, disableFontFace: true }).promise;
  let flat = [];
  let hasOutline = false;
  try {
    const outline = await pdf.getOutline();
    if (outline?.length) { hasOutline = true; flat = flatten(outline); }
  } catch {}
  const hist = {};
  for (const it of flat) hist[it.depth] = (hist[it.depth] ?? 0) + 1;

  // Printed TOC detection: dot-leader lines "Title .... 12" in first 20 pages.
  let tocPages = [];
  let tocEntries = 0;
  for (let p = 1; p <= Math.min(20, pdf.numPages); p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const lines = new Map();
    for (const item of content.items) {
      if (!item.str) continue;
      const y = Math.round(item.transform?.[5] ?? 0);
      if (!lines.has(y)) lines.set(y, []);
      lines.get(y).push(item.str);
    }
    const text = [...lines.values()].map((parts) => parts.join('')).join('\n');
    const matches = text.split('\n').filter((l) => /(\.{3,}|…|\s\d{1,3}\s*$)/.test(l) && /[A-Za-z]{3}/.test(l) && /\d{1,3}\s*$/.test(l.trim()));
    if (matches.length >= 5) { tocPages.push(p); tocEntries += matches.length; }
  }
  console.log(`volume-${n} pages=${pdf.numPages} outline=${hasOutline} depthHist=${JSON.stringify(hist)} tocPages=[${tocPages.join(',')}] tocEntries~${tocEntries}`);
  await pdf.destroy();
}
