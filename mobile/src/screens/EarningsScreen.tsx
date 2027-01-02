import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { EarningsStackParamList } from '../navigation/EarningsStack';
import { theme } from '../theme';
import { supabase } from '../lib/supabase';
import { authedFetch } from '../lib/api';
import { TIERS } from '../lib/tiers';

type Props = NativeStackScreenProps<EarningsStackParamList, 'EarningsHome'>;

const SOURCE_LABELS: Record<string, string> = {
  licensing: 'Newsroom license',
  ad_revenue: 'Ad revenue share',
  task_reward: 'Assignment reward',
  tip: 'Tip',
  assignment_fee: 'Assignment fee',
  ground_truth_dividend: 'Ground Truth Dividend',
};

// Mirrors src/app/earnings/page.tsx's SOURCE_LABELS (label + color) for the
// by-source breakdown grid -- same 7 buckets src/app/api/earnings/route.ts
// aggregates server-side, so this list and that route's `bySource` keys
// must stay in sync.
const SOURCE_META: Record<string, { label: string; color: string }> = {
  ad_revenue: { label: 'Ad revenue', color: '#0a8fe8' },
  licensing: { label: 'Licensing', color: '#7C3AED' },
  tip: { label: 'Tips', color: '#CA8A04' },
  assignment_fee: { label: 'Assignment fees', color: '#22C55E' },
  task_reward: { label: 'Task rewards', color: '#EC4899' },
  ground_truth_dividend: { label: 'Ground Truth Dividend', color: '#14B8A6' },
  other: { label: 'Other', color: '#888' },
};

type Balance = { available: number; pending: number; total: number };
type AvailableProvider = { id: string; name: string; icon: string; description: string; minPayout: number };
type PayoutRow = { id: string; amount: number; provider: string; status: string; created_at: string };
type EarningsEntry = { id: string; amount: number; source: string; report_id: string | null; created_at: string };
type Period = 'month' | 'lastMonth' | 'all';
type FeedItem = { id: string; label: string; subtitle: string; amount: number; created_at: string };

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function periodRange(period: Period): { from?: Date; to?: Date } {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  if (period === 'month') return { from: new Date(year, month, 1) };
  if (period === 'lastMonth') return { from: new Date(year, month - 1, 1), to: new Date(year, month, 1) };
  return {};
}

export default function EarningsScreen({ navigation }: Props) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [period, setPeriod] = useState<Period>('month');
  const [periodMenuOpen, setPeriodMenuOpen] = useState(false);

  const [balance, setBalance] = useState<Balance | null>(null);
  const [connectedProvider, setConnectedProvider] = useState<string | null>(null);
  const [providers, setProviders] = useState<AvailableProvider[]>([]);
  const [payoutsList, setPayoutsList] = useState<PayoutRow[]>([]);

  const [reportCount, setReportCount] = useState(0);
  const [credibilityScore, setCredibilityScore] = useState(0);
  const [tier, setTier] = useState('starter');
  const [licensedCount, setLicensedCount] = useState(0);

  const [earningsEntries, setEarningsEntries] = useState<EarningsEntry[]>([]);
  const [reportTitles, setReportTitles] = useState<Record<string, string>>({});
  const [bySource, setBySource] = useState<Record<string, number>>({});

  const [showWithdraw, setShowWithdraw] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) return;

      // Period-scoped totals + by-source breakdown come from the same
      // aggregating endpoint src/app/api/earnings/route.ts serves to the
      // website's own Earnings page -- querying the `earnings` table
      // directly here (capped at 50 rows) used to silently undercount any
      // reporter with more than 50 entries once a period other than "last
      // 50" was selected, and never gave a true per-source split at all.
      const { from, to } = periodRange(period);
      const earningsParams = new URLSearchParams();
      if (from) earningsParams.set('from', from.toISOString());
      if (to) earningsParams.set('to', to.toISOString());

      const [payoutsJson, profileRes, licensesRes, earningsJson] = await Promise.all([
        authedFetch('/api/payouts').then((r) => r.json()),
        supabase.from('users').select('report_count, credibility_score, tier').eq('id', userId).single(),
        supabase.from('licenses').select('report_id').eq('reporter_id', userId).eq('status', 'active'),
        authedFetch(`/api/earnings?${earningsParams.toString()}`).then((r) => r.json()),
      ]);

      setBalance(payoutsJson.balance || null);
      setConnectedProvider(payoutsJson.provider || null);
      setProviders(payoutsJson.availableProviders || []);
      setPayoutsList(payoutsJson.payouts || []);

      setReportCount(profileRes.data?.report_count || 0);
      setCredibilityScore(profileRes.data?.credibility_score ?? 0);
      setTier(profileRes.data?.tier || payoutsJson.tier || 'starter');

      setLicensedCount(new Set((licensesRes.data || []).map((l: any) => l.report_id)).size);

      const entries: EarningsEntry[] = earningsJson.entries || [];
      setEarningsEntries(entries);
      setBySource(earningsJson.bySource || {});

      const reportIds = Array.from(new Set(entries.map((e) => e.report_id).filter(Boolean))) as string[];
      if (reportIds.length) {
        const { data: reportsData } = await supabase.from('reports').select('id, title').in('id', reportIds);
        const map: Record<string, string> = {};
        (reportsData || []).forEach((r: any) => {
          map[r.id] = r.title;
        });
        setReportTitles(map);
      }
    } catch {
      Alert.alert('Could not load', 'Could not load your earnings. Pull down to try again.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [period]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  function onRefresh() {
    setRefreshing(true);
    load();
  }

  const tierIdx = Math.max(0, TIERS.findIndex((t) => t.tier === tier));
  const currentTier = TIERS[tierIdx];
  const nextTier = TIERS[tierIdx + 1];

  const providerNames: Record<string, string> = {};
  providers.forEach((p) => {
    providerNames[p.id] = p.name;
  });

  const incomeItems: FeedItem[] = earningsEntries.map((e) => ({
    id: `e-${e.id}`,
    label: SOURCE_LABELS[e.source] ?? 'Other income',
    subtitle: `${formatDate(e.created_at)}${e.report_id && reportTitles[e.report_id] ? ' · ' + reportTitles[e.report_id] : ''}`,
    amount: e.amount,
    created_at: e.created_at,
  }));
  const withdrawalItems: FeedItem[] = payoutsList.map((p) => ({
    id: `p-${p.id}`,
    label: `Withdrawal — ${providerNames[p.provider] ?? p.provider}`,
    subtitle: `${formatDate(p.created_at)} · ${p.status}`,
    amount: -p.amount,
    created_at: p.created_at,
  }));

  const periodLabelText = period === 'month' ? 'This month' : period === 'lastMonth' ? 'Last month' : 'All time';

  const { from, to } = periodRange(period);
  const feed = [...incomeItems, ...withdrawalItems]
    .filter((f) => {
      const t = new Date(f.created_at);
      if (from && t < from) return false;
      if (to && t >= to) return false;
      return true;
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  function openWithdraw() {
    if (!connectedProvider) {
      navigation.navigate('PayoutSettings');
      return;
    }
    setWithdrawAmount(balance ? String(balance.available) : '');
    setWithdrawError(null);
    setShowWithdraw(true);
  }

  async function submitWithdraw() {
    const amt = parseFloat(withdrawAmount);
    if (isNaN(amt) || amt <= 0) {
      setWithdrawError('Enter a valid amount.');
      return;
    }
    const minPayout = providers.find((p) => p.id === connectedProvider)?.minPayout ?? 10;
    if (amt < minPayout) {
      setWithdrawError(`Minimum withdrawal is $${minPayout}.`);
      return;
    }
    if (balance && amt > balance.available) {
      setWithdrawError('That is more than your available balance.');
      return;
    }
    setWithdrawing(true);
    setWithdrawError(null);
    try {
      const res = await authedFetch('/api/payouts', { method: 'POST', body: JSON.stringify({ action: 'payout', amount: amt }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not process your withdrawal.');
      setShowWithdraw(false);
      if (data.status === 'pending_review') {
        Alert.alert('Pending review', data.message || 'Your payout is pending compliance review. This usually takes 1-2 business days.');
      } else if (data.status === 'delayed') {
        Alert.alert('Delayed', "Your withdrawal is being processed and may take a little longer than usual. We'll let you know when it's sent.");
      } else {
        Alert.alert('Withdrawal sent', 'Payouts typically arrive within 2-3 business days.');
      }
      load();
    } catch (e: any) {
      setWithdrawError(e?.message || 'Could not process your withdrawal.');
    } finally {
      setWithdrawing(false);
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
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colors.orange} />}
      >
        <View style={styles.header}>
          <Text style={styles.headerTitle}>My Earnings</Text>
          <Pressable style={styles.periodPill} onPress={() => setPeriodMenuOpen(true)}>
            <Text style={styles.periodPillText}>{periodLabelText}</Text>
            <Ionicons name="chevron-down" size={14} color={theme.colors.dark} />
          </Pressable>
        </View>

        <LinearGradient colors={['#FE3D07', '#e63200']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.balanceCard}>
          <View style={styles.decorativeCircleTop} />
          <View style={styles.decorativeCircleBottom} />
          <Text style={styles.balanceLabel}>Available balance</Text>
          <Text style={styles.balanceAmount}>${(balance?.available ?? 0).toFixed(2)}</Text>
          {!!balance?.pending && <Text style={styles.balancePending}>+${balance.pending.toFixed(2)} pending (7-day hold)</Text>}
          <View style={styles.balanceButtonRow}>
            <Pressable style={styles.withdrawButton} onPress={openWithdraw}>
              <Text style={styles.withdrawButtonText}>Withdraw</Text>
            </Pressable>
            <Pressable style={styles.settingsButton} onPress={() => navigation.navigate('PayoutSettings')}>
              <Text style={styles.settingsButtonText}>Payout Settings</Text>
            </Pressable>
          </View>
        </LinearGradient>

        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>{reportCount}</Text>
            <Text style={styles.statLabel}>Reports</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>{licensedCount}</Text>
            <Text style={styles.statLabel}>Licensed</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={[styles.statValue, styles.statValueOrange]}>{currentTier.label}</Text>
            <Text style={styles.statLabel}>Tier</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.revenueLabel}>Your Revenue Share</Text>
          <Text style={styles.revenuePercent}>{Math.round(currentTier.revenueShare * 100)}%</Text>
          {nextTier ? (
            <>
              <View style={styles.progressTrack}>
                <LinearGradient
                  colors={[theme.colors.orange, theme.colors.blue]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={[styles.progressFill, { width: `${Math.min(100, Math.round((reportCount / nextTier.minReports) * 100))}%` }]}
                />
              </View>
              <Text style={styles.revenueProgressText}>
                {Math.max(0, nextTier.minReports - reportCount)} more reports to {nextTier.label} ({Math.round(nextTier.revenueShare * 100)}%)
              </Text>
              {credibilityScore < nextTier.minCredibility && (
                <Text style={styles.revenueProgressSubtext}>
                  Also needs a credibility score of {nextTier.minCredibility}+ (currently {Math.round(credibilityScore)})
                </Text>
              )}
            </>
          ) : (
            <Text style={styles.revenueProgressText}>You've reached the highest tier.</Text>
          )}
        </View>

        <Text style={styles.sectionHeading}>Revenue by Source — {periodLabelText}</Text>
        <View style={styles.sourceGrid}>
          {Object.entries(SOURCE_META)
            .filter(([key]) => key !== 'other' || (bySource.other ?? 0) > 0)
            .map(([key, meta]) => {
              const isDividend = key === 'ground_truth_dividend';
              const tile = (
                <>
                  <Text style={styles.sourceTileLabel}>{meta.label}</Text>
                  <Text style={[styles.sourceTileAmount, { color: meta.color }]}>${(bySource[key] ?? 0).toFixed(2)}</Text>
                  {isDividend && <Text style={styles.sourceTileLink}>View breakdown ›</Text>}
                </>
              );
              return isDividend ? (
                <Pressable key={key} style={styles.sourceTile} onPress={() => navigation.navigate('DividendDetail')}>
                  {tile}
                </Pressable>
              ) : (
                <View key={key} style={styles.sourceTile}>
                  {tile}
                </View>
              );
            })}
        </View>

        <Text style={styles.sectionHeading}>Recent Payouts</Text>
        {feed.length === 0 ? (
          <Text style={styles.emptyText}>No activity in this period.</Text>
        ) : (
          feed.map((item) => {
            const isIncome = item.amount >= 0;
            return (
              <View key={item.id} style={styles.transactionRow}>
                <View style={[styles.transactionIcon, { backgroundColor: isIncome ? theme.colors.blue : theme.colors.orange }]}>
                  <Ionicons name={isIncome ? 'arrow-down' : 'arrow-up'} size={16} color={theme.colors.white} />
                </View>
                <View style={styles.transactionInfo}>
                  <Text style={styles.transactionLabel} numberOfLines={1}>
                    {item.label}
                  </Text>
                  <Text style={styles.transactionSubtitle} numberOfLines={1}>
                    {item.subtitle}
                  </Text>
                </View>
                <Text style={[styles.transactionAmount, isIncome ? styles.transactionAmountIncome : styles.transactionAmountOutgoing]}>
                  {isIncome ? '+' : '−'}${Math.abs(item.amount).toFixed(2)}
                </Text>
              </View>
            );
          })
        )}
      </ScrollView>

      <Modal visible={periodMenuOpen} transparent animationType="fade" onRequestClose={() => setPeriodMenuOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setPeriodMenuOpen(false)}>
          <View style={styles.modalCard}>
            {([
              ['month', 'This month'],
              ['lastMonth', 'Last month'],
              ['all', 'All time'],
            ] as [Period, string][]).map(([value, label]) => (
              <Pressable
                key={value}
                style={styles.modalRow}
                onPress={() => {
                  setPeriod(value);
                  setPeriodMenuOpen(false);
                }}
              >
                <Text style={[styles.modalRowText, period === value && styles.modalRowTextActive]}>{label}</Text>
                {period === value && <Ionicons name="checkmark" size={16} color={theme.colors.orange} />}
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>

      <Modal visible={showWithdraw} transparent animationType="slide" onRequestClose={() => setShowWithdraw(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Withdraw</Text>
            <Text style={styles.sheetProvider}>
              {providerNames[connectedProvider ?? ''] ?? connectedProvider} · ${(balance?.available ?? 0).toFixed(2)} available
            </Text>
            <Text style={styles.label}>Amount</Text>
            <TextInput
              style={styles.input}
              value={withdrawAmount}
              onChangeText={setWithdrawAmount}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={theme.colors.gray}
            />
            <Text style={styles.sheetHint}>
              Minimum withdrawal: ${providers.find((p) => p.id === connectedProvider)?.minPayout ?? 10}
            </Text>
            {!!withdrawError && <Text style={styles.error}>{withdrawError}</Text>}
            <Pressable style={styles.sheetButton} onPress={submitWithdraw} disabled={withdrawing}>
              <Text style={styles.sheetButtonText}>{withdrawing ? 'Processing…' : 'Withdraw'}</Text>
            </Pressable>
            <Text style={styles.sheetNote}>Payouts typically arrive within 2-3 business days.</Text>
            <Pressable onPress={() => setShowWithdraw(false)}>
              <Text style={styles.sheetCancel}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { backgroundColor: theme.colors.bone, flex: 1 },
  centerWrap: { alignItems: 'center', backgroundColor: theme.colors.bone, flex: 1, justifyContent: 'center' },
  scrollContent: { padding: 16, paddingBottom: 40, paddingTop: 54 },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 16 },
  headerTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 22 },
  periodPill: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    borderColor: theme.colors.lightBorder,
    borderRadius: 20,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  periodPillText: { color: theme.colors.dark, fontFamily: theme.fonts.bodyMedium, fontSize: 12 },

  balanceCard: { borderRadius: 20, marginBottom: 16, overflow: 'hidden', padding: 20 },
  decorativeCircleTop: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 70,
    height: 140,
    position: 'absolute',
    right: -40,
    top: -50,
    width: 140,
  },
  decorativeCircleBottom: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 50,
    bottom: -30,
    height: 100,
    position: 'absolute',
    right: -10,
    width: 100,
  },
  balanceLabel: { color: 'rgba(255,255,255,0.85)', fontFamily: theme.fonts.body, fontSize: 13 },
  balanceAmount: { color: theme.colors.white, fontFamily: theme.fonts.heading, fontSize: 40, fontVariant: ['tabular-nums'], marginTop: 4 },
  balancePending: { color: 'rgba(255,255,255,0.85)', fontFamily: theme.fonts.body, fontSize: 12, marginTop: 4 },
  balanceButtonRow: { flexDirection: 'row', gap: 10, marginTop: 18 },
  withdrawButton: { backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 12, flex: 1, paddingVertical: 12 },
  withdrawButtonText: { color: theme.colors.white, fontFamily: theme.fonts.bodySemiBold, fontSize: 14, textAlign: 'center' },
  settingsButton: { backgroundColor: theme.colors.white, borderRadius: 12, flex: 1, paddingVertical: 12 },
  settingsButtonText: { color: theme.colors.orange, fontFamily: theme.fonts.bodySemiBold, fontSize: 14, textAlign: 'center' },

  statsRow: { flexDirection: 'row', gap: 10, marginBottom: 16 },
  statCard: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    borderRadius: 14,
    flex: 1,
    paddingVertical: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  statValue: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 18 },
  statValueOrange: { color: theme.colors.orange, fontSize: 15 },
  statLabel: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 4 },

  card: {
    backgroundColor: theme.colors.white,
    borderRadius: 16,
    marginBottom: 20,
    padding: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  revenueLabel: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  revenuePercent: { color: theme.colors.orange, fontFamily: theme.fonts.heading, fontSize: 32, marginTop: 2 },
  progressTrack: { backgroundColor: theme.colors.lightBorder, borderRadius: 5, height: 10, marginTop: 14, overflow: 'hidden', width: '100%' },
  progressFill: { borderRadius: 5, height: '100%' },
  revenueProgressText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, marginTop: 10 },
  revenueProgressSubtext: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 4 },

  sectionHeading: { color: theme.colors.dark, fontFamily: theme.fonts.headingMedium, fontSize: 16, marginBottom: 10 },
  sourceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 20 },
  sourceTile: {
    backgroundColor: theme.colors.white,
    borderRadius: 14,
    minWidth: '47%',
    paddingHorizontal: 14,
    paddingVertical: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  sourceTileLabel: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11 },
  sourceTileAmount: { fontFamily: theme.fonts.heading, fontSize: 18, marginTop: 4 },
  sourceTileLink: { color: theme.colors.orange, fontFamily: theme.fonts.bodyMedium, fontSize: 11, marginTop: 6 },
  emptyText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13 },
  transactionRow: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    borderRadius: 14,
    flexDirection: 'row',
    gap: 12,
    marginBottom: 8,
    padding: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
  },
  transactionIcon: { alignItems: 'center', borderRadius: 18, height: 36, justifyContent: 'center', width: 36 },
  transactionInfo: { flex: 1 },
  transactionLabel: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  transactionSubtitle: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 2 },
  transactionAmount: { fontFamily: theme.fonts.bodySemiBold, fontSize: 14, fontVariant: ['tabular-nums'] },
  transactionAmountIncome: { color: theme.colors.success },
  transactionAmountOutgoing: { color: theme.colors.dark },

  modalBackdrop: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.5)', flex: 1, justifyContent: 'center', padding: 24 },
  modalCard: { backgroundColor: theme.colors.white, borderRadius: 16, padding: 12, width: '100%' },
  modalRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 12 },
  modalRowText: { color: theme.colors.dark, fontFamily: theme.fonts.body, fontSize: 15 },
  modalRowTextActive: { color: theme.colors.orange, fontFamily: theme.fonts.bodySemiBold },

  sheetBackdrop: { backgroundColor: 'rgba(0,0,0,0.5)', flex: 1, justifyContent: 'flex-end' },
  sheet: { backgroundColor: theme.colors.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 24, paddingBottom: 36 },
  sheetTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 18 },
  sheetProvider: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13, marginTop: 6 },
  label: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13, marginBottom: 6, marginTop: 16 },
  input: {
    backgroundColor: theme.colors.bone,
    borderColor: theme.colors.lightBorder,
    borderRadius: 12,
    borderWidth: 1,
    color: theme.colors.dark,
    fontFamily: theme.fonts.body,
    fontSize: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  sheetHint: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 6 },
  error: { color: '#d23b2e', fontFamily: theme.fonts.bodyMedium, fontSize: 13, marginTop: 10 },
  sheetButton: { alignItems: 'center', backgroundColor: theme.colors.orange, borderRadius: 14, marginTop: 18, paddingVertical: 15 },
  sheetButtonText: { color: theme.colors.white, fontFamily: theme.fonts.headingMedium, fontSize: 16 },
  sheetNote: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 12, textAlign: 'center' },
  sheetCancel: { color: theme.colors.gray, fontFamily: theme.fonts.bodyMedium, fontSize: 13, marginTop: 14, textAlign: 'center' },
});
