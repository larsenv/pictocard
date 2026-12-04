interface WiiPreviewRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What /card-preview (and the preview page) send for a Wii letter. */
interface WiiPreviewData {
  image: string | null;
  text: string;
  letterhead: string | null;
  native: { pages: string[]; attachmentRect: WiiPreviewRect | null; faceUnavailable?: boolean };
}

(() => {
  const found = document.getElementById('wiiLetterPreview');
  if (!found) return;
  const root: HTMLElement = found;
  const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const letter = byId<HTMLImageElement>('liveLetterhead');
  const target = byId<HTMLButtonElement>('wiiAttachmentTarget');
  const expanded = byId<HTMLButtonElement>('wiiExpanded');
  const attachment = byId<HTMLImageElement>('wiiExpandedImage');
  const stage = root.querySelector('.wii-preview-stage') as HTMLElement;
  const controls = root.querySelector('.wii-preview-controls') as HTMLElement;
  const previous = byId<HTMLButtonElement>('wiiPrevious');
  const next = byId<HTMLButtonElement>('wiiNext');
  const label = byId<HTMLElement>('wiiPage');
  const message = byId<HTMLElement>('liveLetterText');
  let data: WiiPreviewData | undefined;
  let page = 0;
  let viewingAttachment = false;
  let animation: Animation | null = null;
  let transitioning = false;
  let attachmentRect: WiiPreviewRect | undefined;

  function fitAttachment(): void {
    if (!attachment.naturalWidth || !attachment.naturalHeight) return;
    const scale = Math.min(448 / attachment.naturalWidth, 300 / attachment.naturalHeight);
    const width = attachment.naturalWidth * scale + 16;
    const height = attachment.naturalHeight * scale + 28;
    attachmentRect = { x: (512 - width) / 2, y: (376 - height) / 2, width, height };
    Object.assign(expanded.style, frameStyle(attachmentRect));
  }

  function frameStyle(rect: WiiPreviewRect, thumbnail = false): Record<string, string> {
    const scale = stage.getBoundingClientRect().width / 512;
    const edge = (thumbnail ? 4 : 8) * scale;
    const bottom = (thumbnail ? 14 : 20) * scale;
    return {
      left: `${rect.x / 512 * 100}%`, top: `${rect.y / 376 * 100}%`,
      width: `${rect.width / 512 * 100}%`, height: `${rect.height / 376 * 100}%`,
      padding: `${edge}px ${edge}px ${bottom}px`
    };
  }

  function display(): void {
    if (!data) return;
    letter.src = data.native.pages[page];
    letter.dataset.letterhead = data.letterhead ?? '';
    expanded.hidden = !viewingAttachment && !transitioning;
    target.hidden = !data.image || viewingAttachment || transitioning;
    controls.hidden = data.native.pages.length <= 1;
    controls.inert = viewingAttachment || transitioning;
    controls.style.visibility = controls.inert ? 'hidden' : '';
    previous.hidden = next.hidden = label.hidden = data.native.pages.length <= 1;
    previous.disabled = page === 0;
    next.disabled = page === data.native.pages.length - 1;
    label.textContent = `${page + 1} / ${data.native.pages.length}`;
    if (data.native.attachmentRect) {
      const rect = data.native.attachmentRect;
      Object.assign(target.style, {
        left: `${rect.x / 512 * 100}%`, top: `${rect.y / 376 * 100}%`,
        width: `${rect.width / 512 * 100}%`, height: `${rect.height / 376 * 100}%`
      });
    }
  }

  function update(value: WiiPreviewData): void {
    animation?.cancel();
    animation = null;
    transitioning = false;
    data = value;
    page = Math.max(0, Math.min(page, data.native.pages.length - 1));
    if (!data.image) viewingAttachment = false;
    if (data.image && attachment.src !== data.image) attachment.src = data.image;
    fitAttachment();
    message.textContent = data.text;
    root.hidden = false;
    display();
  }
  async function toggleAttachment(): Promise<void> {
    if (!data?.image || !attachmentRect || !data.native.attachmentRect) return;
    const thumbnailRect = data.native.attachmentRect;
    const style = getComputedStyle(expanded);
    const from = animation
      ? Object.fromEntries(Object.keys(frameStyle(attachmentRect)).map((key) => [key, style.getPropertyValue(key)]))
      : viewingAttachment ? frameStyle(attachmentRect) : frameStyle(thumbnailRect, true);
    animation?.cancel();
    viewingAttachment = !viewingAttachment;
    transitioning = true;
    display();
    const to = viewingAttachment ? frameStyle(attachmentRect) : frameStyle(thumbnailRect, true);
    const current = expanded.animate([from, to], {
      duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 240,
      easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'both'
    });
    animation = current;
    try { await current.finished; } catch { return; }
    animation = null;
    transitioning = false;
    Object.assign(expanded.style, frameStyle(attachmentRect));
    display();
    current.cancel();
    (viewingAttachment ? expanded : target).focus({ preventScroll: true });
  }
  target.addEventListener('click', toggleAttachment);
  expanded.addEventListener('click', toggleAttachment);
  attachment.addEventListener('load', fitAttachment);
  new ResizeObserver(fitAttachment).observe(stage);
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && viewingAttachment) {
      event.preventDefault();
      event.stopPropagation();
      toggleAttachment();
    }
  });
  previous.addEventListener('click', () => { if (page > 0) { page--; display(); } });
  next.addEventListener('click', () => { if (data && page < data.native.pages.length - 1) { page++; display(); } });
  document.addEventListener('wii-preview-update', (event) => update((event as CustomEvent<WiiPreviewData>).detail));
  const initial = document.getElementById('wiiPreviewData');
  if (initial) {
    const parsed = JSON.parse(initial.textContent || 'null') as WiiPreviewData | null;
    if (parsed) update(parsed);
  }
})();
