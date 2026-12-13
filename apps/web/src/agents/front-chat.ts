// The Assistant's chat in front, kept per browser: the panel shows it again after a reload.

const KEY = 'lanka.frontChat';

export const frontChat = (): string | undefined => localStorage.getItem(KEY) ?? undefined;

export function setFrontChat(id: string | undefined) {
  if (id) localStorage.setItem(KEY, id);
  else localStorage.removeItem(KEY);
}
