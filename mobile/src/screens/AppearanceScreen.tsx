import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ProfileStackParamList } from '../navigation/ProfileStack';
import { useAppTheme, ThemeMode } from '../theme/ThemeContext';

type Props = NativeStackScreenProps<ProfileStackParamList, 'Appearance'>;

const OPTIONS: { key: ThemeMode; label: string; icon: keyof typeof Ionicons.glyphMap; desc: string }[] = [
  { key: 'light', label: 'Light', icon: 'sunny-outline', desc: 'Always use the light theme' },
  { key: 'dark', label: 'Dark', icon: 'moon-outline', desc: 'Always use the dark theme' },
  { key: 'system', label: 'System', icon: 'phone-portrait-outline', desc: "Match this device's setting" },
];

export default function AppearanceScreen({ navigation }: Props) {
  const { mode, setMode, colors, fonts } = useAppTheme();
  const styles = makeStyles(colors, fonts);

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <Pressable style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={24} color={colors.dark} />
        </Pressable>
        <Text style={styles.headerTitle}>Appearance</Text>
        <View style={styles.backButton} />
      </View>

      <View style={styles.content}>
        <View style={styles.card}>
          {OPTIONS.map((opt, i) => (
            <View key={opt.key}>
              {i > 0 && <View style={styles.divider} />}
              <Pressable style={styles.row} onPress={() => setMode(opt.key)}>
                <Ionicons name={opt.icon} size={20} color={colors.dark} />
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowText}>{opt.label}</Text>
                  <Text style={styles.rowSub}>{opt.desc}</Text>
                </View>
                {mode === opt.key && <Ionicons name="checkmark-circle" size={22} color={colors.orange} />}
              </Pressable>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

function makeStyles(colors: any, fonts: any) {
  return StyleSheet.create({
    flex: { backgroundColor: colors.bone, flex: 1 },
    content: { padding: 16 },

    header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 54, paddingBottom: 10 },
    backButton: { alignItems: 'center', height: 36, justifyContent: 'center', width: 36 },
    headerTitle: { color: colors.dark, fontFamily: fonts.heading, fontSize: 18 },

    card: { backgroundColor: colors.white, borderRadius: 16, overflow: 'hidden' },
    divider: { backgroundColor: colors.lightBorder, height: 1, marginLeft: 48 },

    row: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
    rowTextWrap: { flex: 1 },
    rowText: { color: colors.dark, fontFamily: fonts.bodyMedium, fontSize: 14 },
    rowSub: { color: colors.gray, fontFamily: fonts.body, fontSize: 11, marginTop: 2 },
  });
}
