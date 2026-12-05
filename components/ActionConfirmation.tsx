import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type PointerEvent, type ReactNode,
} from 'react';
import { ArrowRight } from 'lucide-react';
import { LibraryDialog } from './LibraryChrome';
import './action-confirmation.css';

type Confirmation = {
  title: string;
  description: string;
  action: string;
  swipe?: string;
  destructive?: boolean;
};

const ConfirmationContext = createContext<((request: Confirmation) => Promise<boolean>) | null>(null);

export function useConfirmation() {
  const confirm = useContext(ConfirmationContext);
  if (!confirm) throw new Error('Action confirmations require a provider.');
  return confirm;
}

function SwipeToConfirm({ label, onConfirm }: { label: string; onConfirm: () => void }) {
  const drag = useRef<{ id: number; start: number; travel: number } | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);

  function start(event: PointerEvent<HTMLSpanElement>) {
    if (event.button !== 0 || !event.isPrimary || !track.current) return;
    const travel = track.current.clientWidth - event.currentTarget.offsetWidth - 8;
    if (travel <= 0) return;
    drag.current = { id: event.pointerId, start: event.clientX, travel };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<HTMLSpanElement>) {
    const active = drag.current;
    if (active?.id !== event.pointerId) return;
    setOffset(Math.min(active.travel, Math.max(0, event.clientX - active.start)));
  }

  function reset(event: PointerEvent<HTMLSpanElement>) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setOffset(0);
  }

  function finish(event: PointerEvent<HTMLSpanElement>) {
    const active = drag.current;
    if (active?.id !== event.pointerId) return;
    const bounds = track.current?.getBoundingClientRect();
    reset(event);
    if (event.currentTarget.closest('dialog')?.dataset.closing) return;
    if (bounds && event.clientY >= bounds.top && event.clientY <= bounds.bottom &&
        event.clientX >= bounds.left && event.clientX <= bounds.right &&
        event.clientX - active.start >= active.travel * 0.9) {
      onConfirm();
    }
  }

  return (
    <div className="confirm-swipe" aria-hidden="true" ref={track}>
      <span className="confirm-swipe-label">{label}</span>
      <span className="confirm-swipe-thumb" style={{ transform: 'translateX(' + offset + 'px)' }}
        onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={reset} onLostPointerCapture={reset}>
        <ArrowRight size={19} />
      </span>
    </div>
  );
}

function ConfirmationDialog({ request, onAnswer }: {
  request: Confirmation;
  onAnswer: (approved: boolean) => void;
}) {
  const descriptionId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancelRef.current?.focus({ preventScroll: true }); }, []);

  return (
    <LibraryDialog title={request.title} descriptionId={descriptionId} onClose={() => onAnswer(false)}>
      {(dismiss) => {
        const approve = () => onAnswer(true);
        return (
          <>
            <p id={descriptionId} className="confirmation-description">{request.description}</p>
            {request.swipe && <SwipeToConfirm label={request.swipe} onConfirm={approve} />}
            <div className="confirmation-actions">
              <button ref={cancelRef} type="button" className="library-secondary" onClick={() => dismiss()}>
                Cancel
              </button>
              <button type="button"
                className={request.destructive === false ? 'library-primary' : 'library-secondary confirmation-danger'}
                onClick={approve}>
                {request.action}
              </button>
            </div>
          </>
        );
      }}
    </LibraryDialog>
  );
}

export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Confirmation | null>(null);
  const resolver = useRef<((approved: boolean) => void) | null>(null);
  const confirm = useCallback((next: Confirmation) => new Promise<boolean>((resolve) => {
    if (resolver.current) {
      resolve(false);
      return;
    }
    resolver.current = resolve;
    setRequest(next);
  }), []);

  useEffect(() => () => {
    resolver.current?.(false);
    resolver.current = null;
  }, []);

  function answer(approved: boolean) {
    const resolve = resolver.current;
    resolver.current = null;
    setRequest(null);
    resolve?.(approved);
  }

  return (
    <ConfirmationContext.Provider value={confirm}>
      {children}
      {request && (
        <ConfirmationDialog request={request} onAnswer={answer} />
      )}
    </ConfirmationContext.Provider>
  );
}
