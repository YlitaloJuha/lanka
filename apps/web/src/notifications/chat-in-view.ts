// The agent chat in view: its answers need no alert.

let inView: string | undefined;

export function setChatInView(id?: string) {
  inView = id;
}

export const isChatInView = (id?: string) => !!id && inView === id && !document.hidden;
