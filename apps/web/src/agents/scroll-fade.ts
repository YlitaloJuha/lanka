/** Fade only where more content lies beyond the edge. Replies, images and session groups can grow after mounting. */
export function scrollFade(el: HTMLDivElement | null) {
  if (!el) return;
  const refresh = () => {
    el.classList.toggle('has-above', el.scrollTop > 1);
    el.classList.toggle('has-below', el.scrollHeight - el.clientHeight - el.scrollTop > 1);
  };
  const size = new ResizeObserver(refresh);
  const observe = () => {
    size.disconnect();
    size.observe(el);
    for (const child of el.children) size.observe(child);
    refresh();
  };
  const children = new MutationObserver(observe);
  children.observe(el, { childList: true });
  el.addEventListener('scroll', refresh, { passive: true });
  observe();
  return () => {
    size.disconnect();
    children.disconnect();
    el.removeEventListener('scroll', refresh);
  };
}
