import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { AssignmentsStackParamList } from '../navigation/AssignmentsStack';
import type { Assignment } from '../types/assignment';
import { theme } from '../theme';
import { supabase } from '../lib/supabase';
import { authedFetch } from '../lib/api';
import { URGENCY } from './AssignmentsScreen';

type Props = NativeStackScreenProps<AssignmentsStackParamList, 'AssignmentDetail'>;

export default function AssignmentDetailScreen({ navigation, route }: Props) {
  // A deep link or notification tap only carries an assignmentId -- the list
  // screen's own navigation passes the full object instead so this doesn't
  // need to re-fetch in the normal case.
  const [a, setA] = useState<Assignment | null>('assignment' in route.params ? route.params.assignment : null);
  const [loadError, setLoadError] = useState(false);
  const [joining, setJoining] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => setUserId(session?.user?.id ?? null));
  }, []);

  useEffect(() => {
    if (a || !('assignmentId' in route.params)) return;
    const targetId = route.params.assignmentId;
    authedFetch('/api/assignments')
      .then((r) => r.json())
      .then((json) => {
        const found = (json.assignments || []).find((x: Assignment) => x.id === targetId);
        if (found) setA(found);
        else setLoadError(true);
      })
      .catch(() => setLoadError(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!a) {
    return (
      <View style={styles.centerWrap}>
        {loadError ? (
          <>
            <Ionicons name="alert-circle-outline" size={32} color={theme.colors.gray} />
            <Text style={styles.loadErrorText}>Couldn't find that assignment. It may have ended.</Text>
            <Pressable onPress={() => navigation.goBack()}>
              <Text style={styles.editLinkFallback}>Go back</Text>
            </Pressable>
          </>
        ) : (
          <ActivityIndicator color={theme.colors.orange} />
        )}
      </View>
    );
  }

  // Narrowed to non-null once; closures below (goRecord/confirmJoin) can't
  // rely on the `if (!a) return` guard above since TS treats `a` as
  // possibly reassigned by the time they actually run.
  const assignment: Assignment = a;
  const u = URGENCY[assignment.urgency] ?? URGENCY.medium;
  const funded = Number(assignment.assignment_fee_pool_usd) > 0;
  const alreadyJoined = !!assignment.contributors?.some((c) => c.user_id === userId);

  function goRecord() {
    (navigation.getParent() as any)?.navigate('Record', {
      screen: 'Record',
      params: {
        assignmentId: assignment.id,
        assignmentTitle: assignment.title,
        assignmentFeePerReport: Number(assignment.assignment_fee_per_report_usd),
        assignmentFunded: funded,
      },
    });
  }

  async function confirmJoin() {
    setJoining(true);
    try {
      const res = await authedFetch('/api/assignments/join', { method: 'POST', body: JSON.stringify({ assignment_id: assignment.id }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not join this assignment.');
      setConfirmOpen(false);
      goRecord();
    } catch (e: any) {
      Alert.alert('Could not join', e?.message || 'Please try again.');
    } finally {
      setJoining(false);
    }
  }

  return (
    <View style={styles.flex}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <Pressable style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={22} color={theme.colors.dark} />
        </Pressable>

        <View style={styles.badgeRow}>
          <View style={[styles.badge, { backgroundColor: u.bg }]}>
            <Text style={[styles.badgeText, { color: u.color }]}>{u.label}</Text>
          </View>
          {!funded && (
            <View style={styles.coverageBadge}>
              <Text style={styles.coverageBadgeText}>Coverage request</Text>
            </View>
          )}
        </View>

        <Text style={styles.title}>{assignment.title}</Text>

        {assignment.regions?.length > 0 && (
          <View style={styles.regionRow}>
            <Ionicons name="location-outline" size={14} color={theme.colors.gray} />
            <Text style={styles.regionText}>{assignment.regions.join(', ')}</Text>
          </View>
        )}

        <Text style={styles.sectionLabel}>What this assignment needs</Text>
        <Text style={styles.description}>{assignment.description}</Text>

        {!!assignment.safety_notes && (
          <>
            <Text style={styles.sectionLabel}>Safety notes</Text>
            <Text style={styles.description}>{assignment.safety_notes}</Text>
          </>
        )}

        <Text style={styles.sectionLabel}>Fee terms</Text>
        {funded ? (
          <Text style={styles.description}>
            ${Number(assignment.assignment_fee_per_report_usd).toFixed(0)} is paid from this assignment's $
            {Number(assignment.assignment_fee_pool_usd).toFixed(0)} fee pool for each submitted report that gets reviewed and accepted by whoever
            posted it. Payment isn't guaranteed up front.
          </Text>
        ) : (
          <Text style={styles.description}>
            This is an unfunded coverage request — there's no fee pool yet. A submitted report still earns your normal revenue share, and anyone
            (including the assignment's creator) can add real funding to it later.
          </Text>
        )}

        <Text style={styles.sectionLabel}>Activity</Text>
        <Text style={styles.description}>
          {assignment.contributor_count || 0} reporter{(assignment.contributor_count || 0) === 1 ? '' : 's'} on this assignment ·{' '}
          {assignment.report_count || 0} report{(assignment.report_count || 0) === 1 ? '' : 's'} filed so far
        </Text>

        {assignment.allows_anonymous && <Text style={styles.anonymousNote}>Anonymous submissions are allowed on this assignment.</Text>}
      </ScrollView>

      <View style={styles.footer}>
        {alreadyJoined ? (
          <Pressable style={styles.joinButton} onPress={goRecord}>
            <Text style={styles.joinButtonText}>Record Now</Text>
          </Pressable>
        ) : (
          <Pressable style={styles.joinButton} onPress={() => setConfirmOpen(true)}>
            <Text style={styles.joinButtonText}>Join Assignment</Text>
          </Pressable>
        )}
      </View>

      <Modal visible={confirmOpen} transparent animationType="slide" onRequestClose={() => setConfirmOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Join Assignment</Text>
            <Text style={styles.sheetAssignmentTitle}>{assignment.title}</Text>
            {funded ? (
              <Text style={styles.sheetFeeText}>
                ${Number(assignment.assignment_fee_per_report_usd).toFixed(0)} per accepted report, paid from a $
                {Number(assignment.assignment_fee_pool_usd).toFixed(0)} fee pool
              </Text>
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
            <Pressable onPress={() => setConfirmOpen(false)}>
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
  centerWrap: { alignItems: 'center', backgroundColor: theme.colors.bone, flex: 1, gap: 10, justifyContent: 'center', paddingHorizontal: 32 },
  loadErrorText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13, textAlign: 'center' },
  editLinkFallback: { color: theme.colors.blue, fontFamily: theme.fonts.bodySemiBold, fontSize: 13, marginTop: 4 },
  scrollContent: { padding: 16, paddingBottom: 110, paddingTop: 54 },
  backButton: { marginBottom: 12, width: 32 },

  badgeRow: { flexDirection: 'row', gap: 6 },
  badge: { borderRadius: 4, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontFamily: theme.fonts.bodySemiBold, fontSize: 11 },
  coverageBadge: { backgroundColor: '#F3F4F6', borderRadius: 4, paddingHorizontal: 8, paddingVertical: 2 },
  coverageBadgeText: { color: theme.colors.gray, fontFamily: theme.fonts.bodySemiBold, fontSize: 11 },

  title: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 20, marginTop: 10 },
  regionRow: { alignItems: 'center', flexDirection: 'row', gap: 4, marginTop: 8 },
  regionText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13 },

  sectionLabel: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13, marginTop: 20 },
  description: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13, lineHeight: 19, marginTop: 6 },
  anonymousNote: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, fontStyle: 'italic', marginTop: 16 },

  footer: { backgroundColor: theme.colors.bone, borderTopColor: theme.colors.lightBorder, borderTopWidth: 1, bottom: 0, left: 0, padding: 16, position: 'absolute', right: 0 },
  joinButton: { alignItems: 'center', backgroundColor: theme.colors.orange, borderRadius: 14, paddingVertical: 15 },
  joinButtonText: { color: theme.colors.white, fontFamily: theme.fonts.headingMedium, fontSize: 15 },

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
