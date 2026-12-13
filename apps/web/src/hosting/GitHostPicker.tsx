// Which Git host: one used before, or a new one by kind and address. GitHub, GitLab, Gitea and Forgejo sit side by side;
// github.com and gitlab.com are prefilled addresses, Gitea and Forgejo ask for theirs. The link dialog (a project's Git
// page) and Settings → Git's Add host share it.

import { GIT_KIND_LABELS, type GitHostChoice, type GitHostKind } from '@lanka/core';
import { Field } from '../ui/Field.tsx';
import '../projects/git.css';

export const PICK_KINDS = ['github', 'gitlab', 'gitea', 'forgejo'] as const satisfies readonly GitHostKind[];
export type PickKind = (typeof PICK_KINDS)[number];

const HOME: Record<PickKind, string> = { github: 'https://github.com', gitlab: 'https://gitlab.com', gitea: '', forgejo: '' };
const ADDRESS_HINT: Record<PickKind, string> = {
  github: 'github.com, or a GitHub Enterprise Server by its own address.',
  gitlab: 'gitlab.com, or your own GitLab by its address.',
  gitea: 'Its address, HTTPS (a host on a path works too: https://example.lan/git).',
  forgejo: 'Its address, HTTPS (a host on a path works too: https://example.lan/git).',
};

export interface HostPick {
  /** A host used before; empty: a new one by `kind` and `webBase`. */
  hostId: string;
  kind: PickKind;
  webBase: string;
}

export const newPick = (kind: PickKind = 'github'): HostPick => ({ hostId: '', kind, webBase: HOME[kind] });
export const pickOf = (h: GitHostChoice): HostPick => ({ hostId: h.id, kind: PICK_KINDS.find((k) => k === h.kind) ?? 'github', webBase: h.webBase });

const bare = (url: string) => url.replace(/^https?:\/\//, '');

interface Props {
  /** Hosts used before, offered first. Empty: only the new host's fields. */
  hosts: GitHostChoice[];
  pick: HostPick;
  onChange(pick: HostPick): void;
  /** Where the first focus goes. */
  autoFocus?: boolean;
}

export function HostPicker({ hosts, pick, onChange, autoFocus }: Props) {
  const fresh = !pick.hostId;
  const setKind = (kind: PickKind) => onChange({ ...pick, kind, webBase: !pick.webBase || Object.values(HOME).includes(pick.webBase) ? HOME[kind] : pick.webBase });
  return (
    <>
      {hosts.length > 0 && (
        <Field label="Host" hint="Hosts used before come first.">
          <select
            {...(autoFocus ? { 'data-autofocus': true } : {})}
            value={pick.hostId}
            onChange={(e) => {
              const h = hosts.find((x) => x.id === e.target.value);
              onChange(h ? pickOf(h) : newPick());
            }}
          >
            {hosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name} · {bare(h.webBase)}
                {h.readable ? '' : ' (links only)'}
              </option>
            ))}
            <option value="">Another host…</option>
          </select>
        </Field>
      )}
      {fresh && (
        <>
          <fieldset className="git-kinds">
            <legend>Kind</legend>
            {PICK_KINDS.map((k) => (
              <label key={k}>
                <input type="radio" name="git-kind" value={k} checked={pick.kind === k} onChange={() => setKind(k)} {...(autoFocus && hosts.length === 0 && pick.kind === k ? { 'data-autofocus': true } : {})} />
                {GIT_KIND_LABELS[k]}
              </label>
            ))}
          </fieldset>
          <Field label="Web address" hint={ADDRESS_HINT[pick.kind]}>
            <input
              type="url"
              value={pick.webBase}
              onChange={(e) => onChange({ ...pick, webBase: e.target.value })}
              placeholder={HOME[pick.kind] || 'https://git.example.lan'}
              maxLength={300}
              required
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        </>
      )}
    </>
  );
}
