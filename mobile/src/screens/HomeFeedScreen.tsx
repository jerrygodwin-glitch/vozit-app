import React from 'react';
import { SafeAreaView, StyleSheet, Text } from 'react-native';
import { theme } from '../theme';

export default function HomeFeedScreen() {
  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.label}>Home Feed</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', backgroundColor: theme.colors.bone, flex: 1, justifyContent: 'center' },
  label: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 20 },
});
