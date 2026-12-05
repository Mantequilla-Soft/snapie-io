'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { afterLcpPaint } from '@/lib/perf/afterLcpPaint';

const RightSidebar = dynamic(() => import('@/components/layout/RightSideBar'), { ssr: false });

/** Right column waits until the LCP image has painted, and never mounts
 *  below the md breakpoint. Phones were downloading Swiper for a column
 *  that stays display:none.
 *
 *  The empty slot is in the server HTML. `sidebarSlot.css` gives it the
 *  column width at 48em before any effect runs, so the feed does not jump
 *  when this component learns it is on a desktop. */
export default function DeferredRightSidebar({ engagedAuthors }: { engagedAuthors: Set<string> }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 48em)');
    let cancel = false;
    const apply = () => {
      if (!mq.matches) {
        setReady(false);
        return;
      }
      afterLcpPaint().then(() => {
        if (!cancel && mq.matches) setReady(true);
      });
    };
    apply();
    mq.addEventListener('change', apply);
    return () => {
      cancel = true;
      mq.removeEventListener('change', apply);
    };
  }, []);

  return (
    <div
      className="snapie-right-sidebar-slot"
      data-testid="right-sidebar-slot"
      aria-hidden={ready ? undefined : true}
    >
      {ready ? (
        <RightSidebar engagedAuthors={engagedAuthors} />
      ) : (
        // Same 170×238 frame the witness bee uses. It is in the first HTML
        // so desktop Lighthouse does not wait for the sidebar chunk to
        // discover it. The slot stays display:none below 48em.
        // Plain img: next/image does not set fetchpriority, and this frame
        // only needs a fixed box in the first HTML.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className="snapie-right-sidebar-bee"
          data-testid="right-sidebar-bee"
          src="/snapie-bee/hammer-a.webp"
          alt=""
          width={170}
          height={238}
          decoding="async"
        />
      )}
    </div>
  );
}
