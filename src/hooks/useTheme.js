import { useState, useEffect } from 'react';
import { SETTINGS_EVENT } from '../services/accountSync.js';

const THEME_KEY = 'epik8s-theme';

export function useTheme() {
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem(THEME_KEY) || 'dark';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  // The theme chosen in another browser arrived from the account.
  useEffect(() => {
    const take = () => setTheme(localStorage.getItem(THEME_KEY) || 'dark');
    const other = (e) => { if (e.key === THEME_KEY) take(); }; // or in another window of this browser
    window.addEventListener(SETTINGS_EVENT, take);
    window.addEventListener('storage', other);
    return () => { window.removeEventListener(SETTINGS_EVENT, take); window.removeEventListener('storage', other); };
  }, []);

  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

  return { theme, setTheme, toggleTheme };
}
