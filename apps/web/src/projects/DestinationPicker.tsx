// Copies and imports can cross workspace boundaries. Keep the workspace visible even with a single writable project.
import type { ProjectInfo } from '@lanka/core';
import { Field } from '../ui/Field.tsx';

export interface Destination {
  key: string;
  label: string;
  projects: ProjectInfo[];
}

export function DestinationPicker({ spaces, choices, source, value, onChange, disabled }: {
  spaces: Destination[];
  choices: ProjectInfo[];
  source?: string;
  value?: string;
  onChange(id: string): void;
  disabled: boolean;
}) {
  const available = new Set(choices.map((p) => p.id));
  const options = spaces.map((s) => ({ ...s, projects: s.projects.filter((p) => available.has(p.id)) })).filter((s) => s.projects.length);
  const selected = options.find((s) => s.projects.some((p) => p.id === value));
  const original = spaces.find((s) => s.projects.some((p) => p.id === source));
  if (!options.length) return null;
  return (
    <>
      <Field label="Workspace">
        <select value={selected?.key ?? ''} disabled={disabled} onChange={(e) => {
          const first = options.find((s) => s.key === e.target.value)?.projects[0];
          if (first) onChange(first.id);
        }}>
          {!selected && <option value="" disabled>Choose a workspace</option>}
          {options.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
      </Field>
      {selected && (
        <Field label="Project">
          <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
            {selected.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      )}
      {original && selected && original.key !== selected.key && (
        <p className="field-hint" role="status">The destination is in {selected.label}. You opened this dialog in {original.label}.</p>
      )}
    </>
  );
}
