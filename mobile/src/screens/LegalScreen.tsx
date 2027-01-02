import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ProfileStackParamList } from '../navigation/ProfileStack';
import { theme } from '../theme';

type Props = NativeStackScreenProps<ProfileStackParamList, 'Legal'>;

// Mirrors the website's /policies hub (src/app/policies/page.tsx) exactly --
// same documents, same order. App Store/Play Store review both require a
// privacy policy (and realistically terms) to be reachable from inside the
// app at all times, not just referenced during signup -- these open the
// live website pages in-browser rather than duplicating the text natively,
// since that's the single source of truth and avoids the two ever drifting.
const DOCS: { title: string; path: string }[] = [
  { title: 'Terms of Service', path: '/terms' },
  { title: 'Privacy Policy', path: '/privacy' },
  { title: 'Cookie Policy', path: '/policies/cookies' },
  { title: 'Reporter & Contributor Agreement', path: '/policies/contributor-agreement' },
  { title: 'Media Licensing Agreement', path: '/policies/licensing-agreement' },
  { title: 'Correction & Moderation Policy', path: '/policies/moderation' },
  { title: 'Reporter Safety', path: '/policies/safety' },
  { title: 'DMCA & Copyright Takedown Policy', path: '/policies/dmca' },
  { title: 'Law Enforcement Guidelines', path: '/policies/law-enforcement' },
  { title: 'Sanctions & Compliance', path: '/policies/ofac' },
  { title: 'Refund Policy', path: '/policies/refunds' },
  { title: 'Accessibility', path: '/policies/accessibility' },
];

export default function LegalScreen({ navigation }: Props) {
  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <Pressable style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.dark} />
        </Pressable>
        <Text style={styles.headerTitle}>Terms & Policies</Text>
        <View style={styles.backButton} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.card}>
          {DOCS.map((d, i) => (
            <View key={d.path}>
              {i > 0 && <View style={styles.divider} />}
              <Pressable style={styles.row} onPress={() => WebBrowser.openBrowserAsync(`https://www.vozit.net${d.path}`)}>
                <Text style={styles.rowText}>{d.title}</Text>
                <Ionicons name="open-outline" size={16} color={theme.colors.gray} />
              </Pressable>
            </View>
          ))}
        </View>
        <Text style={styles.footerNote}>These open the current versions on vozit.net.</Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { backgroundColor: theme.colors.bone, flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 54, paddingBottom: 10 },
  backButton: { alignItems: 'center', height: 36, justifyContent: 'center', width: 36 },
  headerTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 18 },
  scrollContent: { padding: 16, paddingBottom: 48 },
  card: { backgroundColor: theme.colors.white, borderRadius: 16, overflow: 'hidden' },
  row: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 15 },
  rowText: { color: theme.colors.dark, flex: 1, fontFamily: theme.fonts.bodyMedium, fontSize: 14 },
  divider: { backgroundColor: theme.colors.lightBorder, height: 1, marginLeft: 16 },
  footerNote: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 14, textAlign: 'center' },
});
