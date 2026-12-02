import { useEffect, useRef, useState } from 'react';
import type { RenderTask } from 'pdfjs-dist';
import type { PictureBookProofPage as ProofPage } from '../services/pictureBookProof';

export function PictureBookProofPage({ page }: { page: ProofPage }) {
  const frame = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const slot = frame.current;
    if (!slot) return;

    let disposed = false;
    let observer: ResizeObserver | undefined;
    let task: RenderTask | undefined;

    void page.document.getPage(page.pageNumber).then((pdfPage) => {
      if (disposed) return;
      const unscaled = pdfPage.getViewport({ scale: 1 });
      let previousScale = 0;

      const draw = () => {
        if (disposed || !slot.clientWidth || !slot.clientHeight) return;
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 3);
        const scale = Math.min(
          slot.clientWidth * pixelRatio / unscaled.width,
          slot.clientHeight * pixelRatio / unscaled.height,
          2400 / Math.max(unscaled.width, unscaled.height),
        );
        if (Math.abs(scale - previousScale) < 0.005) return;
        previousScale = scale;
        task?.cancel();

        const viewport = pdfPage.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.setAttribute('aria-hidden', 'true');
        const render = pdfPage.render({ canvas, viewport, intent: 'print' });
        task = render;
        void render.promise.then(() => {
          if (disposed || task !== render) return;
          slot.replaceChildren(canvas);
          setStatus('ready');
        }).catch(() => {
          if (!disposed && task === render) setStatus('error');
        });
      };

      draw();
      observer = new ResizeObserver(draw);
      observer.observe(slot);
    }).catch(() => {
      if (!disposed) setStatus('error');
    });

    return () => {
      disposed = true;
      observer?.disconnect();
      task?.cancel();
      slot.replaceChildren();
    };
  }, [page, retry]);

  return (
    <>
      <div className="reader-proof-page" ref={frame} role="img" aria-label={page.label} aria-busy={status === 'loading'} />
      {page.storyText && <p className="sr-only">{page.storyText}</p>}
      {status === 'loading' && <p className="reader-proof-status" role="status">Rendering page…</p>}
      {status === 'error' && (
        <div className="reader-proof-status">
          <p role="alert">This PDF page could not be displayed.</p>
          <button type="button" onClick={() => { setStatus('loading'); setRetry((count) => count + 1); }}>Retry page</button>
        </div>
      )}
    </>
  );
}
