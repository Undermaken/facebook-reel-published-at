import { popupText as text } from './popup-messages';

export function setupSupport() {
  const bar = document.querySelector<HTMLElement>('.support')!;
  const prompt = bar.querySelector('strong')!;
  const dialog = document.querySelector<HTMLDialogElement>('#support-dialog')!;
  const rate = document.querySelector<HTMLButtonElement>('#rate')!;
  const coffee = document.querySelector<HTMLButtonElement>('#coffee')!;
  const close = dialog.querySelector<HTMLButtonElement>('.dismiss')!;
  const store = dialog.querySelector<HTMLAnchorElement>('#store-link')!;
  const providers = dialog.querySelector<HTMLElement>('.providers')!;
  const alternate = dialog.querySelector<HTMLButtonElement>('.switch')!;

  rate.append(text.rate);
  coffee.append(text.coffee);
  close.setAttribute('aria-label', text.close);
  store.href = `https://chromewebstore.google.com/detail/${chrome.runtime.id}/reviews`;
  store.append(text.store);

  function show(donate: boolean) {
    dialog.querySelector('h2')!.textContent = donate ? text.coffee : text.ratingTitle;
    dialog.querySelector('p')!.textContent =
      text.free + ' ' + (donate ? text.donation : text.rating);
    store.hidden = donate;
    providers.hidden = !donate;
    alternate.textContent = donate ? text.preferRating : text.preferCoffee;
    if (!dialog.open) dialog.showModal();
    else (donate ? providers.querySelector('a')! : store).focus();
  }

  rate.addEventListener('click', () => show(false));
  coffee.addEventListener('click', () => show(true));
  alternate.addEventListener('click', () => show(providers.hidden));
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && event.clientY < dialog.getBoundingClientRect().top)
      dialog.close();
  });

  // Draw without replacement. Also avoid repeating the last prompt across rounds.
  const remaining = new Set<string>();
  function rotate() {
    if (prompt.textContent && (document.hidden || document.querySelector('dialog[open]')))
      return;
    if (!remaining.size) text.prompts.forEach((line) => remaining.add(line));
    const choices = [...remaining].filter((line) => line !== prompt.textContent);
    const line = choices[Math.floor(Math.random() * choices.length)]!;
    remaining.delete(line);
    if (prompt.textContent && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const previous = prompt.cloneNode(true) as HTMLElement;
      previous.setAttribute('aria-hidden', 'true');
      prompt.before(previous);
      previous.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-3px)' }], {
        duration: 180,
        easing: 'ease-in',
        fill: 'forwards',
      }).onfinish = () => previous.remove();
      prompt.animate(
        [
          { opacity: 0, transform: 'translateY(3px)' },
          { opacity: 1, transform: 'none' },
        ],
        { delay: 150, duration: 320, easing: 'ease-out', fill: 'backwards' },
      );
    }
    prompt.textContent = line;
  }
  rotate();
  const timer = window.setInterval(rotate, 10_000);
  window.addEventListener('pagehide', () => window.clearInterval(timer), { once: true });
}
