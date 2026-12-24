import { resolveLocale, translations } from './i18n';
import { listSaved, savedKey, savedPrefix, type SavedReel } from './saved-reels';
import { popupText } from './popup-messages';

const text = translations();
const locale = resolveLocale().locale;
const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
const count = new Intl.NumberFormat(locale);

function duration(seconds: number) {
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    (minutes >= 60 ? Math.floor(minutes / 60) + ':' + pad(minutes % 60) : minutes) +
    ':' +
    pad(total % 60)
  );
}

function link(url: string, label: string) {
  const element = document.createElement('a');
  element.href = url;
  element.target = '_blank';
  element.rel = 'noopener noreferrer';
  element.textContent = label;
  return element;
}

function card(reel: SavedReel, remove: () => void) {
  const row = document.createElement('li');
  const cover = link(reel.url, '');
  cover.className = 'cover';
  cover.setAttribute('aria-label', text.openReel + ' · ' + reel.author);
  if (reel.thumbnail) {
    const image = new Image();
    image.loading = 'lazy';
    image.alt = '';
    image.src = reel.thumbnail;
    cover.append(image);
  }
  if (reel.duration !== undefined) {
    const length = document.createElement('span');
    length.textContent = duration(reel.duration);
    cover.append(length);
  }
  const info = document.createElement('div');
  const author = reel.authorUrl
    ? link(reel.authorUrl, reel.author)
    : document.createElement('strong');
  author.className = 'author-name';
  author.textContent = reel.author;
  const when = document.createElement('time');
  when.dateTime = new Date(reel.savedAt).toISOString();
  when.textContent = text.savedAt + ' ' + date.format(reel.savedAt);
  info.append(author, when);
  const stats = document.createElement('p');
  function addCount(label: string, value?: number) {
    if (value === undefined) return;
    const stat = document.createElement('span');
    stat.textContent = `${label} ${count.format(value)}`;
    stats.append(stat);
  }
  if (reel.likes !== undefined) addCount(text.likes, reel.likes);
  else addCount(text.reactions, reel.reactions);
  addCount(text.comments, reel.comments);
  addCount(text.views, reel.views);
  if (stats.childElementCount) info.append(stats);
  const actions = document.createElement('div');
  actions.className = 'actions';
  const open = link(reel.url, text.openReel + ' ↗');
  const button = document.createElement('button');
  button.textContent = text.remove;
  button.addEventListener('click', remove);
  actions.append(open, button);
  info.append(actions);
  row.append(cover, info);
  return row;
}

export function setupLibrary(renderSettings: () => void) {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const savedTab = document.querySelector<HTMLButtonElement>('#saved-tab')!;
  const panel = document.querySelector<HTMLElement>('#saved-panel')!;
  const list = document.querySelector('#saved-list')!;
  const empty = document.querySelector<HTMLElement>('#empty')!;
  const error = document.querySelector('#library-error')!;
  const exportRow = document.querySelector<HTMLElement>('#export-row')!;
  const exportButton = document.querySelector<HTMLButtonElement>('#export-xls')!;
  exportButton.append(popupText.export);
  exportButton.addEventListener('click', async () => {
    exportButton.disabled = true;
    error.textContent = '';
    try {
      const [items, { exportReels }] = await Promise.all([
        listSaved(),
        import('./export-reels'),
      ]);
      if (items.length) exportReels(items);
    } catch {
      error.textContent = popupText.exportError;
      error.scrollIntoView({ block: 'center' });
    } finally {
      exportButton.disabled = false;
    }
  });
  const dialog = document.querySelector<HTMLDialogElement>('#remove-dialog')!;
  let selected: SavedReel | undefined;
  let revision = 0;

  function confirmRemoval(item: SavedReel) {
    selected = item;
    dialog.returnValue = '';
    dialog.querySelector('#remove-author')!.textContent = item.author;
    dialog.showModal();
  }

  async function refresh() {
    const current = ++revision;
    try {
      const items = await listSaved();
      if (current !== revision) return;
      savedTab.textContent = `${text.library} (${count.format(items.length)})`;
      if (panel.hidden) return;
      if (
        selected &&
        !items.some(
          (item) =>
            item.videoId === selected?.videoId && item.savedAt === selected.savedAt,
        )
      )
        dialog.close('cancel');
      list.replaceChildren(
        ...items.map((item) => card(item, () => confirmRemoval(item))),
      );
      empty.hidden = items.length > 0;
      exportRow.hidden = !items.length;
      error.textContent = '';
    } catch {
      if (current === revision) error.textContent = text.loadError;
    }
  }

  dialog.addEventListener('close', async () => {
    const item = selected;
    selected = undefined;
    if (!item || dialog.returnValue !== 'remove') return;
    try {
      await chrome.storage.local.remove(savedKey(item.videoId));
      savedTab.focus();
    } catch {
      error.textContent = text.removeError;
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (
      area === 'local' &&
      Object.keys(changes).some((key) => key.startsWith(savedPrefix))
    )
      void refresh();
  });
  void refresh();

  function select(active: HTMLButtonElement) {
    for (const tab of tabs) {
      tab.setAttribute('aria-selected', String(tab === active));
      tab.tabIndex = tab === active ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')!)!.hidden =
        tab !== active;
    }
    active.focus();
    if (panel.hidden) renderSettings();
    else void refresh();
  }
  for (const tab of tabs) {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      select(
        event.key === 'Home'
          ? tabs[0]!
          : event.key === 'End'
            ? tabs[1]!
            : tabs.find((item) => item !== tab)!,
      );
    });
  }
}
