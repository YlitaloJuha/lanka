// The rules a coding agent follows to keep this project's specs current, for the repo's CLAUDE.md or AGENTS.md
// (core `specSnippet`, the same text as the plugin's /lanka:spec). Shown folded, with a copy button.

import { specSnippet, wordsOf, type ProjectInfo } from '@lanka/core';
import { CopyButton } from '../ui/CopyButton.tsx';
import './spec-rules.css';

export function SpecRules({ project, address, open }: { project: ProjectInfo; address: string; open?: boolean }) {
  const text = specSnippet({ address, project: project.name, autoDone: !!project.autoDone, request: project.repo ? wordsOf(project.repo).request : undefined });
  return (
    <div className="spec-rules">
      <div className="spec-rules-head">
        <span>
          For the repo's <code>CLAUDE.md</code> or <code>AGENTS.md</code>, so every coding session keeps {project.name}'s specs current:
        </span>
        <CopyButton text={text} name="Copy the rules for the repo" />
      </div>
      <details className="spec-rules-text" open={open}>
        <summary>Show the rules</summary>
        <pre>{text}</pre>
      </details>
    </div>
  );
}
