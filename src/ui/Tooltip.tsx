import { createSignal, onCleanup, onMount, Show } from 'solid-js';

/**
 * Any element with data-tip gets one, with data-keys for its shortcut. It lives outside the toolbar, which scrolls and
 * would clip it, and appears quickly, since with no words on the buttons these are how a tool says what it is.
 */
export function Tooltip() {
  const [tip, setTip] = createSignal<{ text: string; keys?: string; x: number; y: number; above: boolean } | null>(null);
  let el: HTMLDivElement | undefined;
  /** Long tips near an edge move in until they fit. */
  const place = (x: number) => {
    const half = (el?.offsetWidth ?? 0) / 2 + 6;
    if (el) el.style.left = `${Math.max(half, Math.min(innerWidth - half, x))}px`;
  };
  let current: Element | null = null;
  let timer = 0;
  const hide = () => {
    clearTimeout(timer);
    setTip(null);
  };
  const over = (e: PointerEvent) => {
    const el = (e.target as Element | null)?.closest?.('[data-tip]') ?? null;
    if (el === current) return;
    current = el;
    hide();
    if (!el) return;
    timer = window.setTimeout(() => {
      const r = el.getBoundingClientRect();
      const data = (el as HTMLElement).dataset;
      // Empty until the pointer is on it, and still if there's nothing to say.
      if (!data.tip) return;
      // Above anything low in the window, which is where the tools are.
      const above = r.bottom > innerHeight - 90;
      const x = r.left + r.width / 2;
      setTip({ text: data.tip ?? '', keys: data.keys, x, y: above ? innerHeight - r.top + 7 : r.bottom + 7, above });
      place(x);
    }, 260);
  };
  onMount(() => {
    document.addEventListener('pointerover', over);
    document.addEventListener('pointerdown', hide);
    onCleanup(() => {
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointerdown', hide);
    });
  });
  return (
    <Show when={tip()}>
      {(t) => (
        <div ref={el} class="tooltip" classList={{ long: t().text.length > 90 || t().text.includes('\n') }} role="tooltip" style={{ left: `${t().x}px`, [t().above ? 'bottom' : 'top']: `${t().y}px` }}>
          {t().text}
          <Show when={t().keys}><kbd>{t().keys}</kbd></Show>
        </div>
      )}
    </Show>
  );
}
