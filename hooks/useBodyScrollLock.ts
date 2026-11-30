import { useEffect } from 'react';

let activeLockCount = 0;
let savedScrollY = 0;

/**
 * Safely locks background page scrolling while a modal or bottom sheet is open
 * on both iOS Safari and Android Chrome, restoring exact scroll position on close.
 * Supports nested modals via reference counting.
 */
export function useBodyScrollLock(isLocked: boolean) {
  useEffect(() => {
    if (!isLocked || typeof document === 'undefined' || typeof window === 'undefined') {
      return;
    }

    if (activeLockCount === 0) {
      savedScrollY = window.scrollY || window.pageYOffset || 0;
      document.documentElement.style.overflow = 'hidden';
      document.documentElement.style.overscrollBehaviorY = 'none';
      document.body.style.overflow = 'hidden';
    }
    activeLockCount += 1;

    return () => {
      activeLockCount = Math.max(0, activeLockCount - 1);
      if (activeLockCount === 0) {
        document.documentElement.style.overflow = '';
        document.documentElement.style.overscrollBehaviorY = '';
        document.body.style.overflow = '';
        if (savedScrollY > 0 && Math.abs((window.scrollY || 0) - savedScrollY) > 2) {
          window.scrollTo(0, savedScrollY);
        }
      }
    };
  }, [isLocked]);
}
