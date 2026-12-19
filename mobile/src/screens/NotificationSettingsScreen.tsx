import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ProfileStackParamList } from '../navigation/ProfileStack';
import { theme } from '../theme';
import { supabase } from '../lib/supabase';
import { authedFetch } from '../lib/api';

type Props = NativeStackScreenProps<ProfileStackParamList, 'NotificationSettings'>;

type Prefs = { payout_completed: boolean; assignment_joined: boolean };

export default function NotificationSettingsScreen({ navigation }: Props) {
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<Prefs>({ payout_completed: true, assignment_joined: true });
  const [permission, setPermission] = useState<Notifications.PermissionStatus | null>(null);
  const [registering, setRegistering] = useState(false);

  const load = useCallback(async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const uid = session?.user?.id;
      setUserId(uid ?? null);

      if (uid) {
        const { data } = await supabase
          .from('notification_preferences')
          .select('payout_completed, assignment_joined')
          .eq('user_id', uid)
          .maybeSingle();
        if (data) setPrefs({ payout_completed: data.payout_completed, assignment_joined: data.assignment_joined });
      }

      const { status } = await Notifications.getPermissionsAsync();
      setPermission(status);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function savePrefs(next: Prefs) {
    setPrefs(next);
    if (!userId) return;
    const { error } = await supabase.from('notification_preferences').upsert({ user_id: userId, ...next }, { onConflict: 'user_id' });
    if (error) Alert.alert('Could not save', 'Your preference change could not be saved. Please try again.');
  }

  async function registerDeviceToken() {
    try {
      setRegistering(true);
      let { status } = await Notifications.getPermissionsAsync();
      if (status !== 'granted') {
        const req = await Notifications.requestPermissionsAsync();
        status = req.status;
      }
      setPermission(status);
      if (status !== 'granted') {
        Alert.alert('Permission needed', 'Enable notifications for VozIt! in your device Settings to receive alerts.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: () => Linking.openSettings() },
        ]);
        return;
      }

      const { data } = await Notifications.getDevicePushTokenAsync();
      const token = typeof data === 'string' ? data : (data as any)?.data ?? String(data);
      const platform = Platform.OS === 'ios' ? 'ios' : 'android';
      const res = await authedFetch('/api/notifications/register-token', {
        method: 'POST',
        body: JSON.stringify({ platform, token }),
      });
      if (!res.ok) throw new Error('register failed');
    } catch {
      Alert.alert('Could not enable', 'Something went wrong enabling push notifications. Please try again.');
    } finally {
      setRegistering(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.centerWrap}>
        <ActivityIndicator color={theme.colors.orange} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.scrollContent}>
      <View style={styles.header}>
        <Pressable style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.dark} />
        </Pressable>
        <Text style={styles.headerTitle}>Notification Preferences</Text>
        <View style={styles.backButton} />
      </View>

      <View style={styles.card}>
        <View style={styles.pushRow}>
          <View style={styles.pushTextWrap}>
            <Text style={styles.rowLabel}>Push Notifications</Text>
            <Text style={styles.rowSub}>
              {permission === 'granted' ? 'Enabled on this device' : permission === 'denied' ? 'Disabled on this device' : 'Not yet enabled'}
            </Text>
          </View>
          {permission !== 'granted' && (
            <Pressable style={styles.enableButton} onPress={registerDeviceToken} disabled={registering}>
              {registering ? <ActivityIndicator color={theme.colors.white} size="small" /> : <Text style={styles.enableButtonText}>Enable</Text>}
            </Pressable>
          )}
          {permission === 'granted' && <Ionicons name="checkmark-circle" size={22} color={theme.colors.success} />}
        </View>
      </View>

      <Text style={styles.sectionLabel}>Alert me about</Text>
      <View style={styles.card}>
        <View style={styles.toggleRow}>
          <View style={styles.toggleTextWrap}>
            <Text style={styles.rowLabel}>Payout received</Text>
            <Text style={styles.rowSub}>When a payout to your account completes</Text>
          </View>
          <Switch
            value={prefs.payout_completed}
            onValueChange={(v) => savePrefs({ ...prefs, payout_completed: v })}
            trackColor={{ true: theme.colors.orange, false: theme.colors.lightBorder }}
          />
        </View>
        <View style={styles.rowDivider} />
        <View style={styles.toggleRow}>
          <View style={styles.toggleTextWrap}>
            <Text style={styles.rowLabel}>Someone joined your assignment</Text>
            <Text style={styles.rowSub}>When another reporter joins an assignment you created</Text>
          </View>
          <Switch
            value={prefs.assignment_joined}
            onValueChange={(v) => savePrefs({ ...prefs, assignment_joined: v })}
            trackColor={{ true: theme.colors.orange, false: theme.colors.lightBorder }}
          />
        </View>
        <View style={styles.rowDivider} />
        <View style={styles.toggleRow}>
          <View style={styles.toggleTextWrap}>
            <Text style={styles.rowLabel}>Account warnings</Text>
            <Text style={styles.rowSub}>Moderation notices about your account -- always on</Text>
          </View>
          <Switch value disabled trackColor={{ true: theme.colors.orange, false: theme.colors.lightBorder }} />
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { backgroundColor: theme.colors.bone, flex: 1 },
  centerWrap: { alignItems: 'center', backgroundColor: theme.colors.bone, flex: 1, justifyContent: 'center' },
  scrollContent: { padding: 16, paddingBottom: 40, paddingTop: 54 },

  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 18 },
  backButton: { alignItems: 'center', height: 36, justifyContent: 'center', width: 36 },
  headerTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 18 },

  card: {
    backgroundColor: theme.colors.white,
    borderRadius: 16,
    marginBottom: 18,
    overflow: 'hidden',
    paddingHorizontal: 16,
  },

  pushRow: { alignItems: 'center', flexDirection: 'row', gap: 10, paddingVertical: 16 },
  pushTextWrap: { flex: 1 },
  enableButton: { backgroundColor: theme.colors.orange, borderRadius: 10, minWidth: 72, paddingHorizontal: 14, paddingVertical: 8 },
  enableButtonText: { color: theme.colors.white, fontFamily: theme.fonts.bodySemiBold, fontSize: 13, textAlign: 'center' },

  sectionLabel: { color: theme.colors.gray, fontFamily: theme.fonts.bodySemiBold, fontSize: 12, marginBottom: 8, marginLeft: 4, textTransform: 'uppercase' },
  toggleRow: { alignItems: 'center', flexDirection: 'row', gap: 10, paddingVertical: 15 },
  toggleTextWrap: { flex: 1 },
  rowLabel: { color: theme.colors.dark, fontFamily: theme.fonts.bodyMedium, fontSize: 14 },
  rowSub: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, marginTop: 2 },
  rowDivider: { backgroundColor: theme.colors.lightBorder, height: 1 },
});
