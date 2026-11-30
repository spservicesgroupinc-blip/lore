import React, { useState } from 'react';
import { Smartphone, Share, PlusSquare, MoreVertical, CheckCircle2 } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { LibraryDialog } from './LibraryChrome';

interface PWAInstallButtonProps {
  variant?: 'header' | 'light' | 'menu-row';
  onActionComplete?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  onActionComplete,
}) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, isInIframe, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  useBodyScrollLock(showGuide);

  // Automatically hide once running as an installed standalone PWA
  if (isInstalled) {
    return null;
  }

  // Show when native prompt is ready, or on mobile/iOS where guided home-screen install applies
  const shouldRender = isInstallable || isIOS || isAndroid;
  if (!shouldRender) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        onActionComplete?.();
      }
      return;
    }
    setShowGuide(true);
  };

  const buttonClasses =
    variant === 'header'
      ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-100 border border-emerald-400/30 px-3 py-2 sm:px-3.5 sm:py-2.5 rounded-lg font-medium text-xs sm:text-sm flex items-center gap-1.5 sm:gap-2 transition-all shrink-0 whitespace-nowrap'
      : variant === 'menu-row'
        ? 'w-full flex items-center gap-3.5 px-4 min-h-[52px] rounded-xl bg-emerald-50/70 hover:bg-emerald-100/70 text-emerald-900 border border-emerald-200/70 text-left transition-colors'
        : 'w-full flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 hover:bg-blue-100/70 px-4 py-3 text-sm font-semibold text-blue-900 transition-all';

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={buttonClasses}
        title="Install Lore on your Home Screen"
      >
        {variant === 'menu-row' ? (
          <>
            <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Smartphone size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-emerald-950">
                Install Lore App
              </div>
              <div className="text-xs text-emerald-700 truncate">
                Add to your Home Screen for full-screen access
              </div>
            </div>
          </>
        ) : (
          <>
            <Smartphone size={16} className="shrink-0" />
            <span className={variant === 'header' ? 'hidden lg:inline' : ''}>
              Install App
            </span>
          </>
        )}
      </button>

      {showGuide && (
        <LibraryDialog title="Add Lore to Home Screen" onClose={() => setShowGuide(false)}>
            <p className="mb-4 text-sm text-slate-600">Open Lore full-screen and read saved projects offline.</p>

            {isInIframe && (
              <div className="mb-4 rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 leading-relaxed">
                Open this app directly in its own browser tab (Safari on iPhone or Chrome on Android) to install it onto your home screen.
              </div>
            )}

            {isIOS ? (
              <ol className="space-y-3 text-sm text-slate-700 mb-6">
                <li className="flex items-start gap-3 bg-slate-50 rounded-xl p-3 border border-slate-100">
                  <span className="w-6 h-6 rounded-full bg-blue-950 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <span className="leading-snug">
                    Tap the{' '}
                    <strong className="inline-flex items-center gap-1 text-blue-700">
                      <Share size={14} /> Share
                    </strong>{' '}
                    button in your Safari toolbar.
                  </span>
                </li>
                <li className="flex items-start gap-3 bg-slate-50 rounded-xl p-3 border border-slate-100">
                  <span className="w-6 h-6 rounded-full bg-blue-950 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span className="leading-snug">
                    Scroll down and tap{' '}
                    <strong className="inline-flex items-center gap-1 text-slate-900">
                      <PlusSquare size={14} /> Add to Home Screen
                    </strong>
                    .
                  </span>
                </li>
                <li className="flex items-start gap-3 bg-slate-50 rounded-xl p-3 border border-slate-100">
                  <span className="w-6 h-6 rounded-full bg-blue-950 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <span className="leading-snug">
                    Tap{' '}
                    <strong className="inline-flex items-center gap-1 text-emerald-700">
                      <CheckCircle2 size={14} /> Add
                    </strong>{' '}
                    in the top right corner to finish.
                  </span>
                </li>
              </ol>
            ) : (
              <ol className="space-y-3 text-sm text-slate-700 mb-6">
                <li className="flex items-start gap-3 bg-slate-50 rounded-xl p-3 border border-slate-100">
                  <span className="w-6 h-6 rounded-full bg-blue-950 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <span className="leading-snug">
                    Tap the browser menu{' '}
                    <strong className="inline-flex items-center gap-0.5 text-slate-900">
                      <MoreVertical size={14} />
                    </strong>{' '}
                    in the top-right corner of Chrome.
                  </span>
                </li>
                <li className="flex items-start gap-3 bg-slate-50 rounded-xl p-3 border border-slate-100">
                  <span className="w-6 h-6 rounded-full bg-blue-950 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span className="leading-snug">
                    Tap <strong>Install app</strong> or{' '}
                    <strong>Add to Home screen</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-3 bg-slate-50 rounded-xl p-3 border border-slate-100">
                  <span className="w-6 h-6 rounded-full bg-blue-950 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <span className="leading-snug">
                    Confirm <strong>Install</strong> to place Lore on your home
                    screen.
                  </span>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full rounded-xl bg-blue-950 hover:bg-blue-900 py-3 text-sm font-bold text-white transition-colors"
            >
              Got It
            </button>
        </LibraryDialog>
      )}
    </>
  );
};
