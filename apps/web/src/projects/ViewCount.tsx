// A count on a project tab or a Projects row (Tasks, a canvas), with a red dot while it grew since you last opened
// that page.

import { useBadgeMotion } from '../motion.ts';
import { useUnseen } from '../notifications/badges.ts';
import { Detail, DetailCard } from '../ui/Detail.tsx';

export function ViewCount({ projectId, view, count, className, title, label }: { projectId: string; view: string; count: number; className: string; title: string; label: string }) {
  const unseen = useUnseen(projectId, view, count);
  const ref = useBadgeMotion<HTMLSpanElement>(count);
  return (
    <Detail tip={<DetailCard title={label} aside={count} sub={title}>{unseen ? 'New since you last opened it' : undefined}</DetailCard>}>
      <span ref={ref} className={`${className} ${unseen ? 'is-unseen' : ''}`} aria-label={unseen ? `${label}, new since you last opened it` : label}>
        {count}
      </span>
    </Detail>
  );
}
