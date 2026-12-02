import React from 'react';
import { FiMonitor, FiMoon, FiSun } from 'react-icons/fi';
import { useThemePreference } from '../utils/theme';

const OPTIONS = [
  { value: 'system', Icon: FiMonitor, ar: 'النظام', en: 'System' },
  { value: 'light', Icon: FiSun, ar: 'فاتح', en: 'Light' },
  { value: 'dark', Icon: FiMoon, ar: 'داكن', en: 'Dark' },
];

// System / Light / Dark switch for the account menu and the workspace sidebar.
export default function ThemeSwitch({ lang = 'ar', className = '' }) {
  const [preference, choose] = useThemePreference();
  const ar = lang === 'ar';
  return (
    <div aria-label={ar ? 'مظهر الألوان' : 'Colour theme'} className={`theme-switch ${className}`.trim()} role="group">
      <span className="theme-switch-label">{ar ? 'المظهر' : 'Theme'}</span>
      <div className="theme-switch-options">
        {OPTIONS.map(({ value, Icon, ar: arLabel, en }) => (
          <button
            aria-pressed={preference === value}
            className={preference === value ? 'is-active' : ''}
            key={value}
            onClick={() => choose(value)}
            type="button"
          >
            <Icon aria-hidden="true" />
            <span>{ar ? arLabel : en}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
