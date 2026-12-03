import { registerSW } from 'virtual:pwa-register';

type UpdateState = 'current' | 'available' | 'applying' | 'retry';

const subscribers = new Set<() => void>();
const checkInterval = 5 * 60_000;
let state: UpdateState = 'current';
let registration: ServiceWorkerRegistration | undefined;
let activateUpdate: (() => Promise<void>) | undefined;
let initialized = false;
let applyTimeout: number | undefined;

function setState(next: UpdateState) {
  if (state === next) return;
  state = next;
  subscribers.forEach((subscriber) => subscriber());
}

export const getAppUpdateState = () => state;

export function subscribeToAppUpdates(subscriber: () => void) {
  subscribers.add(subscriber);
  return () => { subscribers.delete(subscriber); };
}

export function initializeAppUpdates() {
  if (initialized || !('serviceWorker' in navigator)) return;
  initialized = true;

  const workers = navigator.serviceWorker;
  let controller = workers.controller;
  workers.addEventListener('controllerchange', () => {
    const next = workers.controller;
    if (!next || next === controller) return;
    const hadController = Boolean(controller);
    controller = next;
    if (state === 'applying') {
      // Only the tab that approved the update reloads.
      window.location.reload();
    } else if (hadController) {
      setState('available');
    }
  });

  activateUpdate = registerSW({
    immediate: true,
    onNeedRefresh() {
      if (state === 'current' && (controller || registration?.active)) setState('available');
    },
    // The controller change above handles reloads after the user's approval.
    onNeedReload() {},
    onRegisteredSW(_url, workerRegistration) {
      registration = workerRegistration;
      if (!workerRegistration) return;
      if (workerRegistration.active && workerRegistration.waiting && state === 'current') setState('available');
      if (import.meta.env.DEV) return;

      let lastCheck = Date.now();
      const checkForUpdate = () => {
        if (document.visibilityState !== 'visible' || !navigator.onLine ||
            workerRegistration.installing || workerRegistration.waiting || Date.now() - lastCheck < 30_000) return;
        lastCheck = Date.now();
        void workerRegistration.update().catch(() => {
          // A later foreground or online event can retry the check.
        });
      };
      window.setInterval(checkForUpdate, checkInterval);
      document.addEventListener('visibilitychange', checkForUpdate);
      window.addEventListener('online', checkForUpdate);
    },
    onRegisterError(error) {
      console.warn('PWA service worker registration warning:', error);
    },
  });
}

export async function refreshApp() {
  if (state !== 'available' && state !== 'retry') return;
  setState('applying');

  // If the browser cancels a reload for unsaved work, let the user try again.
  applyTimeout = window.setTimeout(() => setState('retry'), 8_000);
  try {
    if (registration?.waiting && activateUpdate) await activateUpdate();
    else window.location.reload();
  } catch {
    window.clearTimeout(applyTimeout);
    setState('retry');
  }
}
