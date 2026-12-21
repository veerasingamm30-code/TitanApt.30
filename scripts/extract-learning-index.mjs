// Extracts the real chapter/section index for each Learning Hub volume from
// its source PDF outline (table of contents), falling back to the printed
// table-of-contents pages when a PDF has no outline. Verifies every chapter's
// page against the page text (adjusting when the heading is found nearby)
// and captures a short excerpt. Writes
// apps/api/src/data/learningVolumeIndexes.ts (static, Workers-safe).
//
// Usage: node scripts/extract-learning-index.mjs
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdfDir = path.join(root, 'apps', 'web', 'public', 'resources');

const VOLUMES = Array.from({ length: 8 }, (_, i) => ({
  slug: `volume-${i + 1}`,
  file: `volume-${i + 1}.pdf`,
}));

function slugify(text, used) {
  let base = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  if (!base) base = 'section';
  let key = base;
  let n = 2;
  while (used.has(key)) key = `${base}-${n++}`;
  used.add(key);
  return key;
}

function normalize(text) {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function resolveDestPage(pdf, dest) {
  try {
    let target = dest;
    if (typeof target === 'string') target = await pdf.getDestination(target);
    if (!Array.isArray(target) || !target[0]) return null;
    const index = await pdf.getPageIndex(target[0]);
    return index + 1; // 1-based page number
  } catch {
    return null;
  }
}

function flattenOutline(items, depth = 0, out = []) {
  for (const item of items) {
    out.push({ title: String(item.title ?? '').trim(), dest: item.dest ?? null, depth });
    if (item.items?.length) flattenOutline(item.items, depth + 1, out);
  }
  return out;
}

/** Chapter-level entries: every top-level (depth 0) item plus numbered
 *  depth-1 sections (e.g. "2.1 Ratio and Proportion", "C01. Parts of Speech").
 *  Un-numbered depth-1 items are per-chapter template sections
 *  ("A. One-line meaning" repeated in every chapter) or duplicate answer-key
 *  copies of their parent chapter — both are noise for a chapter index. */
function isChapterLevel(entry) {
  if (entry.depth === 0) return true;
  return /^(\d+(\.\d+)*\.?\s|[A-Z]{1,3}\d{1,3}\.?\s)/.test(entry.title);
}

async function pageLines(pdf, pageNumber) {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const lines = new Map();
  for (const item of content.items) {
    if (!item.str) continue;
    const y = Math.round(item.transform?.[5] ?? 0);
    if (!lines.has(y)) lines.set(y, []);
    lines.get(y).push(item.str);
  }
  return [...lines.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, parts]) => parts.join('').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** Parse the printed "Table of Contents" pages (title lines, optionally with
 *  dot leaders / page numbers). Returns [{ title }]. */
async function parsePrintedToc(pdf) {
  const entries = [];
  const startPages = Math.min(6, pdf.numPages);
  let inToc = false;
  for (let p = 1; p <= startPages; p++) {
    const lines = await pageLines(pdf, p);
    for (const line of lines) {
      if (/^table of contents$/i.test(line)) { inToc = true; continue; }
      if (!inToc) continue;
      if (/^page \d+$/i.test(line)) continue;
      // Numbered contents entry: "1. Title", "2.1. Title", "10.3 Title".
      const m = line.match(/^(\d+(?:\.\d+)*\.?)\s+(.{3,90}?)\s*(?:[.·…\s]{2,}\s*\d{1,3})?$/);
      if (m) entries.push({ title: `${m[1]} ${m[2]}`.replace(/\s+/g, ' ').trim() });
    }
    // Stop once contents pages end (a page with entries followed by prose).
    if (inToc && entries.length >= 5 && p >= 2) {
      const lines2 = await pageLines(pdf, p);
      const numbered = lines2.filter((l) => /^\d+(\.\d+)*\.?\s/.test(l)).length;
      if (numbered < 3 && entries.length > 0 && p > 2) break;
    }
  }
  return entries;
}

/** Find the page where a heading actually appears (searches page text).
 *  With `hint`, only the hint±radius window is scanned (cheap verification
 *  for outline entries); without it every page from `from` is scanned. */
async function findHeadingPage(pdf, title, { from = 1, hint = null, radius = 3 } = {}) {
  const needle = normalize(title);
  if (needle.length < 4) return null;
  const probes = [needle];
  // Also try a shorter prefix when the full heading is worded differently
  // on the page (e.g. TOC says "How to use this volume", page says
  // "How to Use This Volume" — normalization covers case, but long titles
  // may be split or reworded).
  if (needle.length > 24) probes.push(needle.slice(0, 24));
  if (needle.length > 16) probes.push(needle.slice(0, 16));
  const scan = [];
  if (hint !== null) {
    for (let delta = 0; delta <= radius; delta++) {
      if (hint - delta >= from) scan.push(hint - delta);
      if (delta > 0 && hint + delta <= pdf.numPages) scan.push(hint + delta);
    }
  } else {
    for (let p = from; p <= pdf.numPages; p++) scan.push(p);
  }
  const seen = new Set();
  for (const p of scan) {
    if (seen.has(p) || p < from || p > pdf.numPages) continue;
    seen.add(p);
    const text = normalize((await pageLines(pdf, p)).join(' '));
    if (probes.some((probe) => text.includes(probe))) return p;
  }
  return null;
}

/** Short excerpt from the chapter's page, skipping the running header. */
async function pageExcerpt(pdf, pageNumber, title) {
  try {
    const lines = await pageLines(pdf, pageNumber);
    const body = lines.filter(
      (line) => !/^(COMPLETE APTITUDE MASTERY|Page \d+)$/i.test(line) && line.length > 2,
    );
    const normTitle = normalize(title);
    let startIdx = body.findIndex((line) => {
      const n = normalize(line);
      return n.length >= 8 && (n.includes(normTitle.slice(0, 12)) || normTitle.includes(n.slice(0, 12)));
    });
    if (startIdx < 0) startIdx = 0;
    else startIdx += 1; // excerpt starts after the heading line
    const text = body.slice(startIdx).join(' ').replace(/\s+/g, ' ').trim();
    return text.slice(0, 160);
  } catch {
    return '';
  }
}

const report = [];
const generated = {};

for (const { slug, file } of VOLUMES) {
  const pdfPath = path.join(pdfDir, file);
  if (!existsSync(pdfPath)) {
    report.push({ slug, status: 'MISSING_PDF', detail: pdfPath });
    generated[slug] = null;
    continue;
  }
  const data = new Uint8Array(readFileSync(pdfPath));
  const task = getDocument({ data, isEvalSupported: false, disableFontFace: true });
  const pdf = await task.promise;

  let candidates = [];
  let source = 'outline';
  try {
    const outline = await pdf.getOutline();
    if (outline && outline.length > 0) {
      candidates = flattenOutline(outline)
        .filter((item) => item.title && isChapterLevel(item))
        .map((item) => ({ title: item.title, dest: item.dest, depth: item.depth }));
    }
  } catch (err) {
    report.push({ slug, status: 'OUTLINE_ERROR', detail: String(err?.message ?? err) });
  }

  if (candidates.length === 0) {
    source = 'printed-toc';
    const toc = await parsePrintedToc(pdf);
    // Skip front matter: contents pages themselves.
    const searchFrom = Math.min(4, pdf.numPages);
    for (const entry of toc) {
      const page = await findHeadingPage(pdf, entry.title, { from: searchFrom });
      if (page !== null) candidates.push({ title: entry.title, dest: null, depth: 0, page });
    }
  }

  const used = new Set();
  const chapters = [];
  let adjusted = 0;
  let unlocated = 0;
  for (const candidate of candidates) {
    let page = candidate.page ?? null;
    if (page === null && candidate.dest) page = await resolveDestPage(pdf, candidate.dest);
    if (page === null && candidate.dest === null && source === 'printed-toc') continue; // already located
    if (page === null) { unlocated += 1; continue; }

    // Verify the heading really appears on `page`; if not, look nearby.
    const found = await findHeadingPage(pdf, candidate.title, { from: 1, hint: page });
    if (found !== null && found !== page) {
      // Only accept a nearby correction — otherwise keep the outline's page
      // (the authoritative destination) even when text matching failed.
      if (Math.abs(found - page) <= 3) { page = found; adjusted += 1; }
    }
    const excerpt = await pageExcerpt(pdf, page, candidate.title);
    chapters.push({
      key: slugify(candidate.title, used),
      title: candidate.title,
      page,
      excerpt,
    });
  }

  generated[slug] = {
    pageCount: pdf.numPages,
    source,
    chapters,
  };
  report.push({
    slug,
    status: chapters.length > 0 ? 'OK' : 'NO_CHAPTERS',
    detail: `pages=${pdf.numPages} source=${source} chapters=${chapters.length} adjusted=${adjusted} unlocated=${unlocated}`,
  });
  await pdf.destroy();
}

for (const line of report) {
  console.log(`${line.status.padEnd(13)} ${line.slug.padEnd(9)} ${line.detail}`);
}

const outDir = path.join(root, 'apps', 'api', 'src', 'data');
mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'learningVolumeIndexes.ts');
const body = `// GENERATED by scripts/extract-learning-index.mjs — do not edit by hand.
// Real chapter indexes extracted from the source PDFs of the Learning Hub
// volumes: the PDF outline (table of contents) where one exists, otherwise
// the printed contents pages. \`page\` is the 1-based PDF page verified
// against the page text; \`excerpt\` is the opening text of that page.
// A \`null\` entry means the source PDF was missing at generation time and the
// volume must be reported as unindexed instead of showing placeholder topics.

export type VolumeIndexChapter = { key: string; title: string; page: number; excerpt: string };

export type VolumeIndex = { pageCount: number; source: string; chapters: VolumeIndexChapter[] };

export const LEARNING_VOLUME_INDEXES: Record<string, VolumeIndex | null> = ${JSON.stringify(generated, null, 2)};
`;
writeFileSync(outFile, body, 'utf8');
console.log(`\nwrote ${outFile}`);
