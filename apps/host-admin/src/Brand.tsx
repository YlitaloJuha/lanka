// The public site and per-team icons used in the desktop workspace rail.
import { useRef, useState, type FormEvent } from 'react';
import { Upload } from 'lucide-react';
import { Field } from '../../web/src/ui/Field.tsx';
import { intent } from '../../web/src/motion.ts';
import { call, type Team } from './api.ts';
import { Block, FormDialog, Loading, PageHead, href, useAdmin, useLoad } from './ui.tsx';

interface Profile {
  title: string;
  logo: string;
  requests: boolean;
}

async function makeLogo(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5_000_000) {
    throw new Error('Choose a PNG, JPEG or WebP up to 5 MB.');
  }
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const scale = 128 / Math.max(image.width, image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, (128 - w) / 2, (128 - h) / 2, w, h);
    return canvas.toDataURL('image/png');
  } finally {
    image.close();
  }
}

function LogoField({ logo, fallback, title, change, busy, loading }: {
  logo: string;
  fallback?: string;
  title: string;
  change(value: string): void;
  busy: boolean;
  loading(value: boolean): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  async function pick(file: File) {
    setError('');
    loading(true);
    try {
      change(await makeLogo(file));
    } catch (e) {
      setError(e instanceof Error && !(e instanceof DOMException) ? e.message : 'Couldn’t open that image. Choose a different file.');
    } finally {
      loading(false);
    }
  }
  return (
    <div>
      <div className="brand-picker">
        <div className="brand-preview" aria-hidden>
          {logo || fallback ? <img src={logo || fallback} alt="" /> : title.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase()}
        </div>
        <input ref={input} hidden type="file" aria-label="Upload logo" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void pick(file);
          e.target.value = '';
        }} />
        <button type="button" className="btn" disabled={busy} onClick={() => input.current?.click()}><Upload size={14} /> Upload logo</button>
        {logo && <button type="button" className="btn" disabled={busy} onClick={() => { setError(''); change(''); }}>Remove logo</button>}
      </div>
      <p className="field-hint">PNG, JPEG or WebP up to 5 MB. A square image works best.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );
}

export function SettingsPage() {
  const { data, error } = useLoad(() => call<Profile>('host.profile'));
  return (
    <>
      <PageHead title="Settings" />
      <div className="page-body">
        {data ? <ProfileForm initial={data} /> : <Loading error={error} />}
      </div>
    </>
  );
}

function ProfileForm({ initial }: { initial: Profile }) {
  const { act, say } = useAdmin();
  const [title, setTitle] = useState(initial.title);
  const [logo, setLogo] = useState(initial.logo);
  const [requests, setRequests] = useState(initial.requests);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || loading || !title.trim()) return;
    setBusy(true);
    await act(async () => {
      const updated = await call<Profile>('host.setProfile', { title: title.trim(), logo, requests });
      setTitle(updated.title);
      setLogo(updated.logo);
      setRequests(updated.requests);
      say('Server settings saved.');
    });
    setBusy(false);
  };
  return (
    <form className="form host-profile" onSubmit={submit}>
      <fieldset disabled={busy}>
        <Block title="Welcome page">
          <p className="muted lead">Anyone who visits the server can see this name and logo.</p>
          <Field label="Server name">
            <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={80} />
          </Field>
          <LogoField title={title} logo={logo} change={setLogo} busy={loading} loading={setLoading} />
          <p className="muted lead">Each workspace can have its own logo under <a href={href('teams')}>Teams</a>.</p>
        </Block>
        <Block title="Access">
          <Field label="Who can join" hint={requests ? 'Visitors can request access. An operator must approve each request.' : 'Hides the request form. You can still review existing requests.'}>
            <select value={requests ? 'request' : 'invite'} onChange={(e) => setRequests(e.target.value === 'request')}>
              <option value="request">Request access with approval</option>
              <option value="invite">Invite only</option>
            </select>
          </Field>
        </Block>
        <button type="submit" className="btn primary large" disabled={!title.trim() || loading} {...intent('complete')}>Save changes</button>
      </fieldset>
    </form>
  );
}

export function TeamLogo({ team, onClose }: { team: Team; onClose(): void }) {
  const { say } = useAdmin();
  const [loading, setLoading] = useState(false);
  const [logo, setLogo] = useState<string>();
  const { data, error } = useLoad(async () => {
    const [brand, profile] = await Promise.all([call<{ logo: string }>('teams.brand', { team: team.id }), call<Profile>('host.profile')]);
    return { logo: brand.logo, fallback: profile.logo };
  }, team.id);
  return (
    <FormDialog title="Workspace logo" ok="Save changes" kind="complete" disabled={loading || logo === undefined}
      submit={async () => {
        await call('teams.setBrand', { team: team.id, logo });
        say('Workspace logo saved.');
      }}
      onClose={onClose}>
      <p className="lead">Members see this icon for {team.name} in Lanka. Leave it empty to use the server logo or the team initials.</p>
      {data ? <LogoField title={team.name} logo={logo ?? data.logo} fallback={data.fallback} change={setLogo} busy={loading} loading={setLoading} /> : <Loading error={error} />}
    </FormDialog>
  );
}
