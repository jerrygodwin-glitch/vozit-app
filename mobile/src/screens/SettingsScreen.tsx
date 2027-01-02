import React from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import Constants from 'expo-constants';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ProfileStackParamList } from '../navigation/ProfileStack';
import { useAppTheme } from '../theme/ThemeContext';
import { useAuth } from '../contexts/AuthContext';

type Props = NativeStackScreenProps<ProfileStackParamList, 'Settings'>;

const APP_VERSION = Constants.expoConfig?.version || '1.0.0';

export default function SettingsScreen({ navigation }: Props) {
  const { colors, fonts } = useAppTheme();
  const { signOut, signOutEverywhere } = useAuth();

  const timeZone = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return '';
    }
  })();

  function confirmSignOut() {
    Alert.alert('Sign out?', 'You can sign back in anytime on this device.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: () => signOut() },
    ]);
  }

  function confirmSignOutEverywhere() {
    Alert.alert(
      'Log out from every device?',
      "This ends your session on this phone and every other device you're signed into. You'll need to log back in everywhere.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Log Out Everywhere', style: 'destructive', onPress: () => signOutEverywhere() },
      ]
    );
  }

  const styles = makeStyles(colors, fonts);

  function Row({ icon, label, onPress, sub, value, destructive }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; sub?: string; value?: string; destructive?: boolean }) {
    return (
      <Pressable style={styles.row} onPress={onPress}>
        <Ionicons name={icon} size={20} color={destructive ? '#DC2626' : colors.dark} />
        <View style={styles.rowTextWrap}>
          <Text style={[styles.rowText, destructive && styles.destructiveText]}>{label}</Text>
          {!!sub && <Text style={styles.rowSub}>{sub}</Text>}
        </View>
        {value ? <Text style={styles.rowValue}>{value}</Text> : <Ionicons name="chevron-forward" size={18} color={colors.gray} />}
      </Pressable>
    );
  }

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <Pressable style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={24} color={colors.dark} />
        </Pressable>
        <Text style={styles.headerTitle}>Settings</Text>
        <View style={styles.backButton} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <Text style={styles.sectionLabel}>Profile</Text>
        <View style={styles.card}>
          <Row icon="person-circle-outline" label="Name & photo" onPress={() => navigation.navigate('EditProfile')} />
        </View>

        <Text style={styles.sectionLabel}>Preferences</Text>
        <View style={styles.card}>
          <Row icon="notifications-outline" label="Notifications" onPress={() => navigation.navigate('NotificationSettings')} />
          <View style={styles.divider} />
          <Row icon="contrast-outline" label="Appearance" onPress={() => navigation.navigate('Appearance')} />
          <View style={styles.divider} />
          <View style={styles.row}>
            <Ionicons name="globe-outline" size={20} color={colors.dark} />
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowText}>Time zone</Text>
              <Text style={styles.rowSub}>Detected from this device, not editable</Text>
            </View>
            <Text style={styles.rowValue}>{timeZone}</Text>
          </View>
        </View>

        <Text style={styles.sectionLabel}>Account</Text>
        <View style={styles.card}>
          <Row icon="mail-outline" label="Change email" onPress={() => navigation.navigate('ChangeEmail')} />
          <View style={styles.divider} />
          <Row icon="lock-closed-outline" label="Change password" onPress={() => navigation.navigate('ChangePassword')} />
          <View style={styles.divider} />
          <Row icon="shield-checkmark-outline" label="Data & privacy" sub="Download your data, delete your account" onPress={() => navigation.navigate('DataPrivacy')} />
          <View style={styles.divider} />
          <Row icon="document-outline" label="Terms & policies" onPress={() => navigation.navigate('Legal')} />
          <View style={styles.divider} />
          <Row icon="phone-portrait-outline" label="Log out from every device" onPress={confirmSignOutEverywhere} />
          <View style={styles.divider} />
          <Row icon="log-out-outline" label="Sign out" onPress={confirmSignOut} destructive />
          <View style={styles.divider} />
          <Row icon="chatbubble-ellipses-outline" label="Contact support" onPress={() => WebBrowser.openBrowserAsync('https://www.vozit.net/contact')} />
          <View style={styles.divider} />
          <View style={styles.row}>
            <Ionicons name="information-circle-outline" size={20} color={colors.dark} />
            <Text style={styles.rowText}>App version</Text>
            <Text style={styles.rowValue}>{APP_VERSION}</Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function makeStyles(colors: any, fonts: any) {
  return StyleSheet.create({
    flex: { backgroundColor: colors.bone, flex: 1 },
    scrollContent: { padding: 16, paddingBottom: 48 },

    header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 54, paddingBottom: 10 },
    backButton: { alignItems: 'center', height: 36, justifyContent: 'center', width: 36 },
    headerTitle: { color: colors.dark, fontFamily: fonts.heading, fontSize: 18 },

    sectionLabel: { color: colors.gray, fontFamily: fonts.bodySemiBold, fontSize: 12, marginBottom: 8, marginTop: 18, marginLeft: 4, textTransform: 'uppercase' },
    card: { backgroundColor: colors.white, borderRadius: 16, overflow: 'hidden' },
    divider: { backgroundColor: colors.lightBorder, height: 1, marginLeft: 48 },

    row: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
    rowTextWrap: { flex: 1 },
    rowText: { color: colors.dark, fontFamily: fonts.bodyMedium, fontSize: 14 },
    rowSub: { color: colors.gray, fontFamily: fonts.body, fontSize: 11, marginTop: 2 },
    rowValue: { color: colors.gray, fontFamily: fonts.body, fontSize: 13 },
    destructiveText: { color: '#DC2626' },
  });
}
