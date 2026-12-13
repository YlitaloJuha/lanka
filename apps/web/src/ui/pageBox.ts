// Keep floating cards inside the page island.

import { useEffect, useState } from 'react';

export interface PageBox {
  top: number;
  right: number;
  bottom: number;
  width: number;
}

export function usePageBox(on: boolean): PageBox | undefined {
  const [box, setBox] = useState<PageBox>();
  useEffect(() => {
    const page = on ? document.querySelector<HTMLElement>('.shell-page') : null;
    if (!page) return;
    const place = () => {
      const r = page.getBoundingClientRect();
      setBox({ top: r.top, right: window.innerWidth - r.right, bottom: window.innerHeight - r.bottom, width: r.width });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(page);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [on]);
  return box;
}
