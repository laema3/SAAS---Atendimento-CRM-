import React, { createContext, useContext, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'navy' | 'gray' | 'bronze' | 'system';
export type ResolvedTheme = 'light' | 'dark' | 'navy' | 'gray' | 'bronze';

export interface ThemeOptionMeta {
  id: ThemeMode;
  label: string;
  shortLabel: string;
  description: string;
  swatchBg: string;
  swatchCard: string;
  swatchAccent: string;
  isDarkFamily: boolean;
}

export const THEME_OPTIONS: ThemeOptionMeta[] = [
  {
    id: 'light',
    label: 'Tema Claro',
    shortLabel: 'Claro',
    description: 'Fundo branco clássico',
    swatchBg: '#F4F6F8',
    swatchCard: '#FFFFFF',
    swatchAccent: '#22C55E',
    isDarkFamily: false,
  },
  {
    id: 'dark',
    label: 'Tema Escuro',
    shortLabel: 'Escuro',
    description: 'Confortável à noite',
    swatchBg: '#0B1120',
    swatchCard: '#111827',
    swatchAccent: '#22C55E',
    isDarkFamily: true,
  },
  {
    id: 'navy',
    label: 'Azul Escuro',
    shortLabel: 'Azul Escuro',
    description: 'Azul marinho corporativo',
    swatchBg: '#07152B',
    swatchCard: '#0E213D',
    swatchAccent: '#38BDF8',
    isDarkFamily: true,
  },
  {
    id: 'gray',
    label: 'Cinza Médio',
    shortLabel: 'Cinza Médio',
    description: 'Grafite neutro sem brilho excessivo',
    swatchBg: '#3A414B',
    swatchCard: '#464E59',
    swatchAccent: '#94A3B8',
    isDarkFamily: true,
  },
  {
    id: 'bronze',
    label: 'Bronze',
    shortLabel: 'Bronze',
    description: 'Tons quentes cobre e espresso',
    swatchBg: '#1C130C',
    swatchCard: '#2A1D13',
    swatchAccent: '#D99B52',
    isDarkFamily: true,
  },
  {
    id: 'system',
    label: 'Automático',
    shortLabel: 'Automático',
    description: 'Segue o dispositivo',
    swatchBg: '#F4F6F8',
    swatchCard: '#0B1120',
    swatchAccent: '#6D28D9',
    isDarkFamily: false,
  },
];

const THEME_STORAGE_KEY = 'laema_crm_theme';
const VALID_THEME_MODES: ReadonlySet<string> = new Set([
  'light',
  'dark',
  'navy',
  'gray',
  'bronze',
  'system',
]);

interface ThemeContextValue {
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  isDarkTheme: boolean;
  setThemeMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  themeMode: 'light',
  resolvedTheme: 'light',
  isDarkTheme: false,
  setThemeMode: () => {},
  toggleTheme: () => {},
});

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readStoredThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw && VALID_THEME_MODES.has(raw)) {
      return raw as ThemeMode;
    }
  } catch {
    // Ignore storage read restrictions
  }
  return 'light';
}

const THEME_VARIANT_CLASSES = ['theme-navy', 'theme-gray', 'theme-bronze'] as const;

function applyThemeToDocument(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.remove(...THEME_VARIANT_CLASSES);

  if (resolved === 'light') {
    root.classList.remove('dark');
    root.style.colorScheme = 'light';
  } else {
    root.classList.add('dark');
    root.style.colorScheme = 'dark';
    if (resolved === 'navy') root.classList.add('theme-navy');
    if (resolved === 'gray') root.classList.add('theme-gray');
    if (resolved === 'bronze') root.classList.add('theme-bronze');
  }

  const metaThemeColorMap: Record<ResolvedTheme, string> = {
    light: '#6D28D9',
    dark: '#0B1120',
    navy: '#07152B',
    gray: '#3A414B',
    bronze: '#1C130C',
  };
  const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', metaThemeColorMap[resolved]);
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => readStoredThemeMode());
  const [systemDark, setSystemDark] = useState<boolean>(() => getSystemPrefersDark());

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  const resolvedTheme: ResolvedTheme =
    themeMode === 'system' ? (systemDark ? 'dark' : 'light') : themeMode;
  const isDarkTheme = resolvedTheme !== 'light';

  useEffect(() => {
    applyThemeToDocument(resolvedTheme);
  }, [resolvedTheme]);

  const setThemeMode = (mode: ThemeMode) => {
    setThemeModeState(mode);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage quota errors
    }
  };

  const toggleTheme = () => {
    const cycle: ThemeMode[] = ['light', 'dark', 'navy', 'gray', 'bronze'];
    const currentIdx = cycle.indexOf(resolvedTheme);
    const next = cycle[(currentIdx + 1) % cycle.length];
    setThemeMode(next);
  };

  return (
    <ThemeContext.Provider
      value={{
        themeMode,
        resolvedTheme,
        isDarkTheme,
        setThemeMode,
        toggleTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeContextValue => useContext(ThemeContext);
