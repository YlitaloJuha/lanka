// The AI provider's own logo, still and unchanged, for the CLI a chat runs on: Claude and OpenAI (Codex). From the
// bundled CC0 logos pack through Lanka's icon store; a one-colour logo is drawn in the text colour so it shows in dark mode.

import { useEffect, useState } from 'react';
import type { AiCliId } from '@lanka/core';
import { iconsFor } from '../markdown/icons.ts';

const LOGOS: Record<AiCliId, { icon: string; mono?: boolean }> = {
  claude: { icon: 'logos:claude-icon' },
  codex: { icon: 'logos:openai-icon', mono: true },
};

export function ProviderLogo({ cli, size }: { cli: AiCliId; size: number }) {
  const { icon, mono } = LOGOS[cli];
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let live = true;
    void iconsFor([icon]).then((got) => live && setSrc(got.get(icon)));
    return () => {
      live = false;
    };
  }, [icon]);
  const box = { width: size, height: size };
  if (!src) return <span className="provider-logo" style={box} aria-hidden="true" />;
  return mono ? (
    <span className="provider-logo is-mono" data-cli={cli} style={{ ...box, maskImage: `url("${src}")`, WebkitMaskImage: `url("${src}")` }} aria-hidden="true" />
  ) : (
    <img className="provider-logo" data-cli={cli} src={src} style={box} alt="" aria-hidden="true" />
  );
}
