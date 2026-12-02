import { useEffect, useSyncExternalStore } from 'react';

const phoneQuery = '(max-width: 767px), (max-width: 932px) and (max-height: 500px) and (orientation: landscape) and (pointer: coarse)';

export const isPhoneLayout = () => typeof window !== 'undefined' && window.matchMedia(phoneQuery).matches;

function subscribe(onChange: () => void) {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

export function usePhoneLayout() {
  return useSyncExternalStore(subscribe, isPhoneLayout, () => false);
}

export function usePhoneViewport() {
  const phone = usePhoneLayout();

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!phone || !viewport) return;
    const root = document.documentElement;
    const update = () => {
      const typing = document.activeElement?.matches('textarea, input:not([type="range"], [type="checkbox"], [type="radio"], [type="file"]), [contenteditable="true"]');
      const inset = typing && viewport.scale === 1
        ? Math.max(0, root.clientHeight - viewport.height - viewport.offsetTop)
        : 0;
      root.style.setProperty('--phone-keyboard-inset', `${inset}px`);
    };
    const afterBlur = () => requestAnimationFrame(update);
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', afterBlur);
    update();
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', afterBlur);
      root.style.removeProperty('--phone-keyboard-inset');
    };
  }, [phone]);
}
