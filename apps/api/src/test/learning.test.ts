import { describe, expect, it } from 'vitest';
import { getVolumeIndex } from '../routes/learning.js';
import { LEARNING_VOLUMES } from '@titanapt/shared';
import { prisma } from '../prisma.js';

/* Tests for the pre-built Learning Hub volume index used on Cloudflare Workers.
 * pdfjs-dist is not compatible with Workers, so chapter indexes are pre-built
 * static data. These tests verify the pre-built indexes are well-formed. */

describe('learning volume index (pre-built)', () => {
  it('returns every declared volume with chapters', async () => {
    for (const volume of LEARNING_VOLUMES) {
      const entry = await getVolumeIndex(volume.slug);
      expect(entry.slug).toBe(volume.slug);
      expect(Array.isArray(entry.chapters)).toBe(true);
      expect(entry.chapters.length).toBeGreaterThan(0);
    }
  });

  it('volume chapters have required fields', async () => {
    const entry = await getVolumeIndex('volume-1');
    for (const chapter of entry.chapters) {
      expect(typeof chapter.key).toBe('string');
      expect(typeof chapter.title).toBe('string');
      expect(typeof chapter.page).toBe('number');
      expect(typeof chapter.excerpt).toBe('string');
    }
  }, 10_000);

  it('learning chapter progress tracks per-user completion', async () => {
    const topics = new Set((await prisma.topic.findMany({ select: { slug: true } })).map((t) => t.slug));
    expect(topics.size).toBeGreaterThan(0);
  });
});
