import { useLayoutEffect, useState, type RefObject } from 'react';
import { usePhoneLayout } from '../hooks/usePhoneLayout';
import { type BookProject, type VaultCharacter } from '../types';
import { CreationWizardSheet } from './CreationWizardSheet';
import './picture-creation.css';

interface Props {
  project: BookProject;
  vaultCharacters: VaultCharacter[];
  onPatch: (update: (current: BookProject) => BookProject) => void;
  onSaveCharacter: (character: VaultCharacter) => void;
  onBack: () => void;
  onCreate: () => void;
  phoneBack?: RefObject<(() => boolean) | null>;
}

export function PictureBookCreation({ project, vaultCharacters, onPatch, onSaveCharacter, onBack, onCreate, phoneBack }: Props) {
  const phone = usePhoneLayout();
  const [showWizard, setShowWizard] = useState(true);

  // On mobile, always use the wizard sheet
  // On desktop, we could keep the old multi-step flow, but for consistency let's use the wizard everywhere
  useLayoutEffect(() => {
    if (!phoneBack || !phone) return;
    phoneBack.current = () => {
      setShowWizard(false);
      return true;
    };
    return () => { phoneBack.current = null; };
  }, [phone, phoneBack]);

  if (!showWizard) {
    return null;
  }

  return (
    <CreationWizardSheet
      project={project}
      vaultCharacters={vaultCharacters}
      onPatch={onPatch}
      onSaveCharacter={onSaveCharacter}
      onBack={onBack}
      onCreate={onCreate}
      phoneBack={phoneBack}
      onClose={() => setShowWizard(false)}
    />
  );
}