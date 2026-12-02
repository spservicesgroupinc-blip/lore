import { useLayoutEffect, useRef } from 'react';
import { useBodyScrollLock } from './useBodyScrollLock';

const openDialogs: HTMLDialogElement[] = [];

export function cancelTopDialog() {
  const dialog = openDialogs.at(-1);
  if (!dialog?.open) return false;
  if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
  return true;
}

const focusableSelector = 'button, a[href], input, select, textarea, summary, [tabindex]';

function keepTabInDialog(event: KeyboardEvent) {
  if (event.key !== 'Tab') return;
  const dialog = event.currentTarget as HTMLDialogElement;
  const focusable = [...dialog.querySelectorAll<HTMLElement>(focusableSelector)].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(':disabled') && !element.closest('[inert]') &&
      element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility === 'visible'
  );
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const focused = document.activeElement;
  const hasFocus = focusable.some((element) => element === focused);

  if (!hasFocus || (event.shiftKey ? focused === first : focused === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

export function useModalDialog(isOpen = true) {
  const ref = useRef<HTMLDialogElement>(null);
  useBodyScrollLock(isOpen);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!isOpen || !dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    openDialogs.push(dialog);
    dialog.addEventListener('keydown', keepTabInDialog);

    return () => {
      dialog.removeEventListener('keydown', keepTabInDialog);
      const index = openDialogs.lastIndexOf(dialog);
      if (index >= 0) openDialogs.splice(index, 1);
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [isOpen]);

  return ref;
}
