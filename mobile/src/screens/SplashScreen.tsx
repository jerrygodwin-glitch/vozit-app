import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Image, StyleSheet, Text, View } from 'react-native';
import { theme } from '../theme';

// Shown while fonts load and AuthContext resolves whether a session already
// exists (see App.tsx) — mirrors the "Splash / Load Screen" artboard in the
// Mobile App Screens mockup: logo, italic tagline, three pulsing dots.
export default function SplashScreen() {
  const [reduceMotion, setReduceMotion] = useState(false);
  const dots = useRef([new Animated.Value(0.3), new Animated.Value(0.3), new Animated.Value(0.3)]).current;

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => {});
  }, []);

  useEffect(() => {
    if (reduceMotion) return;
    const loops = dots.map((dot, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 200),
          Animated.timing(dot, { toValue: 1, duration: 450, useNativeDriver: true }),
          Animated.timing(dot, { toValue: 0.3, duration: 450, useNativeDriver: true }),
          Animated.delay((2 - i) * 200),
        ])
      )
    );
    loops.forEach((loop) => loop.start());
    return () => loops.forEach((loop) => loop.stop());
  }, [reduceMotion, dots]);

  return (
    <View style={styles.container}>
      <Image source={require('../../assets/logo.png')} style={styles.logo} />
      <Text style={styles.tagline}>I was there...</Text>
      <View style={styles.dotsRow}>
        {dots.map((dot, i) => (
          <Animated.View key={i} style={[styles.dot, { opacity: dot }]} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', backgroundColor: theme.colors.bone, flex: 1, justifyContent: 'center' },
  logo: {
    borderRadius: 38,
    height: 168,
    marginBottom: 20,
    shadowColor: theme.colors.orange,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    width: 168,
  },
  tagline: { color: theme.colors.orange, fontFamily: theme.fonts.body, fontSize: 20, fontStyle: 'italic', marginBottom: 28 },
  dotsRow: { flexDirection: 'row', gap: 8 },
  dot: { backgroundColor: theme.colors.orange, borderRadius: 4, height: 8, width: 8 },
});
