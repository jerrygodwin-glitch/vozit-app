import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ProfileStackParamList } from '../navigation/ProfileStack';
import { theme } from '../theme';
import { supabase } from '../lib/supabase';
import { listPendingDrafts, type PendingDraft } from '../lib/drafts';

type Props = NativeStackScreenProps<ProfileStackParamList, 'MyReports'>;

// Matches the real `reports.status` CHECK constraint -- the prompt's
// Pending/Verified naming doesn't exist in the schema. "Licensed" isn't a
// report status at all; it's derived from a separate `licenses` row.
type ReportStatus = 'processing' | 'published' | 'flagged' | 'removed';

type Report = {
  id: string;
  title: string | null;
  thumbnail_url: string | null;
  status: ReportStatus;
  created_at: string;
};

const STATUS: Record<ReportStatus, { label: string; color: string; bg: string }> = {
  processing: { label: 'Processing', color: '#9A7B0A', bg: '#FFF8E6' },
  published: { label: 'Published', color: theme.colors.blue, bg: '#E8F4FD' },
  flagged: { label: 'Flagged', color: '#DC2626', bg: '#FEF2F2' },
  removed: { label: 'Removed', color: theme.colors.gray, bg: '#F2F2F2' },
};

type FilterTab = 'all' | 'published' | 'licensed' | 'flagged';

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function MyReportsScreen({ navigation }: Props) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [reports, setReports] = useState<Report[]>([]);
  const [licensedIds, setLicensedIds] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<PendingDraft[]>([]);
  const [tab, setTab] = useState<FilterTab>('all');

  const load = useCallback(async () => {
    setDrafts(listPendingDrafts());
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) return;

      const { data: reportRows } = await supabase
        .from('reports')
        .select('id, title, thumbnail_url, status, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      const list = reportRows || [];
      setReports(list);

      if (list.length) {
        const { data: licenseRows } = await supabase
          .from('licenses')
          .select('report_id')
          .eq('status', 'active')
          .in('report_id', list.map((r) => r.id));
        setLicensedIds(new Set((licenseRows || []).map((l) => l.report_id)));
      } else {
        setLicensedIds(new Set());
      }
    } catch {
      Alert.alert('Could not load', 'Could not load your reports. Pull down to try again.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', load);
    return unsubscribe;
  }, [navigation, load]);

  function openDraft(d: PendingDraft) {
    (navigation.getParent() as any)?.navigate('Record', {
      screen: 'Upload',
      params: {
        videoUri: d.videoUri,
        telemetryUri: d.telemetryUri,
        telemetryPackage: d.telemetryPackage,
        durationSeconds: d.durationSeconds,
        assignmentId: d.assignmentId,
        assignmentTitle: d.assignmentTitle,
        assignmentFeePerReport: d.assignmentFeePerReport,
        assignmentFunded: d.assignmentFunded,
      },
    });
  }

  function onRefresh() {
    setRefreshing(true);
    load();
  }

  const filtered = useMemo(() => {
    if (tab === 'all') return reports;
    if (tab === 'licensed') return reports.filter((r) => licensedIds.has(r.id));
    return reports.filter((r) => r.status === tab);
  }, [reports, tab, licensedIds]);

  function openReport(reportId: string) {
    (navigation.getParent() as any)?.navigate('Home', { screen: 'ReportDetail', params: { reportId } });
  }

  const tabs: { key: FilterTab; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'published', label: 'Published' },
    { key: 'licensed', label: 'Licensed' },
    { key: 'flagged', label: 'Flagged' },
  ];

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <Pressable style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.dark} />
        </Pressable>
        <Text style={styles.headerTitle}>My Reports</Text>
        <View style={styles.backButton} />
      </View>

      <View style={styles.tabsRow}>
        {tabs.map((t) => (
          <Pressable key={t.key} style={[styles.tabChip, tab === t.key && styles.tabChipActive]} onPress={() => setTab(t.key)}>
            <Text style={[styles.tabChipText, tab === t.key && styles.tabChipTextActive]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      {loading ? (
        <View style={styles.centerWrap}>
          <ActivityIndicator color={theme.colors.orange} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colors.orange} />}
        >
          {tab === 'all' &&
            drafts.map((d) => (
              <Pressable key={d.reportId} style={styles.card} onPress={() => openDraft(d)}>
                <View style={[styles.thumb, styles.thumbPlaceholder]}>
                  <Ionicons name="cloud-offline-outline" size={20} color={theme.colors.gray} />
                </View>
                <View style={styles.cardBody}>
                  <Text style={styles.cardTitle} numberOfLines={2}>
                    {d.headline || 'Unsent report'}
                  </Text>
                  <Text style={styles.cardDate}>Saved on this device -- not yet uploaded</Text>
                  <View style={styles.badgeRow}>
                    <View style={[styles.badge, { backgroundColor: '#FFF3E0' }]}>
                      <Text style={[styles.badgeText, { color: theme.colors.orange }]}>Draft</Text>
                    </View>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.colors.gray} />
              </Pressable>
            ))}

          {filtered.length === 0 && (tab !== 'all' || drafts.length === 0) ? (
            <View style={styles.emptyWrap}>
              <Ionicons name="document-text-outline" size={36} color={theme.colors.gray} />
              <Text style={styles.emptyText}>{tab === 'all' ? "You haven't filed any reports yet." : `No ${tab} reports.`}</Text>
            </View>
          ) : (
            filtered.map((r) => {
              const s = STATUS[r.status] || STATUS.processing;
              const isLicensed = licensedIds.has(r.id);
              return (
                <Pressable key={r.id} style={styles.card} onPress={() => openReport(r.id)}>
                  {r.thumbnail_url ? (
                    <Image source={{ uri: r.thumbnail_url }} style={styles.thumb} />
                  ) : (
                    <View style={[styles.thumb, styles.thumbPlaceholder]}>
                      <Ionicons name="videocam-outline" size={20} color={theme.colors.gray} />
                    </View>
                  )}
                  <View style={styles.cardBody}>
                    <Text style={styles.cardTitle} numberOfLines={2}>
                      {r.title || 'Untitled report'}
                    </Text>
                    <Text style={styles.cardDate}>{formatDate(r.created_at)}</Text>
                    <View style={styles.badgeRow}>
                      <View style={[styles.badge, { backgroundColor: s.bg }]}>
                        <Text style={[styles.badgeText, { color: s.color }]}>{s.label}</Text>
                      </View>
                      {isLicensed && (
                        <View style={[styles.badge, { backgroundColor: '#E9F9EF' }]}>
                          <Text style={[styles.badgeText, { color: theme.colors.success }]}>Licensed</Text>
                        </View>
                      )}
                    </View>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={theme.colors.gray} />
                </Pressable>
              );
            })
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { backgroundColor: theme.colors.bone, flex: 1 },
  centerWrap: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  scrollContent: { padding: 16, paddingBottom: 40 },

  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 54 },
  backButton: { alignItems: 'center', height: 36, justifyContent: 'center', width: 36 },
  headerTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 18 },

  tabsRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 14 },
  tabChip: { backgroundColor: theme.colors.white, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
  tabChipActive: { backgroundColor: theme.colors.dark },
  tabChipText: { color: theme.colors.gray, fontFamily: theme.fonts.bodyMedium, fontSize: 12 },
  tabChipTextActive: { color: theme.colors.white },

  emptyWrap: { alignItems: 'center', gap: 10, paddingTop: 60 },
  emptyText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 14, textAlign: 'center' },

  card: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    borderRadius: 14,
    flexDirection: 'row',
    gap: 12,
    marginBottom: 10,
    padding: 10,
  },
  thumb: { borderRadius: 8, height: 56, width: 56 },
  thumbPlaceholder: { alignItems: 'center', backgroundColor: theme.colors.bone, justifyContent: 'center' },
  cardBody: { flex: 1, gap: 4 },
  cardTitle: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  cardDate: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11 },
  badgeRow: { flexDirection: 'row', gap: 6, marginTop: 2 },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontFamily: theme.fonts.bodySemiBold, fontSize: 10 },
});
