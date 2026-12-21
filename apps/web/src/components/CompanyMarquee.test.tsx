import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { CompanyMarquee } from './CompanyMarquee';
import { ApiError, apiData } from '../lib/api';

// Only the network layer is stubbed; the component's own state machine
// (loading / error / retry / empty / loaded) is what these tests exercise.
vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return { ...actual, apiData: vi.fn() };
});
const apiDataMock = vi.mocked(apiData);

const companies = [
  { slug: 'tcs', name: 'Tata Consultancy Services (TCS)', initials: 'TCS', logoUrl: '/company-logos/tcs.png' },
  { slug: 'infosys', name: 'Infosys', initials: 'INF', logoUrl: '/company-logos/infosys.png' },
  { slug: 'wipro', name: 'Wipro', initials: 'WIP', logoUrl: '/company-logos/wipro.png' },
];

function renderMarquee(children: ReactNode = <CompanyMarquee />) {
  return render(<MemoryRouter>{children}</MemoryRouter>);
}

/** jsdom has no matchMedia; default to "reduced motion" so the Anime.js
 *  entrance is skipped unless a test opts in to motion explicitly. */
function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: reduce && query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

describe('CompanyMarquee showcase states', () => {
  beforeEach(() => {
    apiDataMock.mockReset();
    stubReducedMotion(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows a loading state while the request is in flight', async () => {
    apiDataMock.mockReturnValue(new Promise(() => {}));
    renderMarquee();
    expect(screen.getByRole('status')).toHaveTextContent(/loading company showcase/i);
    expect(document.querySelector('.lq-card')).toBeNull();
  });

  it('shows an error state with a retry control when the request fails', async () => {
    apiDataMock.mockRejectedValue(new ApiError(0, null));
    renderMarquee();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/company showcase could not load/i);
    expect(alert).toHaveTextContent(/cannot reach the titanapt server/i);
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(document.querySelector('.lq-card')).toBeNull();
  });

  it('issues a fresh request on "Try again" and recovers', async () => {
    apiDataMock
      .mockRejectedValueOnce(new ApiError(0, null))
      .mockResolvedValueOnce(companies);
    renderMarquee();

    const retry = await screen.findByRole('button', { name: /try again/i });
    expect(apiDataMock).toHaveBeenCalledTimes(1);

    fireEvent.click(retry);
    expect(apiDataMock).toHaveBeenCalledTimes(2);

    await waitFor(() => {
      expect(document.querySelectorAll('.lq-card').length).toBeGreaterThan(0);
    });
    expect(screen.queryByRole('alert')).toBeNull();
    // both halves are rendered so the loop can repeat seamlessly
    expect(document.querySelectorAll('.lq-track-half')).toHaveLength(2);
  });

  it('renders the loaded companies in canonical order', async () => {
    apiDataMock.mockResolvedValue(companies);
    renderMarquee();
    await screen.findByRole('list');
    const labels = [...document.querySelectorAll('.lq-track-half:not([aria-hidden="true"]) .lq-name')].map(
      (node) => node.textContent,
    );
    expect(labels).toEqual([
      'Tata Consultancy Services (TCS)',
      'Infosys',
      'Wipro',
    ]);
    const cards = document.querySelectorAll('.lq-track-half:not([aria-hidden="true"]) .lq-card');
    expect(cards).toHaveLength(3);
    // the clone half (hidden from assistive tech) exists so the loop repeats
    const allCards = document.querySelectorAll('.lq-card');
    expect(allCards).toHaveLength(6);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(document.querySelector('.lq-track-half[aria-hidden="true"]')).not.toBeNull();
  });

  it('shows an empty state when no profiles are published', async () => {
    apiDataMock.mockResolvedValue([]);
    renderMarquee();
    expect(
      await screen.findByText(/no company profiles are published/i),
    ).toBeInTheDocument();
    expect(document.querySelector('.lq-card')).toBeNull();
  });

  it('runs the Anime.js entrance without throwing when motion is allowed', async () => {
    stubReducedMotion(false);
    apiDataMock.mockResolvedValue(companies);
    renderMarquee();
    await screen.findByRole('list');
    const card = document.querySelector(
      '.lq-track-half:not([aria-hidden="true"]) .lq-card',
    ) as HTMLElement;
    expect(card).not.toBeNull();
    // The entrance engaged: anime owns the card's inline opacity instead of
    // leaving it at the stylesheet default. jsdom never runs anime's rAF
    // engine, so the settled state is asserted in the browser run (Brave),
    // not here — this test guards the wiring and the no-throw contract.
    expect(card.style.opacity).not.toBe('');
    expect(Number(getComputedStyle(card).opacity)).toBeLessThan(1);
  });
});
