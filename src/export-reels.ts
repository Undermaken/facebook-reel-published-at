import { utils, writeFile, type CellObject } from 'xlsx';
import type { SavedReel } from './saved-reels';
import { resolveLocale, translations } from './i18n';
import { popupText } from './popup-messages';

// Use typed cells for untrusted text, long IDs and links, never Excel formulas.
function link(url: string): CellObject {
  return { t: 's', v: url, l: { Target: url } };
}

export function exportReels(items: SavedReel[]) {
  const text = translations();
  // Keep the browser's local day and date order, replacing path separators.
  const date = new Intl.DateTimeFormat(resolveLocale().locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
    .format(new Date())
    .replaceAll('/', '-');
  const headers = [
    text.creator,
    'Reel',
    text.savedAt,
    popupText.profile,
    popupText.duration,
    text.likes,
    text.reactions,
    text.comments,
    text.views,
    'ID',
  ];
  const book = utils.book_new();
  // BIFF8 allows 65,536 rows per worksheet including the header.
  const perSheet = 65_535;
  for (let start = 0; start < items.length; start += perSheet) {
    const rows = items
      .slice(start, start + perSheet)
      .map((item) => [
        item.author,
        link(item.url),
        new Date(item.savedAt),
        item.authorUrl ? link(item.authorUrl) : undefined,
        item.duration === undefined ? undefined : Math.round(item.duration),
        item.likes,
        item.reactions,
        item.comments,
        item.views,
        item.videoId,
      ]);
    const sheet = utils.aoa_to_sheet([headers, ...rows], {
      dateNF: 'yyyy-mm-dd hh:mm:ss',
    });
    sheet['!cols'] = [30, 55, 24, 48, 16, 16, 16, 18, 19, 32].map((wch) => ({ wch }));
    utils.book_append_sheet(
      book,
      sheet,
      start === 0 ? text.library : text.library + ' ' + (start / perSheet + 1),
    );
  }
  writeFile(book, `reels-${date}.xls`, { bookType: 'biff8' });
}
