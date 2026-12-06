/** Keep the LCP heading in the first HTML while the board fetch runs. */
export default function LeaderboardLoading() {
  return (
    <div style={{ maxWidth: 640, margin: '0 auto', padding: '2.5rem 1rem' }}>
      <h2 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0 }}>Leaderboard</h2>
      <p style={{ margin: '0.5rem 0 1.5rem', opacity: 0.65, fontSize: '0.875rem' }}>
        Top Snapie Points earners of all time.
      </p>
    </div>
  );
}
