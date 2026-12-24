import { getReelId, type ReelRecord } from './data';
import { createLabel } from './label';
import { resolveLocale } from './i18n';
import { SaveButton } from './save-button';
import { Placement } from './placement';
import { DEFAULT_SETTINGS, type Settings } from './settings';
import type { DiagnosticStatus } from './diagnostics';

const BADGE = '[data-fb-reel-date]';

function visible(element: HTMLElement): boolean {
  if (element.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  return (
    rect.width > 1 &&
    rect.height > 1 &&
    style.visibility !== 'hidden' &&
    style.display !== 'none'
  );
}

function visibleArea(video: HTMLVideoElement): number {
  if (!visible(video)) return 0;
  const rect = video.getBoundingClientRect();
  if (rect.width < 120 || rect.height < 120) return 0;
  return (
    Math.max(0, Math.min(rect.right, innerWidth) - Math.max(0, rect.left)) *
    Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(0, rect.top))
  );
}

export function findHeading(): {
  video: HTMLVideoElement;
  heading: HTMLElement;
  container: HTMLElement;
} | null {
  let candidates = [...document.querySelectorAll('video')]
    .slice(0, 32)
    .map((video) => ({ video, area: visibleArea(video) }))
    .filter((item) => item.area > 0);
  const modal = candidates.filter((item) => item.video.closest('[role="dialog"]'));
  if (modal.length) candidates = modal;
  candidates.sort((a, b) => b.area - a.area);
  const best = candidates[0];
  if (!best || (candidates[1] && candidates[1].area > best.area * 0.8)) return null;
  let parent = best.video.parentElement;
  for (
    let depth = 0;
    parent && parent !== document.body && depth < 16;
    depth++, parent = parent.parentElement
  ) {
    if (parent.querySelectorAll('video').length > 1) return null;
    const headings = [
      ...parent.querySelectorAll<HTMLElement>('h1, h2, h3, [role="heading"]'),
    ].filter((heading) => {
      const link = heading.querySelector<HTMLAnchorElement>('a[href]');
      return (
        visible(heading) &&
        link &&
        new URL(link.href).origin === location.origin &&
        !getReelId(link.href) &&
        heading.textContent!.trim().length > 0 &&
        heading.textContent!.length < 200
      );
    });
    if (headings.length === 1 && headings[0])
      return { video: best.video, heading: headings[0], container: parent };
    if (headings.length > 1 || parent.matches('[role="main"], [role="dialog"]'))
      return null;
  }
  return null;
}

export class DateView {
  private badge: HTMLElement | null = null;
  private identity = new WeakMap<HTMLVideoElement, { id: string; signature: string }>();
  private save: SaveButton | null = null;
  private placement = new Placement();

  constructor(private readonly getRecord: (id: string) => ReelRecord | null) {}

  clear(): void {
    this.badge?.remove();
    this.badge = null;
    this.placement.restore();
    this.save?.dispose();
    this.save = null;
  }

  render(settings: Settings = DEFAULT_SETTINGS): DiagnosticStatus {
    const routeId = getReelId(location.href);
    if (!routeId || (!settings.showDate && !settings.showSaveButton)) {
      this.clear();
      return 'inactive';
    }
    // Choose the active Reel using its original dimensions, before our own scaling.
    this.placement.restore();
    const target = findHeading();
    if (!target) {
      this.clear();
      return 'target_missing';
    }
    const { video, heading, container } = target;
    const linkedReelId = getReelId(
      video.closest<HTMLAnchorElement>('a[href]')?.href ?? '',
    );
    if (linkedReelId && linkedReelId !== routeId) {
      this.clear();
      return 'reel_mismatch';
    }
    const signature = [
      video.currentSrc,
      video.getAttribute('src'),
      video.getAttribute('poster'),
      heading.textContent,
      heading.querySelector('a')?.href,
    ].join('|');
    const previous = this.identity.get(video);
    if (previous && previous.id !== routeId && previous.signature === signature) {
      this.clear();
      return 'stale_player';
    }
    this.identity.set(video, { id: routeId, signature });
    const link = heading.querySelector<HTMLAnchorElement>('a[href]')!;
    if (
      this.save &&
      (!settings.showSaveButton ||
        this.save.id !== routeId ||
        this.save.video !== video ||
        this.save.link !== link ||
        this.save.container !== container)
    ) {
      this.save.dispose();
      this.save = null;
    }
    const record = this.getRecord(routeId);
    const elements: HTMLElement[] = [];
    if (
      settings.showDate &&
      record?.videoId === routeId &&
      (record.publishTime !== undefined || record.dateUnavailable)
    ) {
      const key = JSON.stringify([
        record.videoId,
        record.publishTime,
        record.dateUnavailable,
        record.aiGenerated,
        settings,
        resolveLocale().locale,
        settings.showRelative ? Math.floor(Date.now() / 60_000) : 0,
      ]);
      if (!this.badge || this.badge.dataset.fbReelDate !== key) {
        document.querySelectorAll(BADGE).forEach((element) => element.remove());
        this.badge = createLabel(
          record.publishTime,
          settings,
          1,
          record.aiGenerated === true,
        );
        this.badge.dataset.fbReelDate = key;
        this.badge.dataset.position = settings.position;
        this.badge.style.cssText =
          'display:block;max-width:340px;margin-top:4px;line-height:1.4;';
      }
      elements.push(this.badge);
    } else {
      this.badge?.remove();
      this.badge = null;
    }
    let anchor = heading;
    if (this.badge) {
      if (settings.position === 'author') {
        if (this.badge.previousElementSibling !== heading) heading.after(this.badge);
        anchor = this.badge;
      } else if (this.badge.parentElement !== document.body)
        document.body.append(this.badge);
    }
    if (settings.showSaveButton) {
      this.save ??= new SaveButton(routeId, video, link, container, this.getRecord);
      const { host, authorSlot } = this.save;
      host.dataset.position = settings.savePosition;
      if (host.parentElement !== document.body) document.body.append(host);
      if (settings.savePosition === 'author') {
        if (authorSlot.previousElementSibling !== anchor) anchor.after(authorSlot);
      } else {
        authorSlot.remove();
        elements.push(host);
      }
    }
    const placed = this.placement.update(elements, video, container);
    if (settings.savePosition === 'author') this.save?.placeByAuthor(heading);
    if (!placed) return 'placement_failed';
    return !settings.showDate ? 'inactive' : this.badge ? 'shown' : 'metadata_missing';
  }
}
