import type { EventStatus, EventVisibility, HangoutsEvent, Room } from '@snapie/hangouts-core';
import { withTimeout } from '@/lib/utils/withTimeout';

const STRIP_TIMEOUT_MS = 800;

export interface HomeFeedStrips {
  rooms: Room[];
  events: HangoutsEvent[];
}

const EMPTY: HomeFeedStrips = { rooms: [], events: [] };

const EVENT_STATUS = new Set<EventStatus>(['scheduled', 'live', 'ended', 'cancelled']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

function asRooms(value: unknown): Room[] {
  if (!Array.isArray(value)) return [];
  const rooms: Room[] = [];
  for (const row of value) {
    if (!isRecord(row)) continue;
    if (typeof row.name !== 'string' || typeof row.title !== 'string' || typeof row.host !== 'string') continue;
    rooms.push({
      name: row.name,
      title: row.title,
      host: row.host,
      createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
      numParticipants: typeof row.numParticipants === 'number' ? row.numParticipants : undefined,
      description: typeof row.description === 'string' ? row.description : undefined,
    });
  }
  return rooms;
}

function asEvents(value: unknown): HangoutsEvent[] {
  if (!Array.isArray(value)) return [];
  const events: HangoutsEvent[] = [];
  for (const row of value) {
    if (!isRecord(row)) continue;
    if (
      typeof row.id !== 'string'
      || typeof row.title !== 'string'
      || typeof row.hostUsername !== 'string'
      || typeof row.scheduledAt !== 'string'
    ) continue;
    const attendees = Array.isArray(row.attendees)
      ? row.attendees.filter((name): name is string => typeof name === 'string')
      : [];
    const status: EventStatus = EVENT_STATUS.has(row.status as EventStatus)
      ? row.status as EventStatus
      : 'scheduled';
    const visibility: EventVisibility = row.visibility === 'unlisted' ? 'unlisted' : 'public';
    events.push({
      id: row.id,
      title: row.title,
      hostUsername: row.hostUsername,
      scheduledAt: row.scheduledAt,
      description: typeof row.description === 'string' ? row.description : undefined,
      coverImage: typeof row.coverImage === 'string' ? row.coverImage : undefined,
      attendees,
      attendeeCount: typeof row.attendeeCount === 'number' ? row.attendeeCount : attendees.length,
      status,
      roomName: typeof row.roomName === 'string' ? row.roomName : undefined,
      visibility,
      createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
      updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : '',
    });
  }
  return events;
}

async function loadList<T>(url: string, parse: (value: unknown) => T[]): Promise<T[]> {
  try {
    // Revalidate with the home page. no-store would make `/` dynamic and
    // the document would stream past the script-deferral budget.
    const response = await withTimeout(
      fetch(url, { next: { revalidate: 30 } }),
      STRIP_TIMEOUT_MS,
      'home strips timed out',
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return [];
    }
    return parse(await response.json());
  } catch {
    return [];
  }
}

/**
 * Live rooms and upcoming events for the home strips. The client hooks
 * start empty and insert the strips after mount, which pushes the feed
 * down. A failed or slow API leaves both lists empty and the client
 * fetch stays in place.
 */
export async function loadHomeFeedStrips(): Promise<HomeFeedStrips> {
  const base = process.env.NEXT_PUBLIC_HANGOUTS_API_URL;
  if (!base) return EMPTY;
  const root = base.replace(/\/$/, '');
  const [rooms, events] = await Promise.all([
    loadList(`${root}/rooms`, asRooms),
    loadList(`${root}/events?limit=8`, asEvents),
  ]);
  return { rooms, events };
}
