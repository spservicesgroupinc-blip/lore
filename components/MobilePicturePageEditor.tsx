import { useEffect, useId, useState } from 'react';
import { X } from 'lucide-react';
import type { PicturePage, PicturePageLayout } from '../types';
import { useModalDialog } from '../hooks/useModalDialog';
import { PICTURE_PAGE_LAYOUTS } from '../services/kidsPresets';
import { getPicturePageLayout } from '../services/pictureBookTypography';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';

export function MobilePicturePageEditor({ page, onSave, onClose }: {
  page: PicturePage;
  onSave: (updates: Partial<PicturePage>) => void;
  onClose: () => void;
}) {
  const dialog = useModalDialog();
  const id = useId();
  const [original] = useState(() => ({
    storyText: page.storyText,
    illustrationPrompt: page.illustrationPrompt,
    layout: getPicturePageLayout(page),
  }));
  const [draft, setDraft] = useState(original);
  const [confirm, setConfirm] = useState(false);
  const textChanged = original.storyText !== draft.storyText;
  const promptChanged = original.illustrationPrompt !== draft.illustrationPrompt;
  const layoutChanged = original.layout !== draft.layout;
  const changed = textChanged || promptChanged || layoutChanged;

  useEffect(() => {
    if (!changed) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [changed]);

  const requestClose = () => {
    if (changed) setConfirm(true);
    else onClose();
  };

  const save = () => {
    const updates: Partial<PicturePage> = {};
    if (textChanged) updates.storyText = draft.storyText;
    if (promptChanged) updates.illustrationPrompt = draft.illustrationPrompt;
    if (layoutChanged) {
      updates.layout = draft.layout;
      updates.layoutOverride = true;
    }
    if (Object.keys(updates).length) onSave(updates);
    onClose();
  };

  return (
    <>
      <dialog ref={dialog} className="phone-writing-dialog" aria-labelledby={id + '-title'}
        onCancel={(event) => { event.preventDefault(); requestClose(); }}>
        <div className="phone-writing-layout">
          <header className="phone-writing-header">
            <button type="button" className="lore-icon-button" aria-label="Close page editor" onClick={requestClose}>
              <X size={20} aria-hidden="true" />
            </button>
            <h2 id={id + '-title'}>Edit page {page.pageNumber}</h2>
          </header>
          <div className="phone-writing-content phone-picture-fields">
            <label htmlFor={id + '-story'}>Story text</label>
            <textarea id={id + '-story'} className="editor-input" value={draft.storyText}
              onChange={(event) => setDraft({ ...draft, storyText: event.target.value })} />
            <details className="phone-refine">
              <summary>Illustration</summary>
              <label htmlFor={id + '-prompt'}>Illustration prompt</label>
              <textarea id={id + '-prompt'} className="editor-input" rows={4} value={draft.illustrationPrompt}
                onChange={(event) => setDraft({ ...draft, illustrationPrompt: event.target.value })} />
              <p className="editor-field-help">To apply a new prompt to the artwork, save this page and regenerate art from More.</p>
            </details>
            <details className="phone-refine">
              <summary>Layout</summary>
              <label htmlFor={id + '-layout'}>Page layout</label>
              <select id={id + '-layout'} className="editor-input" value={draft.layout}
                onChange={(event) => setDraft({ ...draft, layout: event.target.value as PicturePageLayout })}>
                {PICTURE_PAGE_LAYOUTS.map(({ id: layout, label }) => <option value={layout} key={layout}>{label}</option>)}
              </select>
            </details>
          </div>
          <footer className="phone-writing-footer">
            <button type="button" className="library-primary" onClick={save}>Save page</button>
          </footer>
        </div>
      </dialog>
      {confirm && <UnsavedChangesDialog title="Save page changes?" onKeepEditing={() => setConfirm(false)} onDiscard={onClose} onSave={save} />}
    </>
  );
}
