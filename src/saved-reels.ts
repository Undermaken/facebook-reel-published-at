import { FACEBOOK_ORIGIN } from './data';
import { metricsSchema, videoIdSchema, type Metrics, type ReelRecord } from './schemas';
import * as z from 'zod';

export const savedPrefix = 'savedReel:';
export const savedKey = (id: string) => savedPrefix + id;
const reelUrl = (id: string) => FACEBOOK_ORIGIN + '/reel/' + id + '/';

export function authorUrl(value: string): string | undefined {
  try {
    const url = new URL(value, FACEBOOK_ORIGIN);
    if (url.origin !== FACEBOOK_ORIGIN || url.username || url.password) return;
    if (url.pathname === '/profile.php') {
      const id = videoIdSchema.safeParse(url.searchParams.get('id')).data;
      if (id) return FACEBOOK_ORIGIN + '/profile.php?id=' + id;
    } else if (
      !url.pathname.endsWith('.php') &&
      /^\/(?:[\w.-]+|people\/[^/]+\/\d+)\/?$/.test(url.pathname)
    )
      return FACEBOOK_ORIGIN + url.pathname;
  } catch {
    // A malformed author link should not prevent saving the Reel.
  }
}

const savedSchema = metricsSchema
  .extend({
    videoId: videoIdSchema,
    url: z.string(),
    savedAt: z.int().positive().max(8640000000000000),
    author: z.string().trim().min(1).max(200),
    authorUrl: z.string().max(1024).transform(authorUrl).optional(),
    thumbnail: z
      .string()
      .max(50000)
      .regex(/^data:image\/webp;base64,[a-zA-Z0-9+/]+=*$/)
      .optional(),
  })
  .refine((record) => record.url === reelUrl(record.videoId));
export type SavedReel = z.infer<typeof savedSchema>;

export function readSaved(key: string, value: unknown): SavedReel | undefined {
  const item = savedSchema.safeParse(value).data;
  if (item && savedKey(item.videoId) === key) return item;
}

export async function listSaved(): Promise<SavedReel[]> {
  const values = await chrome.storage.local.get(null);
  return Object.entries(values)
    .flatMap(([key, value]) =>
      key.startsWith(savedPrefix) ? (readSaved(key, value) ?? []) : [],
    )
    .sort((a, b) => b.savedAt - a.savedAt);
}

// Capture the active frame at click time. Never store expiring Facebook CDN links.
function thumbnail(video: HTMLVideoElement): string | undefined {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 160 / video.videoWidth, 240 / video.videoHeight);
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/webp', 0.72);
    if (data.startsWith('data:image/webp;') && data.length <= 50000) return data;
  } catch {
    // The browser may block reading a cross-origin frame.
  }
}

const countLabels = {
  views: /^(views?|visualizzazioni|visualizaciones|vues?|aufrufe)$/iu,
  likes: /^(likes?|mi piace|me gusta|j[’']aime|gefällt mir)$/iu,
  reactions: /^(reactions?|reazioni|reacciones|réactions?|reaktionen)$/iu,
  comments: /^(comment[oi]|comments?|comentarios?|commentaires?|kommentare?)$/iu,
};

// Only accept whole, explicitly labelled counts from the active player.
// Abbreviations, descriptions and unlabeled numbers are ambiguous.
function playerCounts(container: HTMLElement): Metrics {
  const values: Metrics = {};
  const labels = container.querySelectorAll<HTMLElement>('[aria-label], [title]');
  for (const element of [...labels].slice(0, 100)) {
    if (
      element.closest('[hidden], [aria-hidden=true], [inert]') ||
      !element.getClientRects().length
    )
      continue;
    const label = (
      element.getAttribute('aria-label') ||
      element.getAttribute('title') ||
      ''
    ).trim();
    // Support "155 commenti", "Commenti: 155" and a labelled button with
    // a separate visible integer. Never infer the count from the button order.
    const before = /^(\d+(?:[.,\s]\d{3})*)\s+(.+)$/u.exec(label);
    const after = /^([^:0-9]+?)\s*:?\s*(\d+(?:[.,\s]\d{3})*)$/u.exec(label);
    const unit = before?.[2] ?? after?.[1] ?? label;
    let raw = before?.[1] ?? after?.[2];
    if (!raw && element.matches('button,[role="button"]')) {
      const text = element.innerText?.trim() ?? '';
      if (/^\d+(?:[.,\s]\d{3})*$/.test(text)) raw = text;
    }
    if (!raw) continue;
    const number = Number(raw.replace(/\D/g, ''));
    if (!Number.isSafeInteger(number)) continue;
    if (countLabels.views.test(unit)) values.views ??= number;
    else if (countLabels.reactions.test(unit)) values.reactions ??= number;
    else if (countLabels.likes.test(unit)) values.likes ??= number;
    else if (
      countLabels.comments.test(unit) ||
      (element.matches('button,[role="button"]') &&
        /^(commenta|commenter|comentar|kommentieren)$/iu.test(unit))
    )
      values.comments ??= number;
  }
  return values;
}

export function snapshot(
  id: string,
  video: HTMLVideoElement,
  link: HTMLAnchorElement,
  container: HTMLElement,
  record: ReelRecord | null,
): SavedReel {
  const metrics = metricsSchema.parse(record?.videoId === id ? record : {});
  if (Number.isFinite(video.duration) && video.duration > 0 && video.duration <= 86400)
    metrics.duration = video.duration;
  return savedSchema.parse({
    ...playerCounts(container),
    ...metrics,
    videoId: id,
    url: reelUrl(id),
    savedAt: Date.now(),
    author: link.textContent?.trim() || link.getAttribute('aria-label'),
    authorUrl: authorUrl(link.href),
    thumbnail: thumbnail(video),
  });
}

export async function saveReel(item: SavedReel): Promise<boolean> {
  const key = savedKey(item.videoId);
  if (readSaved(key, (await chrome.storage.local.get(key))[key])) return false;
  await chrome.storage.local.set({ [key]: item });
  return true;
}
