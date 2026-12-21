import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = new Uint8Array(readFileSync(path.join(root, 'apps', 'web', 'public', 'resources', 'volume-5.pdf')));
const pdf = await getDocument({ data, isEvalSupported: false, disableFontFace: true }).promise;
for (const p of [3, 12]) {
  const page = await pdf.getPage(p);
  const content = await page.getTextContent();
  const lines = new Map();
  for (const item of content.items) {
    if (!item.str) continue;
    const y = Math.round(item.transform?.[5] ?? 0);
    if (!lines.has(y)) lines.set(y, []);
    lines.get(y).push(item.str);
  }
  console.log(`=== volume-5 page ${p} ===`);
  for (const [, parts] of [...lines.entries()].sort((a, b) => b[0] - a[0])) {
    const line = parts.join('').replace(/\s+/g, ' ').trim();
    if (line) console.log(`  |${line}`);
  }
}
await pdf.destroy();
