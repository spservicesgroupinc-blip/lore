
import React from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';

interface NotificationProps {
  message: string;
  type: 'error' | 'success';
  onClose: () => void;
}

export const Notification: React.FC<NotificationProps> = ({ message, type, onClose }) => {
  return (
    <div className="pointer-events-none fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-[200] flex justify-end animate-in slide-in-from-top-2 fade-in">
      <div className={`pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-xl shadow-lg border ${
        type === 'error' ? 'bg-red-50 border-red-200 text-red-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'
      }`}>
        {type === 'error' ? <AlertCircle size={20} className="shrink-0" aria-hidden="true" /> : <CheckCircle2 size={20} className="shrink-0" aria-hidden="true" />}
        <p role={type === 'error' ? 'alert' : 'status'} className="min-w-0 break-words font-medium text-sm">{message}</p>
        <button type="button" onClick={onClose} aria-label="Dismiss notification" className="shrink-0 p-2 hover:bg-black/5 rounded-full">
          <X size={16} />
        </button>
      </div>
    </div>
  );
};
