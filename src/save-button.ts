import { createSaveIcon } from './save-icon';
import { getReelId, type ReelRecord } from './data';
import { translations } from './i18n';
import { readSaved, savedKey, saveReel, snapshot } from './saved-reels';

export class SaveButton {
  readonly host = document.createElement('span');
  readonly authorSlot = document.createElement('span');
  private label = document.createTextNode('');
  private button = document.createElement('button');
  private text = translations();
  private busy = false;
  private saved = false;
  private disposed = false;
  private revision = 0;
  private toast?: HTMLElement;
  private timer?: number;
  private readonly key: string;

  constructor(
    readonly id: string,
    readonly video: HTMLVideoElement,
    readonly link: HTMLAnchorElement,
    readonly container: HTMLElement,
    private readonly getRecord: (id: string) => ReelRecord | null,
  ) {
    this.key = savedKey(id);
    this.host.dataset.fbReelSave = '';
    this.authorSlot.dataset.fbReelSaveSlot = '';
    this.authorSlot.setAttribute('aria-hidden', 'true');
    this.authorSlot.style.cssText =
      'display:block;height:26px;margin-top:4px;pointer-events:none';
    const root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host{display:block;width:max-content;max-width:100%;margin-top:5px}
      button{pointer-events:auto;display:flex;white-space:nowrap;align-items:center;gap:6px;cursor:pointer;background:#152039ed;color:white;
        border:1px solid #ffffff73;border-radius:20px;padding:7px 13px;font:600 13px/18px system-ui,sans-serif;box-shadow:0 2px 6px #0002}
      button:enabled:hover{background:#275bc4}
      button:focus-visible{outline:3px solid #9dbfff;outline-offset:2px}
      button:disabled{cursor:default}
      button svg{width:16px;height:16px}
      :host([data-position="author"]) button{padding:4px 10px;font-size:12px;line-height:16px}
      button.saved svg{display:none}
      button.saved{background:#135c48}
      button.saved::before{content:'';width:14px;height:14px;background:currentColor;clip-path:polygon(0 51%,14% 38%,40% 62%,87% 14%,100% 27%,40% 88%)}
    `;
    this.button.type = 'button';
    this.button.append(createSaveIcon(), this.label);
    this.button.addEventListener('click', this.click);
    root.append(style, this.button);
    this.render();
    chrome.storage.onChanged.addListener(this.onChange);
    void chrome.storage.local
      .get(this.key)
      .then((values) => {
        if (!this.revision && !this.disposed) this.sync(values[this.key]);
      })
      .catch(() => {
        /* The click handler checks storage again before saving. */
      });
  }

  // Reserve space in the author row, but paint outside Facebook's clipped footer.
  placeByAuthor(heading: HTMLElement) {
    const slot = this.authorSlot.getBoundingClientRect();
    const frame = this.video.getBoundingClientRect();
    const name = heading.getBoundingClientRect();
    this.host.style.cssText =
      'position:fixed;z-index:2147483646;margin:0;width:max-content;pointer-events:none';
    const { width, height } = this.button.getBoundingClientRect();
    const left = Math.max(
      8,
      frame.left + 4,
      Math.min(name.left, frame.right - width - 4, innerWidth - width - 8),
    );
    const below = Math.max(name.bottom + 4, slot.top);
    const fits = below + height <= Math.min(innerHeight, frame.bottom) - 12;
    this.host.style.left = `${left}px`;
    this.host.style.top = `${fits ? below : Math.max(8, name.top - height - 6)}px`;
  }

  private onChange = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ) => {
    if (area === 'local' && changes[this.key]) this.sync(changes[this.key]?.newValue);
  };

  private sync(value: unknown) {
    this.revision++;
    this.saved = !!readSaved(this.key, value);
    this.render();
  }

  private render() {
    this.button.disabled = this.busy || this.saved;
    this.button.classList.toggle('saved', this.saved);
    this.label.data = this.saved
      ? this.text.alreadySaved
      : this.busy
        ? this.text.saving
        : this.text.saveReel;
  }

  private click = async (event: MouseEvent) => {
    event.stopPropagation();
    if (
      !event.isTrusted ||
      this.busy ||
      this.saved ||
      this.disposed ||
      getReelId(location.href) !== this.id ||
      !this.video.isConnected ||
      !this.link.isConnected
    )
      return;
    this.busy = true;
    this.render();
    try {
      const item = snapshot(
        this.id,
        this.video,
        this.link,
        this.container,
        this.getRecord(this.id),
      );
      const added = await saveReel(item);
      this.saved = true;
      this.notify(added ? this.text.reelSaved : this.text.alreadySaved);
    } catch {
      this.notify(this.text.saveError);
    } finally {
      this.busy = false;
      this.render();
    }
  };

  private notify(message: string) {
    if (this.disposed || getReelId(location.href) !== this.id) return;
    this.toast?.remove();
    window.clearTimeout(this.timer);
    const toast = document.createElement('div');
    toast.dataset.fbReelToast = '';
    toast.setAttribute('role', 'status');
    toast.style.cssText =
      'position:fixed;z-index:2147483647;bottom:72px;left:50%;transform:translateX(-50%);padding:11px 18px;border-radius:12px;background:#111827;color:white;box-shadow:0 4px 20px #0004;pointer-events:none;font:600 14px/1.5 system-ui,sans-serif;';
    document.body.append(toast);
    toast.textContent = message;
    this.toast = toast;
    this.timer = window.setTimeout(() => toast.remove(), 2500);
  }

  dispose() {
    this.disposed = true;
    this.authorSlot.remove();
    this.host.remove();
    this.toast?.remove();
    window.clearTimeout(this.timer);
    this.button.removeEventListener('click', this.click);
    try {
      chrome.storage.onChanged.removeListener(this.onChange);
    } catch {
      // The old extension context may be invalid after a reload.
    }
  }
}
