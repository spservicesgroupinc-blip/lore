import { useState, useSyncExternalStore } from 'react';
import { RefreshCw } from 'lucide-react';
import { getAppUpdateState, refreshApp, subscribeToAppUpdates } from '../services/appUpdates';
import './app-update.css';

export function AppUpdateNotice({ bookIsGenerating }: { bookIsGenerating: boolean }) {
  const update = useSyncExternalStore(subscribeToAppUpdates, getAppUpdateState);
  const [dismissed, setDismissed] = useState(false);
  if (update === 'current' || dismissed) return null;

  const applying = update === 'applying';
  return (
    <aside className="app-update-notice" aria-label="Lore update">
      <div className="app-update-copy" role="status">
        <h2>A newer version of Lore is available</h2>
        <p>{bookIsGenerating ? 'You can refresh when your book finishes generating.' : 'Refresh when you’re ready to switch to the new version.'}</p>
      </div>
      {update === 'retry' && <p className="app-update-error" role="alert">The page is still open. Try refreshing again when you’re ready.</p>}
      <div className="app-update-actions">
        <button type="button" className="library-secondary" disabled={applying} onClick={() => setDismissed(true)}>Later</button>
        <button type="button" className="library-primary" disabled={applying || bookIsGenerating} onClick={() => void refreshApp()}>
          <RefreshCw size={16} aria-hidden="true" /> {applying ? 'Refreshing…' : 'Refresh now'}
        </button>
      </div>
    </aside>
  );
}
