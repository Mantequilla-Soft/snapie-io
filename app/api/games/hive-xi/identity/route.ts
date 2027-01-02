import { NextResponse } from 'next/server';
import { withChatAuth } from '@/lib/chat/auth';
import { HIVE_XI_FEATURE_FLAG, isValidHiveXiNonce } from '@/lib/games/hiveXi';
import { HIVE_XI_SECRET_ENV, hiveXiSecret, isHiveAccountName, issueHiveXiTicket } from '@/lib/games/hiveXiIdentity';
import { GAMES_FEATURE_FLAG } from '@/lib/points/config';

/**
 * Returns a 60-second signed ticket naming the logged-in user, for the Hive XI
 * iframe. The username comes only from the verified session, never the body.
 */
export const POST = withChatAuth(async (req, { username }) => {
  if (!GAMES_FEATURE_FLAG || !HIVE_XI_FEATURE_FLAG) {
    return NextResponse.json({ error: 'not_available' }, { status: 404 });
  }
  if (!isHiveAccountName(username)) {
    return NextResponse.json({ error: 'not_a_hive_account' }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) as { nonce?: unknown } | null;
  if (!isValidHiveXiNonce(body?.nonce)) {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }

  const secret = hiveXiSecret();
  if (!secret) {
    console.error(`[hive-xi] ${HIVE_XI_SECRET_ENV} is not set (or is too short)`);
    return NextResponse.json({ error: 'identity_unavailable' }, { status: 503 });
  }

  return NextResponse.json(
    { token: issueHiveXiTicket(username, body.nonce, secret) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});
