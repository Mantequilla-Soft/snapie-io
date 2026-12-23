import { NextResponse } from 'next/server';

// limit=100 pulls HivePredict's whole active pool (~20-30 markets today) so
// the widget can pick a random subset instead of always showing the same
// fixed-order top 5 — their endpoint returns markets in a stable order, so a
// small limit here was silently freezing the widget on the same markets.
const HIVEPREDICT_URL = 'https://hivepredict.app/api/markets/trending?limit=100';

export interface TrendingMarket {
  id: string;
  title: string;
  category: string;
  token: string;
  totalPool: string;
  outcomeLabels: Record<string, string>;
  outcomePools: Record<string, string>;
}

// Thin cached proxy for HivePredict's public trending endpoint — same data,
// same shape, just fronted so every Snapie visitor doesn't hit their API
// directly and so a HivePredict outage/CORS change can't break our sidebar.
// GET route handlers are uncached unless the segment opts in.
export const revalidate = 300;

export async function GET() {
  try {
    const res = await fetch(HIVEPREDICT_URL, { next: { revalidate: 300 } });
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return NextResponse.json({ markets: [] }, { status: 200 });
    }
    const data = (await res.json()) as { markets?: TrendingMarket[] };
    return NextResponse.json({ markets: data.markets ?? [] }, { status: 200 });
  } catch {
    return NextResponse.json({ markets: [] }, { status: 200 });
  }
}
