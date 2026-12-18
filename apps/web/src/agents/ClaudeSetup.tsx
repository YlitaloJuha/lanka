// Manual setup with an API token: Lanka's MCP server and the coding rules.

import { useEffect, useMemo, useState } from 'react';
import type { ClaudeSetupInfo, ProjectInfo } from '@lanka/core';
import { useProjects } from '../data/library.ts';
import { api } from '../api.ts';
import { CopyButton } from '../ui/CopyButton.tsx';
import { SpecRules } from './SpecRules.tsx';
import './agents.css';
import { Loading } from '../ui/Throbber.tsx';

function Line({ text, name }: { text: string; name: string }) {
  return (
    <div className="token-line">
      <code className="token-value" title={text}>
        {text}
      </code>
      <CopyButton text={text} name={name} />
    </div>
  );
}

/** The coding rules for one of your projects with a linked repo (`/lanka:spec` does the same). */
function RepoRules({ projects, address }: { projects: ProjectInfo[]; address: string }) {
  const [picked, setPicked] = useState('');
  const project = projects.find((p) => p.id === picked) ?? projects[0]!;
  return (
    <>
      <span>Keep specs current while you code: add these rules to the repo, or run /lanka:spec in Claude Code.</span>
      {projects.length > 1 && (
        <label className="claude-project">
          Project
          <select value={project.id} onChange={(e) => setPicked(e.target.value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <SpecRules project={project} address={address} />
    </>
  );
}

/** A token just made by hand (shown once) and the commands that use it. */
export function ClaudeSetup({ token }: { token: string }) {
  const [info, setInfo] = useState<ClaudeSetupInfo>();
  const [error, setError] = useState<string>();
  /** Your projects with a linked repo, for the coding rules. */
  const all = useProjects();
  const repos = useMemo(() => all.filter((p) => p.repo && p.myRole), [all]);
  useEffect(() => {
    void api.claudeSetup().then(setInfo, (e: Error) => setError(e.message));
  }, []);

  if (error)
    return (
      <p className="form-error small" role="alert">
        {error}
      </p>
    );
  if (!info) return <p className="muted small"><Loading /></p>;
  const base = info.mcp.replace(/\/mcp$/, '');
  const rules = repos.length > 0 && (
    <div className="claude-repo">
      <RepoRules projects={repos} address={base} />
    </div>
  );

  return (
    <div className="claude-setup">
      <HandSteps mcp={info.mcp} token={token} />
      {rules}
    </div>
  );
}

/** The steps by hand: Lanka's MCP server in Claude Code with the token. Connect AI adds the skills and /lanka:listen. */
function HandSteps({ mcp, token }: { mcp: string; token: string }) {
  const add = `claude mcp add --transport http lanka ${mcp} --header "Authorization: Bearer ${token}"`;
  return (
    <ol className="claude-steps">
      <li>
        <span>In a terminal, add Lanka’s MCP server to Claude Code with this token:</span>
        <Line text={add} name="Copy the command" />
      </li>
      <li>
        <span>To use Lanka’s skills and answer asks, choose Connect AI in the sidebar and connect Claude Code.</span>
      </li>
    </ol>
  );
}
