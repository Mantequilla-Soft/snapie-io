import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/points/client', () => ({
  authenticatedFetch: vi.fn(),
  POINTS_EARNED_EVENT: 'snapie-points-earned',
}));

import { authenticatedFetch } from '@/lib/points/client';
import { requestGameTicket, saveGameScore, scoreSaveErrorMessage, scoreStatusMessage } from './scoreClient';

const fetchMock = vi.mocked(authenticatedFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  fetchMock.mockReset();
});

describe('requestGameTicket', () => {
  it('stays silent when a session token is already available', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ticket: 'signed' }));
    await expect(requestGameTicket('alice', 'snapie-rush', 'session-1')).resolves.toBe('signed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][3]).toEqual({ silent: true });
  });

  it('asks for a session when the silent request has no token, while the run is still young', async () => {
    fetchMock
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(jsonResponse({ ticket: 'signed' }));
    await expect(requestGameTicket('alice', 'snapie-rush', 'session-1')).resolves.toBe('signed');
    expect(fetchMock.mock.calls[1][3]).toEqual({ silent: false });
  });

  it('returns null when the user declines the session prompt', async () => {
    fetchMock.mockResolvedValue(null);
    await expect(requestGameTicket('alice', 'snapie-rush', 'session-1')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries a thrown request once without prompting again', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(jsonResponse({ ticket: 'signed' }));
    await expect(requestGameTicket('alice', 'snapie-rush', 'session-1')).resolves.toBe('signed');
    expect(fetchMock.mock.calls[1][3]).toEqual({ silent: true });
  });
});

describe('saveGameScore failure messages', () => {
  const run = { sessionId: 'session-1', score: 1200, stage: 1, stagesCleared: 0, won: false, durationMs: 60_000, endedAt: 1 };

  async function failWith(res: Response | null): Promise<string> {
    fetchMock.mockResolvedValue(res);
    const err = await saveGameScore('alice', 'snapie-jump', run, 'ticket').catch((e: unknown) => e);
    return scoreSaveErrorMessage(err);
  }

  it('says a run could not be verified and names the reason', async () => {
    const msg = await failWith(jsonResponse({ error: 'invalid_ticket', reason: 'score_rate' }, 403));
    expect(msg).toMatch(/could not be verified/);
    expect(msg).toContain('(score_rate)');
  });

  it('says when the account is not enrolled', async () => {
    expect(await failWith(jsonResponse({ error: 'not_enrolled' }, 403))).toMatch(/isn't earning Snapie Points/);
  });

  it('says when ticket signing is unavailable', async () => {
    expect(await failWith(jsonResponse({ error: 'tickets_unavailable' }, 503))).toMatch(/temporarily unavailable/);
  });

  it('includes the status code for other server errors', async () => {
    expect(await failWith(jsonResponse({ error: 'internal_error' }, 500))).toMatch(/error 500/);
  });

  it('explains a declined session prompt', async () => {
    expect(await failWith(null)).toMatch(/Could not start a session/);
  });

  it('falls back to the generic message for unexpected errors', () => {
    expect(scoreSaveErrorMessage(new TypeError('Failed to fetch'))).toBe('Could not save your score. Please try again.');
  });
});

describe('scoreStatusMessage', () => {
  it('names the cap when the score is over it', () => {
    expect(scoreStatusMessage('invalid_score', 'snapie-jump', 150_000)).toMatch(/above 100,000/);
  });

  it('does not blame the cap for a score under it', () => {
    expect(scoreStatusMessage('invalid_score', 'snapie-jump', 500)).not.toMatch(/above/);
  });
});
