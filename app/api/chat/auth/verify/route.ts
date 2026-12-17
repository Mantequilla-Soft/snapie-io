import { NextRequest, NextResponse } from 'next/server';
import { connectDB } from '@/lib/db/mongodb';
import { Challenge } from '@/lib/db/models/Challenge';
import { verifyHiveSignature, signChatJWT } from '@/lib/chat/auth';
import { isChallengeFor } from '@/lib/chat/challenge';

export async function POST(req: NextRequest) {
  try {
    const { username, challenge, signature } = await req.json();
    if (!username || !challenge || !signature) {
      return NextResponse.json({ error: 'username, challenge, and signature required' }, { status: 400 });
    }
    const normalizedUser = String(username).trim().toLowerCase();
    if (!normalizedUser) {
      return NextResponse.json({ error: 'username, challenge, and signature required' }, { status: 400 });
    }
    // `~` ids are warm-up identities, reachable only through ButrAuth sign-in.
    // No Hive account can be called that, so a signature could never verify;
    // refused by name as well so that never depends on a node's answer.
    if (normalizedUser.startsWith('~')) {
      return NextResponse.json({ error: 'Signature verification failed' }, { status: 401 });
    }

    // Only challenges bound to this account (lib/chat/challenge.ts). Refuses
    // the old bare-uuid format too, so no unbound signature can be replayed.
    if (typeof challenge !== 'string' || !isChallengeFor(challenge, normalizedUser)) {
      return NextResponse.json({ error: 'Invalid or expired challenge' }, { status: 401 });
    }

    await connectDB();

    const stored = await Challenge.findOneAndDelete({ nonce: challenge, username: normalizedUser });
    if (!stored) {
      return NextResponse.json({ error: 'Invalid or expired challenge' }, { status: 401 });
    }

    const valid = await verifyHiveSignature(normalizedUser, challenge, signature);
    if (!valid) {
      return NextResponse.json({ error: 'Signature verification failed' }, { status: 401 });
    }

    const token = signChatJWT(normalizedUser);
    return NextResponse.json({ token });
  } catch (err) {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
