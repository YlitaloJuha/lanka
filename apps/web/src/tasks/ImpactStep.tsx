import './impact-step.css';

export function ImpactStep({ depth }: { depth: number }) {
  return <span className={'impact-step' + (depth > 1 ? ' is-indirect' : '')}>{depth === 1 ? 'Direct' : depth + ' steps'}</span>;
}
