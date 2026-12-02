import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center gap-2 border-b border-amber-200 bg-amber-50 px-4 pt-[calc(0.5rem+env(safe-area-inset-top,0px))] pb-2 text-xs font-semibold text-amber-950"
    >
      <WifiOff size={14} className="shrink-0" />
      <span className="min-w-0 break-words">
        Offline Mode — Saved manuscripts are available locally
      </span>
    </div>
  );
};
