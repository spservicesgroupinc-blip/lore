import { LibraryDialog } from './LibraryChrome';

export function AccountHelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <LibraryDialog title="Account help" onClose={onClose}>
      <div className="space-y-4 pb-2 text-sm leading-relaxed text-[var(--lore-text-secondary)]">
        <section>
          <h3 className="mb-1 font-semibold text-[var(--lore-ink)]">Find your sign-in details</h3>
          <p>Use the username you chose when you created your Lore account. Check your browser or device password manager for saved credentials.</p>
          <p className="mt-2">If someone set up your Lore workspace, ask them for help with your account or workspace address.</p>
        </section>
        <section>
          <h3 className="mb-1 font-semibold text-[var(--lore-ink)]">Where your work is stored</h3>
          <p>Lore saves workspace data in this browser and syncs backups with Google Drive. When you use an AI tool, Lore sends the material needed for that request to an AI provider.</p>
        </section>
      </div>
    </LibraryDialog>
  );
}
