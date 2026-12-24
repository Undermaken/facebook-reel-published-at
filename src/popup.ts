import '../popup.css';
import { setupSupport } from './support';
import { createSaveIcon } from './save-icon';
import { setupLibrary } from './library';
import { subWeeks } from 'date-fns';
import { resolveLocale, translations, type Messages } from './i18n';
import { createLabel } from './label';
import { recoverOpenReels } from './recover-tabs';
import { isReelTab } from './popup-context';
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  saveSettings,
  subscribeSettings,
  type Position,
} from './settings';

const text = translations();
document.querySelector('#empty')!.prepend(createSaveIcon());
document.documentElement.lang = resolveLocale().locale;
document.title = text.title;
document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((element) => {
  element.textContent = text[element.dataset.i18n as keyof Messages];
});
const form = document.querySelector<HTMLFormElement>('#settings-form')!;
const color = document.querySelector<HTMLInputElement>('#text-color')!;
const size = document.querySelector<HTMLInputElement>('#font-size')!;
const background = document.querySelector<HTMLInputElement>('#background-color')!;
const border = document.querySelector<HTMLInputElement>('#border-color')!;
const relative = document.querySelector<HTMLInputElement>('#show-relative')!;
const ai = document.querySelector<HTMLInputElement>('#show-ai-badge')!;
const visibility = document.querySelector<HTMLInputElement>('#show-date')!;
const showSave = document.querySelector<HTMLInputElement>('#show-save')!;
const dateControl = document.querySelector<HTMLButtonElement>('#date-control')!;
const saveControl = document.querySelector<HTMLButtonElement>('#save-control')!;
let selectingSave = false;
const status = document.querySelector<HTMLElement>('#status')!;
const pageWarning = document.querySelector<HTMLElement>('#page-warning')!;
const mockup = document.querySelector<HTMLElement>('#mockup')!;
const positions = [...document.querySelectorAll<HTMLButtonElement>('[data-position]')];
mockup.setAttribute('aria-label', text.preview);
let settings = { ...DEFAULT_SETTINGS };
let pending = 0;
let revision = 0;
const sampleDate = Math.floor(subWeeks(new Date(), 1).getTime() / 1000);
const controls = [...form.querySelectorAll<HTMLInputElement>('input'), ...positions];
controls.forEach((control) => {
  control.disabled = true;
});

function render() {
  color.value = settings.textColor;
  size.value = String(settings.fontSize);
  background.value = settings.backgroundColor;
  border.value = settings.borderColor;
  relative.checked = settings.showRelative;
  ai.checked = settings.showAiBadge;
  visibility.checked = settings.showDate;
  showSave.checked = settings.showSaveButton;
  dateControl.setAttribute('aria-pressed', String(!selectingSave));
  saveControl.setAttribute('aria-pressed', String(selectingSave));
  document.querySelector('#font-size-value')!.textContent = `${settings.fontSize} px`;
  for (const button of positions) {
    const position = button.dataset.position as Position;
    const selected =
      position === (selectingSave ? settings.savePosition : settings.position);
    button.setAttribute('aria-label', text[position]);
    button.setAttribute('aria-pressed', String(selected));
    button.title = text[position];
    button.replaceChildren();
    if (!selected) button.textContent = text[position];
    if (settings.showDate && settings.position === position)
      button.append(createLabel(sampleDate, settings, 0.55, true));
    if (settings.showSaveButton && settings.savePosition === position) {
      const sample = document.createElement('span');
      sample.className = 'save-sample';
      sample.append(createSaveIcon(), text.saveReel);
      button.append(sample);
    }
    if (!button.childNodes.length) button.textContent = text[position];
  }
  const bottom = positions.find((button) => button.dataset.position === 'bottom')!;
  mockup.style.height = `${Math.max(364, bottom.offsetTop + bottom.offsetHeight + 8)}px`;
}

function persist() {
  settings = normalizeSettings({
    ...settings,
    textColor: color.value,
    fontSize: Number(size.value),
    backgroundColor: background.value,
    borderColor: border.value,
    showRelative: relative.checked,
    showAiBadge: ai.checked,
    showDate: visibility.checked,
    showSaveButton: showSave.checked,
  });
  render();
  const current = ++revision;
  pending++;
  status.textContent = text.saving;
  void saveSettings(settings)
    .then(() => {
      if (current === revision)
        status.textContent =
          settings.showDate || settings.showSaveButton ? text.saved : text.paused;
    })
    .catch(() => {
      if (current === revision) status.textContent = text.saveError;
    })
    .finally(() => {
      pending--;
    });
}

for (const control of [dateControl, saveControl]) {
  control.addEventListener('click', () => {
    selectingSave = control === saveControl;
    render();
  });
}
setupLibrary(render);
setupSupport();
form.addEventListener('submit', (event) => event.preventDefault());
form.addEventListener('input', persist);
for (const button of positions) {
  button.addEventListener('click', () => {
    settings = {
      ...settings,
      [selectingSave ? 'savePosition' : 'position']: button.dataset.position as Position,
    };
    persist();
  });
}
const unsubscribe = subscribeSettings((value) => {
  if (pending) return;
  settings = value;
  controls.forEach((control) => {
    control.disabled = false;
  });
  render();
  status.textContent =
    settings.showDate || settings.showSaveButton ? text.saved : text.paused;
});
window.addEventListener('pagehide', unsubscribe, { once: true });
void chrome.tabs
  .query({ active: true, lastFocusedWindow: true })
  .then(([tab]) => {
    pageWarning.hidden = isReelTab(tab?.url);
  })
  .catch(() => {
    pageWarning.hidden = false;
  });
void recoverOpenReels();
