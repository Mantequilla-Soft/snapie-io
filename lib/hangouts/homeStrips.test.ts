import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadHomeFeedStrips } from './homeStrips';

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.NEXT_PUBLIC_HANGOUTS_API_URL;
});

describe('loadHomeFeedStrips', () => {
  it('returns nothing when the hangouts API is not configured', async () => {
    delete process.env.NEXT_PUBLIC_HANGOUTS_API_URL;
    await expect(loadHomeFeedStrips()).resolves.toEqual({ rooms: [], events: [] });
  });

  it('keeps rooms and events that have the fields the strips render', async () => {
    process.env.NEXT_PUBLIC_HANGOUTS_API_URL = 'https://hangouts.example';
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/rooms')) {
        return {
          ok: true,
          json: async () => [
            { name: 'pod-1', title: 'Live now', host: 'alice', numParticipants: 3 },
            { title: 'missing name' },
          ],
        };
      }
      return {
        ok: true,
        json: async () => [
          {
            id: 'evt-1',
            title: 'Tonight',
            hostUsername: 'bob',
            scheduledAt: '2026-11-28T01:00:00.000Z',
            status: 'live',
            attendees: ['cara'],
            attendeeCount: 1,
            roomName: 'pod-1',
          },
          { id: 'bad' },
        ],
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const strips = await loadHomeFeedStrips();

    expect(fetchMock).toHaveBeenCalledWith('https://hangouts.example/rooms', { next: { revalidate: 30 } });
    expect(fetchMock).toHaveBeenCalledWith('https://hangouts.example/events?limit=8', { next: { revalidate: 30 } });
    expect(strips.rooms).toEqual([
      { name: 'pod-1', title: 'Live now', host: 'alice', createdAt: '', numParticipants: 3, description: undefined },
    ]);
    expect(strips.events.map((event) => event.id)).toEqual(['evt-1']);
    expect(strips.events[0]?.status).toBe('live');
    expect(strips.events[0]?.attendees).toEqual(['cara']);
  });

  it('returns empty lists when the API fails', async () => {
    process.env.NEXT_PUBLIC_HANGOUTS_API_URL = 'https://hangouts.example';
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('down');
    }));
    await expect(loadHomeFeedStrips()).resolves.toEqual({ rooms: [], events: [] });
  });

  it('cancels a non-OK body and still returns empty lists', async () => {
    process.env.NEXT_PUBLIC_HANGOUTS_API_URL = 'https://hangouts.example';
    let cancelled = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"error":"down"}'));
        },
        cancel() {
          cancelled += 1;
        },
      });
      return new Response(stream, { status: 503 });
    }));
    await expect(loadHomeFeedStrips()).resolves.toEqual({ rooms: [], events: [] });
    await Promise.resolve();
    expect(cancelled).toBe(2);
  });
});
