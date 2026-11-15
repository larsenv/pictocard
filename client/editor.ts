/** A form control the preview watches. */
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** What POST /card-preview answers. */
interface PreviewResult {
  image?: string | null;
  wii?: boolean;
  native?: { faceUnavailable?: boolean } | null;
  needsImage?: boolean;
  error?: string;
  textOverflow?: boolean;
  textField?: string;
}

(() => {
  const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const form = byId<HTMLFormElement>('cardForm');
  const preview = byId<HTMLElement>('livePreview');
  const image = byId<HTMLImageElement>('liveCardImage');
  const letter = byId<HTMLElement>('wiiLetterPreview');
  const status = byId<HTMLElement>('previewStatus');
  const heading = byId<HTMLElement>('previewHeading');
  const description = byId<HTMLElement>('previewDescription');
  const message = byId<HTMLTextAreaElement>('cardText');
  const cardMessage = byId<HTMLTextAreaElement>('wiiCardText');
  const counter = byId<HTMLElement>('charCounter');
  const toggle = byId<HTMLButtonElement>('openPreview');
  const close = byId<HTMLButtonElement>('closePreview');
  const csrf = () => form.elements.namedItem('_csrf') as HTMLInputElement;
  const fields = new Set(['cardImage', 'presetImage', 'cardText', 'fontFamily', 'textColor',
    'cardMiiData', 'wiiMii', 'senderName', 'wiiImage', 'wiiCardText', 'letterhead', 'wiiAttach', 'cardType', 'cardBackground', 'miiExpression']);
  let timer: ReturnType<typeof setTimeout> | null | undefined;
  let revision = 0;
  let running = false;
  let busyRetries = 0;
  let controller: AbortController | null | undefined;
  const previews = new Map<string, PreviewResult>();
  const previewMode = () => byId<HTMLInputElement>('deliveryMethod').value === 'wii' ? 'wii' : 'card';
  let selectedMode = previewMode();
  const fieldValues = new WeakMap<Field, unknown>();
  const valueOf = (field: Field): unknown => field instanceof HTMLInputElement && field.type === 'file'
    ? field.files?.[0] : `${field.value}:${(field as HTMLInputElement).checked || false}`;
  for (const field of form.elements as unknown as Iterable<Field>) {
    if (fields.has(field.name)) fieldValues.set(field, valueOf(field));
  }

  const pictureInput = byId<HTMLInputElement>('cardImage');
  const pictureThumbnail = byId<HTMLImageElement>('pictureThumbnail');
  const pictureName = byId<HTMLElement>('pictureFileName');
  const choosePicture = byId<HTMLButtonElement>('choosePicture');
  choosePicture.addEventListener('click', () => pictureInput.click());

  function showPicture(source: string, name: string): void {
    pictureThumbnail.src = source;
    pictureThumbnail.hidden = false;
    pictureName.textContent = name;
    choosePicture.textContent = 'Change picture';
  }
  pictureThumbnail.addEventListener('error', () => { pictureThumbnail.hidden = true; });
  pictureInput.addEventListener('change', () => {
    const file = pictureInput.files?.[0];
    if (!file) return;
    for (const preset of form.querySelectorAll<HTMLInputElement>('[name="presetImage"]')) {
      preset.checked = false;
      fieldValues.set(preset, valueOf(preset));
    }
    const url = URL.createObjectURL(file);
    pictureThumbnail.addEventListener('load', () => URL.revokeObjectURL(url), { once: true });
    pictureThumbnail.addEventListener('error', () => URL.revokeObjectURL(url), { once: true });
    showPicture(url, file.name);
  });

  // Import the picture from a URL: the server downloads it, then it is put in
  // the picture field exactly like a file the user chose.
  function setupImport(urlId: string, buttonId: string, statusId: string, target: HTMLInputElement | null): void {
    const importUrl = document.getElementById(urlId) as HTMLInputElement | null;
    const importButton = document.getElementById(buttonId) as HTMLButtonElement | null;
    const importStatus = document.getElementById(statusId);
    if (!importUrl || !importButton || !importStatus || !target) return;
    const field = target;
    const urlInput = importUrl;
    const button = importButton;
    const statusLine = importStatus;
    const importHint = importStatus.textContent ?? '';
    function importMessage(text: string, isError?: boolean): void {
      statusLine.textContent = text;
      statusLine.classList.toggle('field-error', !!isError);
    }
    async function importImage(): Promise<void> {
      const url = urlInput.value.trim();
      if (!url) return importMessage('Paste an image link first.', true);
      button.disabled = true;
      importMessage('Importing…');
      try {
        const send = () => fetch('/image-import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf().value },
          body: JSON.stringify({ url })
        });
        let response = await send();
        if (response.status === 403) {
          const fresh = await fetch('/form-token');
          if (fresh.ok) {
            csrf().value = ((await fresh.json()) as { csrfToken: string }).csrfToken;
            response = await send();
          }
        }
        if (!response.ok) {
          const type = response.headers.get('content-type') || '';
          const body: { error?: string } = type.includes('application/json') ? await response.json() : {};
          return importMessage(body.error || 'Could not import that image. Please try again.', true);
        }
        const blob = await response.blob();
        const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' } as Record<string, string>)[blob.type] || 'img';
        let name = 'imported-image';
        try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '') || name; } catch { /* keep default */ }
        if (!/\.(jpe?g|png|gif|webp)$/i.test(name)) name = `${name.replace(/\.[^.]*$/, '')}.${extension}`;
        const transfer = new DataTransfer();
        transfer.items.add(new File([blob], name, { type: blob.type }));
        field.files = transfer.files;
        field.dispatchEvent(new Event('change', { bubbles: true }));
        importMessage(importHint);
        urlInput.value = '';
      } catch {
        importMessage('Could not import that image. Check your connection and try again.', true);
      } finally {
        button.disabled = false;
      }
    }
    button.addEventListener('click', importImage);
    urlInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        importImage();
      }
    });
  }
  setupImport('imageUrl', 'importImage', 'imageUrlStatus', pictureInput);
  setupImport('wiiImageUrl', 'importWiiImage', 'wiiImageUrlStatus', document.getElementById('wiiImage') as HTMLInputElement | null);

  function showPreview(open: boolean): void {
    preview.classList.toggle('preview-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Close' : 'Open';
  }
  toggle.addEventListener('click', () => showPreview(!preview.classList.contains('preview-open')));
  close.addEventListener('click', () => { showPreview(false); toggle.focus(); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && preview.classList.contains('preview-open')) {
      showPreview(false);
      toggle.focus();
    }
  });

  const content = document.querySelector('.live-preview-content') as HTMLElement;
  function alignPreviewGrid(): void {
    const active = letter.hidden ? image : letter;
    const height = active.hidden ? 0 : active.getBoundingClientRect().height;
    if (!height) return;
    const rows = Math.floor((height + 38) / 14);
    content.style.setProperty('--preview-gap', `${(rows * 14 - height) / 2}px`);
  }
  const previewSize = new ResizeObserver(alignPreviewGrid);
  previewSize.observe(image);
  previewSize.observe(letter);
  image.addEventListener('load', alignPreviewGrid);

  function showRenderedPreview(result: PreviewResult): void {
    image.hidden = !!result.wii || !result.image;
    if (result.image && !result.wii) image.src = result.image;
    letter.hidden = !result.wii;
    if (result.wii) document.dispatchEvent(new CustomEvent('wii-preview-update', { detail: result }));
  }

  function syncPreviewMode(): void {
    const method = byId<HTMLInputElement>('deliveryMethod').value;
    const mode = previewMode();
    heading.textContent = mode === 'wii' ? 'Wii letter preview' : 'Live preview';
    description.textContent = mode === 'wii'
      ? (form.elements.namedItem('wiiAttach') as RadioNodeList).value === 'none'
        ? "This is the letter they'll receive. Nothing is sent until you confirm."
        : 'Select the attachment to enlarge it. Select it again to return to the letter.'
      : method === 'discord'
        ? 'This is the image sent in the Discord message. Nothing is sent until you confirm.'
        : "This is the card image they'll receive. You'll review everything before sending.";
    if (mode !== selectedMode) {
      selectedMode = mode;
      controller?.abort();
      const kept = previews.get(mode);
      if (kept) showRenderedPreview(kept);
      else image.hidden = letter.hidden = true;
    }
  }

  function queuePreview(delay: number): void {
    clearTimeout(timer ?? undefined);
    timer = setTimeout(() => { timer = null; updatePreview(); }, delay);
  }

  async function updatePreview(): Promise<void> {
    if (running) return;
    running = true;
    const current = revision;
    controller = new AbortController();
    const signal = controller.signal;
    preview.setAttribute('aria-busy', 'true');
    status.textContent = 'Updating preview…';
    status.classList.remove('preview-error');
    try {
      let response = await fetch('/card-preview', { method: 'POST', body: new FormData(form), signal });
      if (response.status === 403) {
        const fresh = await fetch('/form-token', { signal });
        if (fresh.ok) {
          const token = (await fresh.json()) as { csrfToken: string };
          if (current !== revision) return;
          csrf().value = token.csrfToken;
          response = await fetch('/card-preview', { method: 'POST', body: new FormData(form), signal });
        }
      }
      const result: PreviewResult = response.headers.get('content-type')?.includes('application/json')
        ? await response.json() : { error: 'Could not refresh the preview. Reload this page and try again.' };
      if (current !== revision) return;
      if (!response.ok) {
        if (response.status === 429) {
          status.textContent = result.error || 'Preview is busy. Please try again shortly.';
          status.classList.add('preview-error');
          if (busyRetries++ < 4) {
            const delay = Number(response.headers.get('Retry-After')) || 2;
            queuePreview(Math.min(60_000, Math.max(500, delay * 1000)));
          }
          return;
        }
        image.hidden = true;
        letter.hidden = true;
        status.textContent = result.error || 'Could not update the preview. Please try again.';
        status.classList.add('preview-error');
        if (result.textOverflow) {
          const field = result.textField === 'wiiCardText' ? cardMessage : message;
          field.setCustomValidity(result.error ?? '');
          counter.textContent = `${message.value.length} / 500 · check message length`;
        }
        return;
      }
      busyRetries = 0;
      message.setCustomValidity('');
      cardMessage.setCustomValidity('');
      previews.set(result.wii ? 'wii' : 'card', result);
      showRenderedPreview(result);
      status.textContent = result.needsImage ? 'Choose a picture to see your attachment.' : 'Preview is up to date.';
      if (result.native?.faceUnavailable) status.textContent += ' Face preview unavailable.';
      counter.textContent = `${message.value.length} / 500`;
    } catch {
      if (current === revision) {
        image.hidden = true;
        letter.hidden = true;
        status.textContent = 'Preview unavailable. Check your connection and try editing again.';
        status.classList.add('preview-error');
      }
    } finally {
      running = false;
      controller = null;
      if (current === revision) {
        preview.setAttribute('aria-busy', 'false');
        status.classList.remove('preview-pending');
      }
      if (current !== revision && !timer) queuePreview(0);
    }
  }

  function schedulePreview(delay = 0) {
    busyRetries = 0;
    revision++;
    syncPreviewMode();
    status.textContent = 'Updating preview…';
    status.classList.remove('preview-error');
    status.classList.toggle('preview-pending', !!(image.hidden && letter.hidden));
    preview.setAttribute('aria-busy', 'true');
    message.setCustomValidity('');
    cardMessage.setCustomValidity('');
    counter.textContent = `${message.value.length} / 500`;
    queuePreview(delay);
  }
  function fieldChanged(event: Event): void {
    const field = event.target as Field;
    if (!fields.has(field.name)) return;
    const value = valueOf(field);
    if (fieldValues.get(field) === value) return;
    fieldValues.set(field, value);
    if (field.type === 'radio') {
      for (const radio of form.elements as unknown as Iterable<Field>) {
        if (radio.type === 'radio' && radio.name === field.name) fieldValues.set(radio, valueOf(radio));
      }
    }
    if (field.name === 'presetImage' && (field as HTMLInputElement).checked) {
      pictureInput.value = '';
      fieldValues.set(pictureInput, valueOf(pictureInput));
      showPicture(field.value, 'Preset picture');
    }
    if (field.name === 'cardBackground') {
      const color = byId<HTMLInputElement>('textColor');
      if (['#111111', '#f5f5f7'].includes(color.value)) {
        color.value = field.value === 'dark' ? '#f5f5f7' : '#111111';
        byId('colorLabel').textContent = color.value;
        fieldValues.set(color, valueOf(color));
      }
    }
    const typing = event.type === 'input' && ['text', 'textarea', 'color'].includes(field.type);
    schedulePreview(typing ? 400 : 0);
  }
  form.addEventListener('input', fieldChanged);
  form.addEventListener('change', fieldChanged);
  form.addEventListener('click', (event) => {
    if ((event.target as Element).closest('#tabEmail, #tabDiscord, #tabWii')) schedulePreview();
  });
  syncPreviewMode();
  updatePreview();
})();
