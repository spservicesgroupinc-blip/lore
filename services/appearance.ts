export type Appearance = 'system' | 'light' | 'dark';

const storageKey = 'lore-appearance';
const darkMode = '(prefers-color-scheme: dark)';
const subscribers = new Set<() => void>();
let preference: Appearance = 'system';

export function getAppearance(): Appearance {
  return preference;
}

function readAppearance(): Appearance {
  try {
    const saved = localStorage.getItem(storageKey);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}

function applyAppearance() {
  const dark = preference === 'dark' || (preference === 'system' && window.matchMedia(darkMode).matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#14221e' : '#f3f7f3');
}

function notifyAppearance() {
  applyAppearance();
  subscribers.forEach((notify) => notify());
}

export function initializeAppearance() {
  preference = readAppearance();
  applyAppearance();
  window.matchMedia(darkMode).addEventListener?.('change', () => {
    if (preference === 'system') applyAppearance();
  });
  window.addEventListener('storage', (event) => {
    if (event.key === storageKey) {
      preference = readAppearance();
      notifyAppearance();
    }
  });
}

export function setAppearance(choice: Appearance) {
  preference = choice;
  try { localStorage.setItem(storageKey, choice); } catch { /* Keep the choice for the current session. */ }
  notifyAppearance();
}

export function subscribeToAppearance(notify: () => void) {
  subscribers.add(notify);
  return () => { subscribers.delete(notify); };
}
