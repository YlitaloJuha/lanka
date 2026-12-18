import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { desktopBlocked, desktopOn, desktopSupported, setDesktop } from '../notifications/desktop.ts';
import { setDigest, useNotifyPrefs } from '../notifications/prefs.ts';
import { setSound, soundOn } from '../notifications/sound.ts';
import { useSidebarPrefs, type SortKey } from '../sidebar-prefs.ts';
import { setWheelMode, useWheelMode, WHEEL_MODES, type WheelMode } from '../shell/wheel.ts';

function Row({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <label className="hp-option">
      <span>{label}<small>{hint}</small></span>
      {children}
    </label>
  );
}

function Select({ children }: { children: ReactNode }) {
  return <span className="hp-select">{children}<ChevronDown size={16} aria-hidden /></span>;
}

function Toggle({ label, hint, value, disabled, change }: { label: string; hint: string; value: boolean; disabled?: boolean; change(value: boolean): void }) {
  return (
    <Row label={label} hint={hint}>
      <input className="switch" type="checkbox" role="switch" aria-label={label} checked={value} disabled={disabled} onChange={(e) => change(e.target.checked)} />
    </Row>
  );
}

export function GeneralSection() {
  const [sidebar, change] = useSidebarPrefs();
  const [sound, setLocalSound] = useState(soundOn);
  const [desktop, setLocalDesktop] = useState(desktopOn);
  const [blocked, setBlocked] = useState(desktopBlocked);
  const [error, setError] = useState<string>();
  const notify = useNotifyPrefs();
  const wheel = useWheelMode();
  const updateDesktop = async (on: boolean) => {
    setError(undefined);
    try {
      setLocalDesktop(await setDesktop(on));
      setBlocked(desktopBlocked());
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <>
      <section className="hp-section">
        <h2>Notifications</h2>
        <div className="hp-options">
          {desktopSupported() && <Toggle label="System notifications" value={desktop} disabled={blocked} change={(on) => void updateDesktop(on)}
            hint={blocked ? 'Allow notifications in your system or browser settings to turn these on.' : 'Show alerts on this computer while Lanka is in the background.'} />}
          <Toggle label="Notification sounds" hint="Play a sound when a new notification arrives." value={sound} change={(v) => { setLocalSound(v); setSound(v); }} />
          <Toggle label="Daily digest" hint="Get a daily summary of changes your teammates made in each project." value={notify?.digest ?? true} disabled={!notify}
            change={(on) => { setError(undefined); void setDigest(on).catch((e: Error) => setError(e.message)); }} />
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </section>
      <section className="hp-section">
        <h2>Sidebar</h2>
        <div className="hp-options">
          <Row label="Canvas order" hint="Choose how to sort canvases within each project.">
            <Select>
              <select aria-label="Canvas order" value={sidebar.sort} onChange={(e) => change({ sort: e.target.value as SortKey })}>
                <option value="edited">Last edited</option>
                <option value="created">Date created</option>
                <option value="name">Name</option>
              </select>
            </Select>
          </Row>
          <Toggle label="Last edited date" hint="Show when each canvas was last changed." value={sidebar.showEdited} change={(v) => change({ showEdited: v })} />
          <Toggle label="Creation date" hint="Show when each canvas was created." value={sidebar.showCreated} change={(v) => change({ showCreated: v })} />
        </div>
      </section>
      <section className="hp-section">
        <h2>Canvas</h2>
        <div className="hp-options">
          <Row label="Scroll wheel" hint="Choose whether scrolling moves the canvas or changes the zoom.">
            <Select>
              <select aria-label="Scroll wheel" value={wheel} onChange={(e) => setWheelMode(e.target.value as WheelMode)}>
                {WHEEL_MODES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </select>
            </Select>
          </Row>
        </div>
      </section>
    </>
  );
}
