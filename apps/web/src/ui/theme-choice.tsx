import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { setTheme, themePreference, type Theme } from "../lib/theme.ts";

const THEMES: { value: Theme | "system"; label: string; icon: LucideIcon }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

/** Light, dark or the device's own setting, kept on this device. */
export function ThemeChoice({ className = "" }: { className?: string }): ReactNode {
  const [choice, setChoice] = useState(themePreference);
  return (
    <div className={`segmented ${className}`} role="radiogroup" aria-label="Theme">
      {THEMES.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={choice === value}
          onClick={() => {
            setTheme(value);
            setChoice(value);
          }}
        >
          <Icon className="i" aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );
}
