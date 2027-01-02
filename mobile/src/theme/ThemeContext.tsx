import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { colors as lightColors, fonts } from './index';

export type ThemeMode = 'light' | 'dark' | 'system';

const STORAGE_KEY = 'vozit_theme_mode';

type ColorPalette = { [K in keyof typeof lightColors]: string };

// Same keys as the static `colors` export in ./index.ts (which stays as-is
// -- it's still what most existing screens import directly) so a screen
// that switches to useAppTheme() doesn't need to rename anything else.
const darkColors: ColorPalette = {
  orange: lightColors.orange,
  blue: lightColors.blue,
  deepBlue: lightColors.deepBlue,
  bone: '#121214',
  white: '#1c1c1f',
  dark: '#f0f0f0',
  gray: '#a8a8ac',
  lightBorder: '#2e2e32',
  success: lightColors.success,
} as const;

type ThemeContextValue = {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  isDark: boolean;
  colors: ColorPalette;
  fonts: typeof fonts;
};

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'system',
  setMode: () => {},
  isDark: false,
  colors: lightColors,
  fonts,
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>('system');

  useEffect(() => {
    SecureStore.getItemAsync(STORAGE_KEY).then((stored) => {
      if (stored === 'light' || stored === 'dark' || stored === 'system') setModeState(stored);
    });
  }, []);

  function setMode(next: ThemeMode) {
    setModeState(next);
    SecureStore.setItemAsync(STORAGE_KEY, next).catch(() => {});
  }

  const isDark = mode === 'dark' || (mode === 'system' && systemScheme === 'dark');

  const value = useMemo<ThemeContextValue>(
    () => ({ mode, setMode, isDark, colors: isDark ? darkColors : lightColors, fonts }),
    [mode, isDark]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useAppTheme() {
  return useContext(ThemeContext);
}
