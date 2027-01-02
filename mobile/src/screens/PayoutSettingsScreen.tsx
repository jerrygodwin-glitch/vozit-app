import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { EarningsStackParamList } from '../navigation/EarningsStack';
import { theme } from '../theme';
import { authedFetch } from '../lib/api';

type Props = NativeStackScreenProps<EarningsStackParamList, 'PayoutSettings'>;

type AvailableProvider = {
  id: string;
  name: string;
  icon: string;
  description: string;
  minPayout: number;
  methods: string[];
  regions: string[];
};

export default function PayoutSettingsScreen({ navigation }: Props) {
  const [loading, setLoading] = useState(true);
  const [connectedProvider, setConnectedProvider] = useState<string | null>(null);
  const [providers, setProviders] = useState<AvailableProvider[]>([]);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [formProvider, setFormProvider] = useState<AvailableProvider | null>(null);
  const [formValue, setFormValue] = useState('');
  const [savingForm, setSavingForm] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await authedFetch('/api/payouts');
      const data = await res.json();
      // A failed request (expired session, server error) still parses as
      // JSON -- without this check it silently rendered as "no providers"
      // instead of surfacing that the load actually failed.
      if (!res.ok) throw new Error(data?.error || 'Could not load your payout settings.');
      setConnectedProvider(data.provider || null);
      setProviders(data.availableProviders || []);
    } catch (e: any) {
      Alert.alert('Could not load', e?.message || 'Could not load your payout settings. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function connectStripe() {
    setConnectingId('stripe');
    try {
      const res = await authedFetch('/api/payouts', { method: 'POST', body: JSON.stringify({ action: 'connect', provider: 'stripe' }) });
      const data = await res.json();
      if (!res.ok || !data.onboarding_url) throw new Error(data.error || 'Could not start Stripe setup.');
      await WebBrowser.openBrowserAsync(data.onboarding_url);
      // The onboarding flow finishes on vozit.net, not back inside the app --
      // refresh so a completed setup shows as connected once the reporter
      // closes the browser and comes back.
      await load();
    } catch (e: any) {
      Alert.alert('Could not connect Stripe', e?.message || 'Please try again.');
    } finally {
      setConnectingId(null);
    }
  }

  async function saveGenericProvider() {
    if (!formProvider || !formValue.trim()) return;
    setSavingForm(true);
    try {
      const res = await authedFetch('/api/payouts', {
        method: 'POST',
        body: JSON.stringify({
          action: 'connect',
          provider: formProvider.id,
          // Mirrors the website's own connect form -- one field, used as
          // whichever of these three the provider actually needs server-side.
          account_details: { account_id: formValue.trim(), email: formValue.trim(), wallet_address: formValue.trim() },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save that provider.');
      setFormProvider(null);
      setFormValue('');
      await load();
    } catch (e: any) {
      Alert.alert('Could not connect', e?.message || 'Please try again.');
    } finally {
      setSavingForm(false);
    }
  }

  function handleConnect(p: AvailableProvider) {
    if (p.id === 'stripe') connectStripe();
    else {
      setFormValue('');
      setFormProvider(p);
    }
  }

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <Pressable onPress={() => navigation.goBack()} style={styles.backButton} hitSlop={10}>
          <Ionicons name="chevron-back" size={22} color={theme.colors.dark} />
        </Pressable>
        <Text style={styles.headerTitle}>Payout Settings</Text>
        <View style={{ width: 22 }} />
      </View>

      {loading ? (
        <View style={styles.centerWrap}>
          <ActivityIndicator color={theme.colors.orange} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <Text style={styles.sectionNote}>
            VozIt pays out through one provider at a time. Connecting a different one replaces your current connection.
          </Text>
          {providers.map((p) => {
            const isConnected = connectedProvider === p.id;
            return (
              <View key={p.id} style={styles.providerCard}>
                <Text style={styles.providerIcon}>{p.icon}</Text>
                <View style={styles.providerInfo}>
                  <View style={styles.providerNameRow}>
                    <Text style={styles.providerName}>{p.name}</Text>
                    {isConnected && (
                      <View style={styles.connectedBadge}>
                        <Text style={styles.connectedBadgeText}>Connected</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.providerDescription}>{p.description}</Text>
                  <Text style={styles.providerMin}>Minimum payout: ${p.minPayout}</Text>
                </View>
                {!isConnected && (
                  <Pressable
                    style={styles.connectButton}
                    onPress={() => handleConnect(p)}
                    disabled={connectingId === p.id}
                  >
                    <Text style={styles.connectButtonText}>{connectingId === p.id ? '…' : 'Connect'}</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </ScrollView>
      )}

      <Modal visible={!!formProvider} transparent animationType="fade" onRequestClose={() => setFormProvider(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Connect {formProvider?.name}</Text>
            <Text style={styles.modalSubtitle}>Enter your account email, ID, or wallet address for this provider.</Text>
            <TextInput
              style={styles.modalInput}
              value={formValue}
              onChangeText={setFormValue}
              placeholder="Account email / ID / wallet address"
              placeholderTextColor={theme.colors.gray}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <View style={styles.modalButtonRow}>
              <Pressable style={styles.modalCancelButton} onPress={() => setFormProvider(null)}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable style={styles.modalSaveButton} onPress={saveGenericProvider} disabled={savingForm || !formValue.trim()}>
                <Text style={styles.modalSaveText}>{savingForm ? '…' : 'Save'}</Text>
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
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 54, paddingBottom: 14 },
  backButton: {},
  headerTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 17 },
  centerWrap: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  scrollContent: { padding: 16, paddingBottom: 40 },
  sectionNote: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, marginBottom: 14 },
  providerCard: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    borderColor: theme.colors.lightBorder,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    marginBottom: 10,
    padding: 14,
  },
  providerIcon: { fontSize: 26 },
  providerInfo: { flex: 1 },
  providerNameRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  providerName: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 14 },
  providerDescription: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 2 },
  providerMin: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 2 },
  connectedBadge: { backgroundColor: '#e6f7ed', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  connectedBadgeText: { color: theme.colors.success, fontFamily: theme.fonts.bodySemiBold, fontSize: 10 },
  connectButton: { backgroundColor: theme.colors.orange, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 9 },
  connectButtonText: { color: theme.colors.white, fontFamily: theme.fonts.bodySemiBold, fontSize: 12 },

  modalBackdrop: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.5)', flex: 1, justifyContent: 'center', padding: 24 },
  modalCard: { backgroundColor: theme.colors.white, borderRadius: 16, padding: 20, width: '100%' },
  modalTitle: { color: theme.colors.dark, fontFamily: theme.fonts.headingMedium, fontSize: 16 },
  modalSubtitle: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, marginTop: 6 },
  modalInput: {
    backgroundColor: theme.colors.bone,
    borderColor: theme.colors.lightBorder,
    borderRadius: 10,
    borderWidth: 1,
    color: theme.colors.dark,
    fontFamily: theme.fonts.body,
    fontSize: 14,
    marginTop: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  modalButtonRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
  modalCancelButton: { alignItems: 'center', borderColor: theme.colors.lightBorder, borderRadius: 10, borderWidth: 1, flex: 1, paddingVertical: 11 },
  modalCancelText: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  modalSaveButton: { alignItems: 'center', backgroundColor: theme.colors.orange, borderRadius: 10, flex: 1, paddingVertical: 11 },
  modalSaveText: { color: theme.colors.white, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
});
