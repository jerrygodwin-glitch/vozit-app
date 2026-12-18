import React from 'react';
import { Pressable, SafeAreaView, StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { HomeStackParamList } from '../navigation/HomeStack';
import { theme } from '../theme';

type Props = NativeStackScreenProps<HomeStackParamList, 'ReportDetail'>;

// Placeholder per this prompt's own scope — the real player/5-W's layout
// comes in a later prompt.
export default function ReportDetailScreen({ route, navigation }: Props) {
  return (
    <SafeAreaView style={styles.container}>
      <Pressable onPress={() => navigation.goBack()} style={styles.back}>
        <Ionicons name="chevron-back" size={22} color={theme.colors.dark} />
      </Pressable>
      <Text style={styles.label}>Report Detail</Text>
      <Text style={styles.id}>{route.params.reportId}</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', backgroundColor: theme.colors.bone, flex: 1, justifyContent: 'center' },
  back: { left: 16, position: 'absolute', top: 16 },
  label: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 20 },
  id: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, marginTop: 6 },
});
