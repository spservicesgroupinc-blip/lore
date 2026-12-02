import { LibraryDialog } from './LibraryChrome';

export function UnsavedChangesDialog({ title, onKeepEditing, onDiscard, onSave }: {
  title: string;
  onKeepEditing: () => void;
  onDiscard: () => void;
  onSave: () => void;
}) {
  return (
    <LibraryDialog title={title} onClose={onKeepEditing}>
      <p className="mb-4 text-sm text-slate-700">Save your edits before leaving.</p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="library-secondary" onClick={onKeepEditing}>Keep editing</button>
        <button type="button" className="library-secondary" onClick={onDiscard}>Discard</button>
        <button type="button" className="library-primary" onClick={onSave}>Save</button>
      </div>
    </LibraryDialog>
  );
}
