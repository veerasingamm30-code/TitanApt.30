// PDF import stub for Cloudflare Workers.
// PDF import requires filesystem access and pdfjs-dist, both incompatible
// with Workers. This stub exports a function that throws when called,
// indicating PDF import is not available in this environment.
export type ImportOptions = {
  chapter?: number | string;
  limit?: number;
  sourcePath?: string;
  createdById?: string;
};

export type ImportResult = {
  jobId: string;
  chapter: number;
  chapterTitle: string;
  pagesProcessed: number;
  candidatesFound: number;
  // Restored from the original (pre-Workers-stub) ImportResult: routes/admin.ts
  // and the Admin UI read these to summarise an import run. The stub function
  // below always throws, so no value of this type is ever constructed here.
  importedCount: number;
  skippedCount: number;
  warnings: string[];
};

export async function runBoundedPdfImport(_options: ImportOptions): Promise<ImportResult> {
  throw new Error('PDF import is not available on Cloudflare Workers. Use the seed script for data initialization.');
}

export async function runPdfImport(_options: ImportOptions): Promise<ImportResult> {
  throw new Error('PDF import is not available on Cloudflare Workers. Use the seed script for data initialization.');
}
