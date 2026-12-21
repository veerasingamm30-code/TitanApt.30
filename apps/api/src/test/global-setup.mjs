import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
dotenv.config({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)) });

// Default to the scratch Postgres test database (same as setup.ts). The old
// SQLite fallback (`file:./test.db`) can never work: the schema provider is
// postgresql, so `prisma db push` failed before any test could run.
const databaseUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://postgres:titanapt_local@127.0.0.1:55432/titanapt_test?schema=public';

export default async function setup() {
  try {
    // Use `prisma db push` for SQLite local testing (D1 migrations apply in production).
    await new Promise((resolve, reject) => {
      const { execSync } = require('node:child_process');
      try {
        execSync('npx prisma db push --accept-data-loss', {
          cwd: root,
          env: { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: 'test' },
          stdio: 'inherit',
        });
        resolve();
      } catch (error) {
        reject(error);
      }
    });
    await new Promise((resolve, reject) => {
      const { execSync } = require('node:child_process');
      try {
        execSync('npx tsx prisma/seed.ts', {
          cwd: root,
          env: { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: 'test' },
          stdio: 'inherit',
        });
        resolve();
      } catch (error) {
        reject(error);
      }
    });
  } catch (error) {
    throw error;
  }
  return async () => {
    // No database to stop for SQLite file-based testing.
  };
}
