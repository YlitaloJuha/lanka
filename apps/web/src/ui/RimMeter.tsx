// How much is done, as the rim of a small circle.

export function RimMeter({ done, total, size = 16 }: { done: number; total: number; size?: number }) {
  if (!total) return null;
  const r = size / 2 - 1.75;
  const length = 2 * Math.PI * r;
  const words = `${done} of ${total} done`;
  return (
    <svg className={`rim-meter ${done >= total ? 'is-full' : ''}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={words}>
      <title>{words}</title>
      <circle className="rim-meter-track" cx={size / 2} cy={size / 2} r={r} />
      {done > 0 && <circle className="rim-meter-value" cx={size / 2} cy={size / 2} r={r} strokeDasharray={`${(length * Math.min(done, total)) / total} ${length}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
    </svg>
  );
}
