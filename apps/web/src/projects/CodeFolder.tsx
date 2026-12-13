// The desktop app: where this project's code is on this computer. Claude Code works there (Implement…, answers in
// Lanka) and asks for it instead of searching the computer. Agents can save it too, from your own words (set_code_folder).

import { useEffect, useState, type FormEvent } from 'react';
import { FolderCode } from 'lucide-react';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { Field } from '../ui/Field.tsx';

export function CodeFolder({ projectId }: { projectId: string }) {
  const [saved, setSaved] = useState<string>();
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api.codeFolders().then(
      ({ folders }) => {
        if (!live) return;
        const folder = folders.find((f) => f.projectId === projectId)?.folder;
        setSaved(folder);
        setText(folder ?? '');
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [projectId]);

  const put = async (folder: string | null) => {
    setBusy(true);
    setError(undefined);
    try {
      const r = folder === null ? await api.forgetCodeFolder(projectId) : await api.setCodeFolder(projectId, folder);
      setSaved(r.folder);
      setText(r.folder ?? '');
      announce(r.folder ? 'Code folder saved' : 'Code folder forgotten');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    void put(text);
  };

  return (
    <section className="git-spec code-folder" aria-labelledby="code-folder-title">
      <h3 id="code-folder-title">
        <FolderCode size={16} aria-hidden /> Code on this computer
      </h3>
      <p className="small">Claude Code works on this project’s code in its own folder, like ~/code/my-project. Without one, it asks you where the code is instead of looking through your computer.</p>
      <form className="code-folder-form" onSubmit={save}>
        <Field label="Folder" error={error}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="~/code/my-project" maxLength={1000} autoComplete="off" spellCheck={false} />
        </Field>
        <div className="code-folder-actions">
          <button className="btn primary" type="submit" disabled={busy || !text.trim() || text === saved}>
            Save
          </button>
          {saved && (
            <button className="btn" type="button" disabled={busy} onClick={() => void put(null)}>
              Forget
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
