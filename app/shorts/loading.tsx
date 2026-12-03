/** Same LCP text as the page shell while the route suspends. */
export default function ShortsLoading() {
  return (
    <div
      style={{
        height: '100dvh',
        background: '#000',
        color: '#fff',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: '1.25rem',
        fontWeight: 600,
      }}
    >
      Shorts
    </div>
  );
}
