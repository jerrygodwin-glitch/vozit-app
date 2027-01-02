import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Sharing from 'expo-sharing';
import { Directory, File, Paths } from 'expo-file-system';
import { Linking } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ProfileStackParamList } from '../navigation/ProfileStack';
import { theme } from '../theme';
import { supabase } from '../lib/supabase';
import { authedFetch } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';

type Props = NativeStackScreenProps<ProfileStackParamList, 'DataPrivacy'>;

type ConsentRow = {
  id: string;
  report_id: string;
  consent_timestamp: string;
  revoked_at: string | null;
  general_consent: boolean;
  advertising_consent: boolean;
  reportTitle: string;
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function DataPrivacyScreen({ navigation }: Props) {
  const { signOut } = useAuth();
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [consents, setConsents] = useState<ConsentRow[]>([]);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const uid = session?.user?.id;
      if (!uid) return;
      setUserId(uid);

      const { data: userRow } = await supabase.from('users').select('username').eq('id', uid).single();
      setUsername(userRow?.username || '');

      const { data: rows } = await supabase
        .from('telemetry_consent')
        .select('id, report_id, consent_timestamp, revoked_at, general_consent, advertising_consent')
        .eq('user_id', uid)
        .order('consent_timestamp', { ascending: false });

      const list = rows || [];
      if (list.length) {
        const { data: reportRows } = await supabase
          .from('reports')
          .select('id, title')
          .in('id', list.map((r) => r.report_id));
        const titleById = new Map((reportRows || []).map((r) => [r.id, r.title || 'Untitled report']));
        setConsents(list.map((r) => ({ ...r, reportTitle: titleById.get(r.report_id) || 'Untitled report' })));
      } else {
        setConsents([]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function viewTelemetryData(row: ConsentRow) {
    if (!userId) return;
    try {
      const path = `${userId}/${row.report_id}.json`;
      const { data, error } = await supabase.storage.from('telemetry-raw').createSignedUrl(path, 60);
      if (error || !data?.signedUrl) throw new Error('not found');
      await Linking.openURL(data.signedUrl);
    } catch {
      Alert.alert('Not available', 'That telemetry file could not be found.');
    }
  }

  async function revokeConsent(row: ConsentRow) {
    Alert.alert('Revoke access?', `This marks your telemetry data for "${row.reportTitle}" as revoked. It won't be used for any future data licensing.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Revoke',
        style: 'destructive',
        onPress: async () => {
          setRevokingId(row.id);
          const { error } = await supabase.from('telemetry_consent').update({ revoked_at: new Date().toISOString() }).eq('id', row.id);
          setRevokingId(null);
          if (error) {
            Alert.alert('Could not revoke', 'Please try again.');
          } else {
            setConsents((prev) => prev.map((c) => (c.id === row.id ? { ...c, revoked_at: new Date().toISOString() } : c)));
          }
        },
      },
    ]);
  }

  async function downloadMyData() {
    if (!userId) return;
    setExporting(true);
    try {
      const [reportsRes, earningsRes, licensesRes, telemetryRes, payoutsJson] = await Promise.all([
        supabase.from('reports').select('id, title, status, created_at').eq('user_id', userId),
        supabase.from('earnings').select('id, amount, source, report_id, created_at').eq('user_id', userId),
        supabase.from('licenses').select('report_id, price, status, licensee_org, created_at').eq('reporter_id', userId),
        supabase
          .from('telemetry_consent')
          .select('report_id, consent_timestamp, revoked_at, general_consent, advertising_consent')
          .eq('user_id', userId),
        authedFetch('/api/payouts').then((r) => r.json()).catch(() => ({ payouts: [] })),
      ]);

      const exportData = {
        exported_at: new Date().toISOString(),
        reports: reportsRes.data || [],
        earnings: earningsRes.data || [],
        licenses: licensesRes.data || [],
        telemetry_consent: telemetryRes.data || [],
        payouts: payoutsJson.payouts || [],
      };

      const dir = new Directory(Paths.cache, 'vozit-export');
      if (!dir.exists) dir.create({ intermediates: true });
      const file = new File(dir, `vozit-data-${Date.now()}.json`);
      file.write(JSON.stringify(exportData, null, 2));

      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: 'Your VozIt! data' });
      } else {
        Alert.alert('Export ready', `Saved to ${file.uri}`);
      }
    } catch {
      Alert.alert('Could not export', 'Something went wrong preparing your data. Please try again.');
    } finally {
      setExporting(false);
    }
  }

  async function confirmDeleteAccount() {
    if (deleteConfirmText.trim() !== username) {
      Alert.alert('Username does not match', 'Type your username exactly to confirm.');
      return;
    }
    if (!deletePassword) {
      Alert.alert('Password required', 'Enter your password to confirm.');
      return;
    }
    setDeleting(true);
    try {
      const res = await authedFetch('/api/account/delete', {
        method: 'POST',
        body: JSON.stringify({ username: deleteConfirmText.trim(), password: deletePassword }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not delete your account.');
      setDeleteModalOpen(false);
      await signOut();
    } catch (e: any) {
      Alert.alert('Could not delete account', e.message || 'Please try again.');
    } finally {
      setDeleting(false);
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
    <View style={styles.flex}>
      <View style={styles.header}>
        <Pressable style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.dark} />
        </Pressable>
        <Text style={styles.headerTitle}>Data & Privacy</Text>
        <View style={styles.backButton} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Telemetry & Sensor Data</Text>
          <Text style={styles.cardText}>
            When you record a live report, you can separately choose to share your device's sensor data (for AI training, weather, and research) and/or
            your anonymized, coarsened location data (for advertising, retail, and real estate insights). Each choice is made per recording -- neither is
            a single account-wide setting, and you don't need one to give the other. Below is a history of reports where you shared either, and you can
            revoke access at any time.
          </Text>
        </View>

        <Text style={styles.sectionLabel}>Consent History</Text>
        <View style={styles.card}>
          {consents.length === 0 ? (
            <Text style={styles.emptyText}>You haven't shared telemetry data with any reports yet.</Text>
          ) : (
            consents.map((c, i) => (
              <View key={c.id}>
                {i > 0 && <View style={styles.rowDivider} />}
                <View style={styles.consentRow}>
                  <View style={styles.consentTextWrap}>
                    <Text style={styles.consentTitle} numberOfLines={1}>
                      {c.reportTitle}
                    </Text>
                    <Text style={styles.consentDate}>
                      Shared {formatDate(c.consent_timestamp)}
                      {c.revoked_at ? ` · Revoked ${formatDate(c.revoked_at)}` : ''}
                    </Text>
                    {!c.revoked_at && (
                      <Text style={styles.consentTags}>
                        {[c.general_consent && 'Sensor data (AI, weather, research)', c.advertising_consent && 'Location insights (advertising)']
                          .filter(Boolean)
                          .join('  ·  ')}
                      </Text>
                    )}
                  </View>
                  {!c.revoked_at && (
                    <View style={styles.consentActions}>
                      <Pressable style={styles.linkButton} onPress={() => viewTelemetryData(c)}>
                        <Text style={styles.linkButtonText}>View</Text>
                      </Pressable>
                      <Pressable style={styles.linkButton} onPress={() => revokeConsent(c)} disabled={revokingId === c.id}>
                        {revokingId === c.id ? (
                          <ActivityIndicator size="small" color="#DC2626" />
                        ) : (
                          <Text style={[styles.linkButtonText, styles.revokeText]}>Revoke</Text>
                        )}
                      </Pressable>
                    </View>
                  )}
                </View>
              </View>
            ))
          )}
        </View>

        <Text style={styles.sectionLabel}>Your Data</Text>
        <View style={styles.card}>
          <Pressable style={styles.actionRow} onPress={downloadMyData} disabled={exporting}>
            <Ionicons name="download-outline" size={20} color={theme.colors.dark} />
            <Text style={styles.actionRowText}>Download my data</Text>
            {exporting ? <ActivityIndicator color={theme.colors.orange} size="small" /> : <Ionicons name="chevron-forward" size={18} color={theme.colors.gray} />}
          </Pressable>
          <View style={styles.rowDivider} />
          <Pressable style={styles.actionRow} onPress={() => setDeleteModalOpen(true)}>
            <Ionicons name="trash-outline" size={20} color="#DC2626" />
            <Text style={[styles.actionRowText, styles.deleteText]}>Delete my account</Text>
          </Pressable>
        </View>
      </ScrollView>

      <Modal visible={deleteModalOpen} transparent animationType="fade" onRequestClose={() => setDeleteModalOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Delete your account?</Text>
            <Text style={styles.modalText}>
              This can't be undone after 30 days. Type your username <Text style={styles.modalUsername}>{username}</Text> to confirm.
            </Text>
            <TextInput
              style={styles.modalInput}
              value={deleteConfirmText}
              onChangeText={setDeleteConfirmText}
              placeholder="Username"
              placeholderTextColor={theme.colors.gray}
              autoCapitalize="none"
            />
            <TextInput
              style={styles.modalInput}
              value={deletePassword}
              onChangeText={setDeletePassword}
              placeholder="Password"
              placeholderTextColor={theme.colors.gray}
              secureTextEntry
            />
            <View style={styles.modalButtons}>
              <Pressable style={styles.modalCancelButton} onPress={() => { setDeleteModalOpen(false); setDeletePassword(''); }}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable style={styles.modalDeleteButton} onPress={confirmDeleteAccount} disabled={deleting || !deletePassword}>
                {deleting ? <ActivityIndicator color={theme.colors.white} size="small" /> : <Text style={styles.modalDeleteText}>Delete</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { backgroundColor: theme.colors.bone, flex: 1 },
  centerWrap: { alignItems: 'center', backgroundColor: theme.colors.bone, flex: 1, justifyContent: 'center' },
  scrollContent: { padding: 16, paddingBottom: 48 },

  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 54, paddingBottom: 10 },
  backButton: { alignItems: 'center', height: 36, justifyContent: 'center', width: 36 },
  headerTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 18 },

  card: { backgroundColor: theme.colors.white, borderRadius: 16, marginBottom: 18, padding: 16 },
  cardTitle: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 14, marginBottom: 8 },
  cardText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, lineHeight: 18 },

  sectionLabel: { color: theme.colors.gray, fontFamily: theme.fonts.bodySemiBold, fontSize: 12, marginBottom: 8, marginLeft: 4, textTransform: 'uppercase' },
  emptyText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13 },

  consentRow: { alignItems: 'center', flexDirection: 'row', gap: 10, paddingVertical: 10 },
  consentTextWrap: { flex: 1 },
  consentTitle: { color: theme.colors.dark, fontFamily: theme.fonts.bodyMedium, fontSize: 13 },
  consentDate: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 2 },
  consentTags: { color: theme.colors.orange, fontFamily: theme.fonts.bodyMedium, fontSize: 10, marginTop: 3 },
  consentActions: { flexDirection: 'row', gap: 14 },
  linkButton: { paddingVertical: 4 },
  linkButtonText: { color: theme.colors.blue, fontFamily: theme.fonts.bodySemiBold, fontSize: 12 },
  revokeText: { color: '#DC2626' },
  rowDivider: { backgroundColor: theme.colors.lightBorder, height: 1, marginVertical: 2 },

  actionRow: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingVertical: 12 },
  actionRowText: { color: theme.colors.dark, flex: 1, fontFamily: theme.fonts.bodyMedium, fontSize: 14 },
  deleteText: { color: '#DC2626' },

  modalOverlay: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.5)', flex: 1, justifyContent: 'center', padding: 24 },
  modalCard: { backgroundColor: theme.colors.white, borderRadius: 16, padding: 20, width: '100%' },
  modalTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 17 },
  modalText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13, lineHeight: 18, marginTop: 8 },
  modalUsername: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold },
  modalInput: {
    backgroundColor: theme.colors.bone,
    borderRadius: 10,
    color: theme.colors.dark,
    fontFamily: theme.fonts.body,
    fontSize: 14,
    marginTop: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  modalButtons: { flexDirection: 'row', gap: 10, marginTop: 18 },
  modalCancelButton: { alignItems: 'center', backgroundColor: theme.colors.bone, borderRadius: 10, flex: 1, paddingVertical: 12 },
  modalCancelText: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 14 },
  modalDeleteButton: { alignItems: 'center', backgroundColor: '#DC2626', borderRadius: 10, flex: 1, paddingVertical: 12 },
  modalDeleteText: { color: theme.colors.white, fontFamily: theme.fonts.bodySemiBold, fontSize: 14 },
});
