// Dump outline titles (with depth) per volume + volume-2 front-matter text.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'apps', 'web', 'public', 'resources');
const which = process.argv[2] ?? 'outline'; // 'outline' | 'v2toc'

function flatten(items, depth = 0, out = []) {
  for (const item of items) {
    out.push({ title: String(item.title ?? '').trim(), depth });
    if (item.items?.length) flatten(item.items, depth + 1, out);
  }
  return out;
}

async function pageLines(pdf, p) {
  const page = await pdf.getPage(p);
  const content = await page.getTextContent();
  const lines = new Map();
  for (const item of content.items) {
    if (!item.str) continue;
    const y = Math.round(item.transform?.[5] ?? 0);
    if (!lines.has(y)) lines.set(y, []);
    lines.get(y).push(item.str);
  }
  return [...lines.entries()].sort((a, b) => b[0] - a[0]).map(([, parts]) => parts.join('').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

if (which === 'outline') {
  for (let n = 1; n <= 8; n++) {
    const data = new Uint8Array(readFileSync(path.join(pdfDir, `volume-${n}.pdf`)));
    const pdf = await getDocument({ data, isEvalSupported: false, disableFontFace: true }).promise;
    let flat = [];
    try { const o = await pdf.getOutline(); if (o?.length) flat = flatten(o); } catch {}
    console.log(`\n=== volume-${n} (${flat.length} outline entries) ===`);
    for (const it of flat.slice(0, 60)) console.log(`  d${it.depth} ${it.title}`);
    if (flat.length > 60) console.log(`  ... +${flat.length - 60} more`);
    await pdf.destroy();
  }
} else {
  const data = new Uint8Array(readFileSync(path.join(pdfDir, 'volume-2.pdf')));
  const pdf = await getDocument({ data, isEvalSupported: false, disableFontFace: true }).promise;
  for (let p = 1; p <= 8; p++) {
    console.log(`\n=== volume-2 page ${p} ===`);
    for (const line of await pageLines(pdf, p)) console.log(`  |${line}`);
  }
  await pdf.destroy();
}
