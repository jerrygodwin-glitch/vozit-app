import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { theme } from '../theme';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase() || '?';
}

export default function Avatar({ name, url, size = 32 }: { name: string; url?: string | null; size?: number }) {
  if (url) {
    return <Image source={{ uri: url }} style={[styles.base, { width: size, height: size, borderRadius: size / 2 }]} />;
  }
  return (
    <View style={[styles.base, styles.fallback, { width: size, height: size, borderRadius: size / 2 }]}>
      <Text style={[styles.initials, { fontSize: size * 0.4 }]}>{initials(name)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  base: { backgroundColor: theme.colors.lightBorder },
  fallback: { alignItems: 'center', backgroundColor: theme.colors.deepBlue, justifyContent: 'center' },
  initials: { color: theme.colors.white, fontFamily: theme.fonts.bodyBold },
});
