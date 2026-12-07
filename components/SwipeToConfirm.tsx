import { useState, useRef, useEffect } from 'react';
import { X, Check } from 'lucide-react';

interface SwipeToConfirmProps {
  /** The action to perform after confirmation */
  onConfirm: () => void;
  /** Text to show before swipe */
  text: string;
  /** Text to show during swipe */
  swipeText: string;
  /** Text to show after confirmation */
  confirmText: string;
  /** Color theme for destructive actions */
  destructive?: boolean;
  /** Disabled state */
  disabled?: boolean;
  /** Children (button content) */
  children?: React.ReactNode;
}

export function SwipeToConfirm({
  onConfirm,
  text,
  swipeText,
  confirmText,
  destructive = true,
  disabled = false,
  children,
}: SwipeToConfirmProps) {
  const [state, setState] = useState<'idle' | 'swiping' | 'confirmed'>('idle');
  const [dragX, setDragX] = useState(0);
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const animationRef = useRef<number | null>(null);

  const isRtl = false; // Could be detected from document.dir

  const reset = () => {
    if (animationRef.current) cancelAnimationFrame(animationRef.current);
    setDragX(0);
    setState('idle');
  };

  const handleConfirm = () => {
    setState('confirmed');
    onConfirm();
    // Reset after a brief moment to show confirmation
    setTimeout(reset, 1000);
  };

  const onMouseDown = (e: React.MouseEvent) => {
    if (disabled) return;
    e.preventDefault();
    const startX = e.clientX;
    const track = trackRef.current;
    if (!track) return;

    const onMouseMove = (e: MouseEvent) => {
      const deltaX = isRtl ? startX - e.clientX : e.clientX - startX;
      const maxDrag = track.offsetWidth - 56; // thumb width + padding
      const clamped = Math.max(0, Math.min(deltaX, maxDrag));
      setDragX(clamped);
      setState(clamped > maxDrag * 0.8 ? 'swiping' : 'idle');
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      if (dragX > (track?.offsetWidth ?? 0) * 0.8) {
        handleConfirm();
      } else {
        // Animate back
        animateBack();
      }
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  };

  const onTouchStart = (e: React.TouchEvent) => {
    if (disabled) return;
    const startX = e.touches[0].clientX;
    const track = trackRef.current;
    if (!track) return;

    const onTouchMove = (e: TouchEvent) => {
      const deltaX = isRtl ? startX - e.touches[0].clientX : e.touches[0].clientX - startX;
      const maxDrag = track.offsetWidth - 56;
      const clamped = Math.max(0, Math.min(deltaX, maxDrag));
      setDragX(clamped);
      setState(clamped > maxDrag * 0.8 ? 'swiping' : 'idle');
    };

    const onTouchEnd = () => {
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', onTouchEnd);
      if (dragX > (track?.offsetWidth ?? 0) * 0.8) {
        handleConfirm();
      } else {
        animateBack();
      }
    };

    document.addEventListener('touchmove', onTouchMove, { passive: true });
    document.addEventListener('touchend', onTouchEnd);
  };

  const animateBack = () => {
    const start = dragX;
    const startTime = performance.now();
    const duration = 200;

    const animate = (now: number) => {
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3); // easeOutCubic
      setDragX(start * (1 - eased));
      if (progress < 1) {
        animationRef.current = requestAnimationFrame(animate);
      } else {
        setState('idle');
      }
    };
    animationRef.current = requestAnimationFrame(animate);
  };

  useEffect(() => {
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, []);

  const trackWidth = trackRef.current?.offsetWidth ?? 280;
  const progress = trackWidth > 56 ? dragX / (trackWidth - 56) : 0;
  const showSwipeText = state === 'swiping';
  const showConfirmText = state === 'confirmed';

  return (
    <div
      className={`swipe-to-confirm${destructive ? ' swipe-to-confirm--destructive' : ''}`}
      role="button"
      aria-label={text}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (!disabled) handleConfirm();
        }
      }}
    >
      <div
        ref={trackRef}
        className="swipe-track"
        onMouseDown={onMouseDown}
        onTouchStart={onTouchStart}
        style={{ '--progress': progress } as React.CSSProperties}
      >
        <div className="swipe-track-bg" />
        <div
          className={`swipe-label ${showSwipeText ? 'swipe-label--swipe' : ''} ${showConfirmText ? 'swipe-label--confirm' : ''}`}
        >
          {showConfirmText ? confirmText : showSwipeText ? swipeText : text}
        </div>
        <div
          ref={thumbRef}
          className="swipe-thumb"
          style={{ transform: `translateX(${dragX}px)` }}
          aria-hidden="true"
        >
          {showConfirmText ? <Check size={20} /> : <X size={20} />}
        </div>
      </div>
    </div>
  );
}