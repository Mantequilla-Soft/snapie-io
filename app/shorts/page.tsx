import type { CSSProperties } from 'react';
import ShortsPageClient from '@/components/shorts/ShortsPageClient';

/** Visible in the first HTML so LCP is not waiting on the shorts chunk. */
const shell: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: '#000',
  color: '#fff',
  margin: 0,
  fontSize: '1.25rem',
  fontWeight: 600,
  pointerEvents: 'none',
};

export default function ShortsPage() {
  return (
    <div style={{ position: 'relative', height: '100dvh', background: '#000' }}>
      <p style={shell}>Shorts</p>
      <div style={{ position: 'relative', height: '100%', zIndex: 1 }}>
        <ShortsPageClient />
      </div>
    </div>
  );
}
