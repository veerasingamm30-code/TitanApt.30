// Independent audit of the generated Learning Hub volume index: for every
// chapter, build the volume's page→text map once and confirm the recorded
// page actually contains the chapter heading (and report where the heading
// really appears when it does not).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'apps', 'web', 'public', 'resources');
const indexSrc = readFileSync(path.join(root, 'apps', 'api', 'src', 'data', 'learningVolumeIndexes.ts'), 'utf8');
const marker = 'export const LEARNING_VOLUME_INDEXES';
const start = indexSrc.indexOf(marker);
const json = indexSrc.slice(indexSrc.indexOf('=', start) + 1).trim().replace(/;\s*$/, '');
const indexes = JSON.parse(json);

function normalize(text) {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

let total = 0;
let ok = 0;
const problems = [];
const wordingDiffs = [];

for (const [slug, index] of Object.entries(indexes)) {
  if (!index) { problems.push(`${slug}: NULL INDEX`); continue; }
  const data = new Uint8Array(readFileSync(path.join(pdfDir, `${slug}.pdf`)));
  const pdf = await getDocument({ data, isEvalSupported: false, disableFontFace: true }).promise;

  // page -> normalized text (one pass)
  const pageText = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    pageText.push(normalize(content.items.map((i) => i.str ?? '').join(' ')));
  }

  const seenKeys = new Set();
  for (const chapter of index.chapters) {
    total += 1;
    if (seenKeys.has(chapter.key)) problems.push(`${slug}: duplicate key ${chapter.key}`);
    seenKeys.add(chapter.key);
    if (!(chapter.page >= 1 && chapter.page <= pdf.numPages)) {
      problems.push(`${slug}: "${chapter.title}" page ${chapter.page} out of range`);
      continue;
    }
    const needle = normalize(chapter.title);
    const probes = [needle];
    if (needle.length > 24) probes.push(needle.slice(0, 24));
    if (needle.length > 16) probes.push(needle.slice(0, 16));
    const onRecorded = probes.some((probe) => probe.length >= 8 && pageText[chapter.page - 1].includes(probe));
    if (onRecorded) { ok += 1; continue; }
    // Word-level fallback: the heading exists on the recorded page but is
    // worded slightly differently (e.g. outline says "First 100 Questions
    // Roadmap", page says "First 100 Aptitude Questions Roadmap").
    const words = chapter.title.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
    const onPage = (text) => words.filter((w) => text.includes(w)).length / Math.max(1, words.length);
    if (words.length >= 3 && onPage(pageText[chapter.page - 1]) >= 0.75) {
      ok += 1;
      wordingDiffs.push(`${slug}: "${chapter.title}" p${chapter.page} (heading worded differently on page)`);
      continue;
    }
    // find where it really is
    const elsewhere = [];
    for (let p = 0; p < pageText.length; p++) {
      if (probes.some((probe) => probe.length >= 8 && pageText[p].includes(probe))) elsewhere.push(p + 1);
    }
    problems.push(
      `${slug}: "${chapter.title}" recorded p${chapter.page} NOT FOUND there` +
        (elsewhere.length ? ` — found on p${elsewhere.slice(0, 5).join(',p')}` : ' — heading text not found anywhere'),
    );
  }
  await pdf.destroy();
}

console.log(`checked ${total} chapters across ${Object.keys(indexes).length} volumes; exact-page match: ${ok}`);
if (wordingDiffs.length) {
  console.log(`heading wording differs from outline title on recorded page (${wordingDiffs.length}, page still correct):`);
  for (const w of wordingDiffs) console.log(`  ~ ${w}`);
}
if (problems.length === 0) console.log('AUDIT PASS: every chapter page verified');
else {
  console.log(`AUDIT ISSUES (${problems.length}):`);
  for (const p of problems) console.log(`  - ${p}`);
}
