import React, { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as SplashScreenNative from 'expo-splash-screen';
import {
  useFonts,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import { SpaceGrotesk_600SemiBold, SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk';
import { AuthProvider, useAuth } from './src/contexts/AuthContext';
import { ThemeProvider, useAppTheme } from './src/theme/ThemeContext';
import RootNavigator from './src/navigation/RootNavigator';
import SplashScreen from './src/screens/SplashScreen';
import { registerForPushNotifications, attachNotificationResponseListener, clearBadge } from './src/services/NotificationService';
import { useOfflineUploadPrompt } from './src/hooks/useOfflineUploadPrompt';

SplashScreenNative.preventAutoHideAsync().catch(() => {});

// expo-splash-screen can only show the static image from app.json — it can't
// render the pulsing-dot loader from the mockup. So the native splash is
// handed off to this component as soon as JS mounts, and this stays up until
// fonts are loaded AND AuthContext has resolved whether a session exists.
function Gate({ fontsReady }: { fontsReady: boolean }) {
  const { initializing, session } = useAuth();
  const { isDark } = useAppTheme();
  const didRegisterPush = useRef(false);
  useOfflineUploadPrompt();

  // Registers on first app launch after login/registration (session goes
  // from null to set), and again on any later cold start with a session --
  // a reinstall or OS-level permission reset can produce a new native
  // token, so this isn't purely a one-time "first launch" thing.
  useEffect(() => {
    if (session && !didRegisterPush.current) {
      didRegisterPush.current = true;
      registerForPushNotifications();
    }
    if (!session) didRegisterPush.current = false;
  }, [session]);

  useEffect(() => {
    const unsubscribeTap = attachNotificationResponseListener();
    clearBadge();
    const appStateSub = AppState.addEventListener('change', (next) => {
      if (next === 'active') clearBadge();
    });
    return () => {
      unsubscribeTap();
      appStateSub.remove();
    };
  }, []);

  if (!fontsReady || initializing) return <SplashScreen />;

  return (
    <>
      <RootNavigator />
      <StatusBar style={isDark ? 'light' : 'dark'} />
    </>
  );
}

export default function App() {
  const [fontsReady] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    SpaceGrotesk_600SemiBold,
    SpaceGrotesk_700Bold,
  });

  useEffect(() => {
    SplashScreenNative.hideAsync().catch(() => {});
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <AuthProvider>
            <Gate fontsReady={fontsReady} />
          </AuthProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
