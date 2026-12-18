import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { AssignmentsStackParamList } from '../navigation/AssignmentsStack';
import { theme } from '../theme';
import { supabase } from '../lib/supabase';
import { authedFetch } from '../lib/api';
import type { Assignment, AssignmentSubmission, AssignmentUrgency } from '../types/assignment';

type Props = NativeStackScreenProps<AssignmentsStackParamList, 'AssignmentsHome'>;

// Matches the real `assignments.urgency` CHECK constraint and the colors the
// website's own AssignmentsClient.tsx already uses for them -- the prompt's
// Urgent/News/Weather/Community/Sports taxonomy doesn't exist in the schema.
export const URGENCY: Record<AssignmentUrgency, { label: string; color: string; bg: string }> = {
  critical: { label: 'Critical', color: '#DC2626', bg: '#FEF2F2' },
  high: { label: 'High', color: '#D97706', bg: '#FEF3E6' },
  medium: { label: 'Ongoing', color: '#B8860B', bg: '#FFF8E6' },
};

type UrgencyFilter = 'all' | AssignmentUrgency;
type SortMode = 'newest' | 'pay' | 'reporters';
type Tab = 'available' | 'mine';

export default function AssignmentsScreen({ navigation }: Props) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);

  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<AssignmentSubmission[]>([]);

  const [tab, setTab] = useState<Tab>('available');
  const [urgencyFilter, setUrgencyFilter] = useState<UrgencyFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [filterOpen, setFilterOpen] = useState(false);

  const [confirmTarget, setConfirmTarget] = useState<Assignment | null>(null);
  const [joining, setJoining] = useState(false);

  const load = useCallback(async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      setUserId(session?.user?.id ?? null);

      const [listRes, subsRes] = await Promise.all([authedFetch('/api/assignments'), authedFetch('/api/assignments?mine=submissions')]);
      const listJson = await listRes.json();
      const subsJson = await subsRes.json();
      setAssignments(listJson.assignments || []);
      setSubmissions(subsJson.reports || []);
    } catch {
      Alert.alert('Could not load', 'Could not load assignments. Pull down to try again.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function onRefresh() {
    setRefreshing(true);
    load();
  }

  function isJoined(a: Assignment): boolean {
    return !!a.contributors?.some((c) => c.user_id === userId);
  }

  const availableList = useMemo(() => {
    let list = urgencyFilter === 'all' ? assignments : assignments.filter((a) => a.urgency === urgencyFilter);
    list = [...list].sort((a, b) => {
      if (sortMode === 'pay') return Number(b.assignment_fee_per_report_usd) - Number(a.assignment_fee_per_report_usd);
      if (sortMode === 'reporters') return b.contributor_count - a.contributor_count;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
    return list;
  }, [assignments, urgencyFilter, sortMode]);

  const joinedAssignments = useMemo(() => assignments.filter(isJoined), [assignments, userId]);

  function goRecordGeneral() {
    (navigation.getParent() as any)?.navigate('Record', { screen: 'Record' });
  }

  function goRecord(a: Assignment) {
    (navigation.getParent() as any)?.navigate('Record', {
      screen: 'Record',
      params: {
        assignmentId: a.id,
        assignmentTitle: a.title,
        assignmentFeePerReport: Number(a.assignment_fee_per_report_usd),
        assignmentFunded: Number(a.assignment_fee_pool_usd) > 0,
      },
    });
  }

  async function confirmJoin() {
    if (!confirmTarget) return;
    setJoining(true);
    try {
      const res = await authedFetch('/api/assignments/join', {
        method: 'POST',
        body: JSON.stringify({ assignment_id: confirmTarget.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not join this assignment.');
      const target = confirmTarget;
      setConfirmTarget(null);
      load();
      goRecord(target);
    } catch (e: any) {
      Alert.alert('Could not join', e?.message || 'Please try again.');
    } finally {
      setJoining(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.centerWrap}>
        <ActivityIndicator color={theme.colors.orange} />
      </View>
    );
  }

  const funded = (a: Assignment) => Number(a.assignment_fee_pool_usd) > 0;

  return (
    <View style={styles.flex}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colors.orange} />}
      >
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Assignments</Text>
          <Pressable style={styles.filterButton} onPress={() => setFilterOpen(true)}>
            <Ionicons name="funnel-outline" size={15} color={theme.colors.dark} />
            <Text style={styles.filterButtonText}>Filter</Text>
          </Pressable>
        </View>

        <View style={styles.tabsRow}>
          <Pressable style={[styles.tabPill, tab === 'available' && styles.tabPillActive]} onPress={() => setTab('available')}>
            <Text style={[styles.tabPillText, tab === 'available' && styles.tabPillTextActive]}>Available</Text>
          </Pressable>
          <Pressable style={[styles.tabPill, tab === 'mine' && styles.tabPillActive]} onPress={() => setTab('mine')}>
            <Text style={[styles.tabPillText, tab === 'mine' && styles.tabPillTextActive]}>My Assignments</Text>
          </Pressable>
        </View>

        {tab === 'available' ? (
          <>
            <Text style={styles.countText}>
              {availableList.length} assignment{availableList.length === 1 ? '' : 's'} open
            </Text>

            {availableList.length === 0 ? (
              <View style={styles.emptyWrap}>
                {urgencyFilter !== 'all' && assignments.length > 0 ? (
                  <>
                    <Text style={styles.emptyText}>No {URGENCY[urgencyFilter].label.toLowerCase()} assignments right now.</Text>
                    <Pressable style={styles.emptyActionButton} onPress={() => setUrgencyFilter('all')}>
                      <Text style={styles.emptyActionButtonText}>Clear filter</Text>
                    </Pressable>
                  </>
                ) : (
                  <>
                    <Text style={styles.emptyText}>No assignments right now. Check back soon.</Text>
                    <Pressable style={styles.emptyActionButton} onPress={goRecordGeneral}>
                      <Text style={styles.emptyActionButtonText}>Start a General Report</Text>
                    </Pressable>
                  </>
                )}
              </View>
            ) : (
              availableList.map((a) => {
                const u = URGENCY[a.urgency] ?? URGENCY.medium;
                const joined = isJoined(a);
                return (
                  <View key={a.id} style={[styles.card, { borderLeftColor: u.color }]}>
                    <View style={styles.badgeRow}>
                      <View style={[styles.badge, { backgroundColor: u.bg }]}>
                        <Text style={[styles.badgeText, { color: u.color }]}>{u.label}</Text>
                      </View>
                      {!funded(a) && (
                        <View style={styles.coverageBadge}>
                          <Text style={styles.coverageBadgeText}>Coverage request</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.cardTitle}>{a.title}</Text>
                    {!!a.description && (
                      <Text style={styles.cardDescription} numberOfLines={2}>
                        {a.description}
                      </Text>
                    )}
                    <Text style={styles.cardMeta}>
                      {a.contributor_count || 0} reporter{(a.contributor_count || 0) === 1 ? '' : 's'} on this assignment · {a.report_count || 0} report
                      {(a.report_count || 0) === 1 ? '' : 's'}
                      {a.regions?.length > 0 ? ` · ${a.regions.join(', ')}` : ''}
                    </Text>

                    <View style={styles.cardFeeRow}>
                      {funded(a) ? (
                        <Text style={styles.feeAmount}>
                          ${Number(a.assignment_fee_per_report_usd).toFixed(0)} <Text style={styles.feeUnit}>per accepted report</Text>
                        </Text>
                      ) : (
                        <Text style={styles.noFeeText}>No funded reward yet — earns your normal revenue share</Text>
                      )}
                    </View>

                    <View style={styles.cardActions}>
                      <Pressable
                        style={[styles.detailsButton, joined && styles.detailsButtonWide]}
                        onPress={() => navigation.navigate('AssignmentDetail', { assignment: a })}
                      >
                        <Text style={styles.detailsButtonText}>View Details</Text>
                      </Pressable>
                      {!joined && (
                        <Pressable style={styles.joinButton} onPress={() => setConfirmTarget(a)}>
                          <Text style={styles.joinButtonText}>Join</Text>
                        </Pressable>
                      )}
                      {joined && (
                        <View style={styles.joinedPill}>
                          <Ionicons name="checkmark" size={13} color={theme.colors.success} />
                          <Text style={styles.joinedPillText}>Joined</Text>
                        </View>
                      )}
                    </View>
                  </View>
                );
              })
            )}
          </>
        ) : (
          <>
            {joinedAssignments.length === 0 && submissions.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Text style={styles.emptyText}>You haven't joined any assignments yet.</Text>
                <Pressable style={styles.emptyActionButton} onPress={() => setTab('available')}>
                  <Text style={styles.emptyActionButtonText}>Browse Assignments</Text>
                </Pressable>
              </View>
            ) : (
              <>
                {joinedAssignments.length > 0 && (
                  <>
                    <Text style={styles.sectionHeading}>Joined</Text>
                    {joinedAssignments.map((a) => {
                      const u = URGENCY[a.urgency] ?? URGENCY.medium;
                      const mine = a.contributors?.find((c) => c.user_id === userId);
                      return (
                        <View key={a.id} style={[styles.card, { borderLeftColor: u.color }]}>
                          <View style={styles.badgeRow}>
                            <View style={[styles.badge, { backgroundColor: u.bg }]}>
                              <Text style={[styles.badgeText, { color: u.color }]}>{u.label}</Text>
                            </View>
                          </View>
                          <Text style={styles.cardTitle}>{a.title}</Text>
                          <Text style={styles.cardMeta}>
                            {mine?.reports_filed ? `${mine.reports_filed} report${mine.reports_filed === 1 ? '' : 's'} filed · ` : ''}
                            {funded(a) ? `$${Number(a.assignment_fee_per_report_usd).toFixed(0)} per accepted report` : 'Unfunded coverage request'}
                          </Text>
                          <View style={styles.cardActions}>
                            <Pressable style={styles.recordNowButton} onPress={() => goRecord(a)}>
                              <Ionicons name="camera" size={14} color={theme.colors.white} />
                              <Text style={styles.recordNowButtonText}>Record Now</Text>
                            </Pressable>
                          </View>
                        </View>
                      );
                    })}
                  </>
                )}

                {submissions.length > 0 && (
                  <>
                    <Text style={styles.sectionHeading}>Your submissions</Text>
                    {submissions.map((r) => (
                      <View key={r.id} style={styles.submissionRow}>
                        <Text style={styles.submissionTitle} numberOfLines={1}>
                          {r.title}
                        </Text>
                        <Text style={styles.submissionSubtitle} numberOfLines={1}>
                          For "{r.assignment?.title}"
                        </Text>
                        {r.assignment_fee_paid ? (
                          <Text style={styles.statusAccepted}>✓ Accepted — ${Number(r.assignment?.assignment_fee_per_report_usd || 0).toFixed(0)} credited</Text>
                        ) : r.assignment_review_feedback ? (
                          <Text style={styles.statusRejected}>Not accepted for payment: {r.assignment_review_feedback}</Text>
                        ) : Number(r.assignment?.assignment_fee_pool_usd) > 0 ? (
                          <Text style={styles.statusPending}>⏳ Awaiting review</Text>
                        ) : (
                          <Text style={styles.statusUnfunded}>Unfunded coverage request — earns your normal revenue</Text>
                        )}
                      </View>
                    ))}
                  </>
                )}
              </>
            )}
          </>
        )}
      </ScrollView>

      <Modal visible={filterOpen} transparent animationType="fade" onRequestClose={() => setFilterOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setFilterOpen(false)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalSectionLabel}>Category</Text>
            {([
              ['all', 'All'],
              ['critical', 'Critical'],
              ['high', 'High'],
              ['medium', 'Ongoing'],
            ] as [UrgencyFilter, string][]).map(([value, label]) => (
              <Pressable key={value} style={styles.modalRow} onPress={() => setUrgencyFilter(value)}>
                <Text style={[styles.modalRowText, urgencyFilter === value && styles.modalRowTextActive]}>{label}</Text>
                {urgencyFilter === value && <Ionicons name="checkmark" size={16} color={theme.colors.orange} />}
              </Pressable>
            ))}
            <Text style={[styles.modalSectionLabel, styles.modalSectionLabelSpaced]}>Sort by</Text>
            {([
              ['newest', 'Newest'],
              ['pay', 'Pay (highest first)'],
              ['reporters', 'Most reporters'],
            ] as [SortMode, string][]).map(([value, label]) => (
              <Pressable key={value} style={styles.modalRow} onPress={() => setSortMode(value)}>
                <Text style={[styles.modalRowText, sortMode === value && styles.modalRowTextActive]}>{label}</Text>
                {sortMode === value && <Ionicons name="checkmark" size={16} color={theme.colors.orange} />}
              </Pressable>
            ))}
            <Pressable style={styles.modalDoneButton} onPress={() => setFilterOpen(false)}>
              <Text style={styles.modalDoneButtonText}>Done</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={!!confirmTarget} transparent animationType="slide" onRequestClose={() => setConfirmTarget(null)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Join Assignment</Text>
            {confirmTarget && (
              <>
                <Text style={styles.sheetAssignmentTitle}>{confirmTarget.title}</Text>
                {funded(confirmTarget) ? (
                  <Text style={styles.sheetFeeText}>${Number(confirmTarget.assignment_fee_per_report_usd).toFixed(0)} per accepted report, paid from a ${Number(confirmTarget.assignment_fee_pool_usd).toFixed(0)} fee pool</Text>
                ) : (
                  <Text style={styles.sheetFeeText}>Unfunded coverage request — no fee attached, your submission still earns your normal revenue share</Text>
                )}
                <Text style={styles.sheetDisclaimer}>
                  By joining, you're agreeing to help cover this story. Payment isn't guaranteed up front — it's only paid from the fee pool if the
                  report you submit is reviewed and accepted by whoever posted this assignment.
                </Text>
                <Pressable style={styles.sheetButton} onPress={confirmJoin} disabled={joining}>
                  <Text style={styles.sheetButtonText}>{joining ? 'Joining…' : 'Join Assignment'}</Text>
                </Pressable>
                <Pressable onPress={() => setConfirmTarget(null)}>
                  <Text style={styles.sheetCancel}>Cancel</Text>
                </Pressable>
              </>
            )}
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

  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 },
  headerTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 22 },
  filterButton: {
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
  filterButtonText: { color: theme.colors.dark, fontFamily: theme.fonts.bodyMedium, fontSize: 12 },

  tabsRow: { backgroundColor: theme.colors.white, borderRadius: 12, flexDirection: 'row', marginBottom: 12, padding: 4 },
  tabPill: { alignItems: 'center', borderRadius: 9, flex: 1, paddingVertical: 9 },
  tabPillActive: { backgroundColor: theme.colors.orange },
  tabPillText: { color: theme.colors.gray, fontFamily: theme.fonts.bodyMedium, fontSize: 13 },
  tabPillTextActive: { color: theme.colors.white, fontFamily: theme.fonts.bodySemiBold },

  countText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, marginBottom: 10 },
  emptyWrap: { alignItems: 'center', paddingVertical: 30 },
  emptyText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13, textAlign: 'center' },
  emptyActionButton: { backgroundColor: theme.colors.orange, borderRadius: 10, marginTop: 14, paddingHorizontal: 18, paddingVertical: 10 },
  emptyActionButtonText: { color: theme.colors.white, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  sectionHeading: { color: theme.colors.dark, fontFamily: theme.fonts.headingMedium, fontSize: 15, marginBottom: 10, marginTop: 6 },

  card: {
    backgroundColor: theme.colors.white,
    borderLeftWidth: 3,
    borderRadius: 14,
    marginBottom: 10,
    padding: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  badgeRow: { flexDirection: 'row', gap: 6 },
  badge: { borderRadius: 4, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontFamily: theme.fonts.bodySemiBold, fontSize: 11 },
  coverageBadge: { backgroundColor: '#F3F4F6', borderRadius: 4, paddingHorizontal: 8, paddingVertical: 2 },
  coverageBadgeText: { color: theme.colors.gray, fontFamily: theme.fonts.bodySemiBold, fontSize: 11 },
  cardTitle: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 15, marginTop: 8 },
  cardDescription: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, marginTop: 4 },
  cardMeta: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 8 },

  cardFeeRow: { marginTop: 10 },
  feeAmount: { color: '#065F46', fontFamily: theme.fonts.heading, fontSize: 18 },
  feeUnit: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11 },
  noFeeText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12 },

  cardActions: { alignItems: 'center', borderTopColor: theme.colors.lightBorder, borderTopWidth: 1, flexDirection: 'row', gap: 8, marginTop: 12, paddingTop: 10 },
  detailsButton: { alignItems: 'center', borderColor: theme.colors.lightBorder, borderRadius: 10, borderWidth: 1, flex: 1, paddingVertical: 10 },
  detailsButtonWide: { flex: 1 },
  detailsButtonText: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  joinButton: { alignItems: 'center', backgroundColor: theme.colors.orange, borderRadius: 10, flex: 1, paddingVertical: 10 },
  joinButtonText: { color: theme.colors.white, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  joinedPill: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 4, justifyContent: 'center' },
  joinedPillText: { color: theme.colors.success, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  recordNowButton: { alignItems: 'center', backgroundColor: theme.colors.orange, borderRadius: 10, flex: 1, flexDirection: 'row', gap: 6, justifyContent: 'center', paddingVertical: 10 },
  recordNowButtonText: { color: theme.colors.white, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },

  submissionRow: {
    backgroundColor: theme.colors.white,
    borderRadius: 14,
    marginBottom: 8,
    padding: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
  },
  submissionTitle: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  submissionSubtitle: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 2 },
  statusAccepted: { color: '#065F46', fontFamily: theme.fonts.bodySemiBold, fontSize: 12, marginTop: 8 },
  statusRejected: { color: '#DC2626', fontFamily: theme.fonts.body, fontSize: 12, marginTop: 8 },
  statusPending: { color: '#1e40af', fontFamily: theme.fonts.bodySemiBold, fontSize: 12, marginTop: 8 },
  statusUnfunded: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, marginTop: 8 },

  modalBackdrop: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.5)', flex: 1, justifyContent: 'center', padding: 24 },
  modalCard: { backgroundColor: theme.colors.white, borderRadius: 16, padding: 12, width: '100%' },
  modalSectionLabel: { color: theme.colors.gray, fontFamily: theme.fonts.bodySemiBold, fontSize: 11, paddingHorizontal: 8, paddingTop: 6, textTransform: 'uppercase' },
  modalSectionLabelSpaced: { marginTop: 10 },
  modalRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 11 },
  modalRowText: { color: theme.colors.dark, fontFamily: theme.fonts.body, fontSize: 14 },
  modalRowTextActive: { color: theme.colors.orange, fontFamily: theme.fonts.bodySemiBold },
  modalDoneButton: { alignItems: 'center', backgroundColor: theme.colors.orange, borderRadius: 12, marginTop: 10, paddingVertical: 12 },
  modalDoneButtonText: { color: theme.colors.white, fontFamily: theme.fonts.headingMedium, fontSize: 14 },

  sheetBackdrop: { backgroundColor: 'rgba(0,0,0,0.5)', flex: 1, justifyContent: 'flex-end' },
  sheet: { backgroundColor: theme.colors.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 24, paddingBottom: 36 },
  sheetTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 18 },
  sheetAssignmentTitle: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 14, marginTop: 10 },
  sheetFeeText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, marginTop: 6 },
  sheetDisclaimer: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, lineHeight: 17, marginTop: 14 },
  sheetButton: { alignItems: 'center', backgroundColor: theme.colors.orange, borderRadius: 14, marginTop: 18, paddingVertical: 15 },
  sheetButtonText: { color: theme.colors.white, fontFamily: theme.fonts.headingMedium, fontSize: 16 },
  sheetCancel: { color: theme.colors.gray, fontFamily: theme.fonts.bodyMedium, fontSize: 13, marginTop: 14, textAlign: 'center' },
});
