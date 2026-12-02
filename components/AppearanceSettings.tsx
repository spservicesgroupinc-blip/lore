import { useId, useSyncExternalStore } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { getAppearance, setAppearance, subscribeToAppearance } from '../services/appearance';

const choices = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
] as const;

export function AppearanceSettings() {
  const group = useId();
  const selected = useSyncExternalStore(subscribeToAppearance, getAppearance);

  return (
    <fieldset className="library-appearance">
      <legend>Appearance</legend>
      <div>
        {choices.map(({ value, label, icon: Icon }) => (
          <label key={value}>
            <input type="radio" className="sr-only" name={group} checked={selected === value} onChange={() => setAppearance(value)} />
            <Icon size={17} aria-hidden="true" />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
