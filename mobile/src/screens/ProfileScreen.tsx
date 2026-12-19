import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ProfileStackParamList } from '../navigation/ProfileStack';
import { theme } from '../theme';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { TIERS } from '../lib/tiers';

type Props = NativeStackScreenProps<ProfileStackParamList, 'ProfileHome'>;

type Profile = {
  id: string;
  display_name: string | null;
  username: string;
  avatar_url: string | null;
  bio: string | null;
  country: string | null;
  created_at: string;
  tier: string;
  credibility_score: number;
};

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || '?';
}

function formatJoined(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export default function ProfileScreen({ navigation }: Props) {
  const { signOut } = useAuth();
  const scrollRef = useRef<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [reportCount, setReportCount] = useState(0);
  const [publishedRate, setPublishedRate] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) return;

      const [profileRes, reportsRes] = await Promise.all([
        supabase.from('users').select('id, display_name, username, avatar_url, bio, country, created_at, tier, credibility_score').eq('id', userId).single(),
        supabase.from('reports').select('status').eq('user_id', userId),
      ]);

      setProfile(profileRes.data);
      const statuses = reportsRes.data || [];
      setReportCount(statuses.length);
      setPublishedRate(statuses.length ? Math.round((statuses.filter((r) => r.status === 'published').length / statuses.length) * 100) : null);
    } catch {
      Alert.alert('Could not load', 'Could not load your profile. Pull down to try again.');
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

  function onRefresh() {
    setRefreshing(true);
    load();
  }

  function confirmSignOut() {
    Alert.alert('Sign out?', 'You can sign back in anytime.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: () => signOut() },
    ]);
  }

  if (loading || !profile) {
    return (
      <View style={styles.centerWrap}>
        <ActivityIndicator color={theme.colors.orange} />
      </View>
    );
  }

  const tierIdx = Math.max(0, TIERS.findIndex((t) => t.tier === profile.tier));
  const currentTier = TIERS[tierIdx];
  const name = profile.display_name || profile.username;
  const score = Math.round(profile.credibility_score ?? 0);

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.flex}
      contentContainerStyle={styles.scrollContent}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colors.orange} />}
    >
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Profile</Text>
        <Pressable style={styles.settingsIconButton} onPress={() => scrollRef.current?.scrollToEnd({ animated: true })}>
          <Ionicons name="settings-outline" size={22} color={theme.colors.dark} />
        </Pressable>
      </View>

      <View style={styles.card}>
        <Pressable onPress={() => navigation.navigate('EditProfile')}>
          <View style={styles.avatarWrap}>
            {profile.avatar_url ? (
              <Image source={{ uri: profile.avatar_url }} style={styles.avatarImage} />
            ) : (
              <LinearGradient colors={[theme.colors.orange, theme.colors.deepBlue]} style={styles.avatarGradient}>
                <Text style={styles.avatarInitials}>{initialsOf(name)}</Text>
              </LinearGradient>
            )}
            <View style={styles.editBadge}>
              <Ionicons name="pencil" size={12} color={theme.colors.white} />
            </View>
          </View>
        </Pressable>

        <Text style={styles.displayName}>{name}</Text>
        <Text style={styles.username}>@{profile.username}</Text>

        <View style={styles.metaRow}>
          <Text style={styles.metaText}>Joined {formatJoined(profile.created_at)}</Text>
          {!!profile.country && (
            <>
              <Text style={styles.metaDot}>·</Text>
              <Ionicons name="location-outline" size={12} color={theme.colors.gray} />
              <Text style={styles.metaText}>{profile.country}</Text>
            </>
          )}
        </View>

        <View style={[styles.tierBadge, { backgroundColor: currentTier.bg }]}>
          <Ionicons name="star" size={13} color={currentTier.color} />
          <Text style={[styles.tierBadgeText, { color: currentTier.color }]}>
            {currentTier.label} · {Math.round(currentTier.revenueShare * 100)}% share
          </Text>
        </View>

        {!!profile.bio && <Text style={styles.bio}>{profile.bio}</Text>}
      </View>

      <View style={styles.statsRow}>
        <View style={styles.statCard}>
          <Text style={styles.statValue}>{reportCount}</Text>
          <Text style={styles.statLabel}>Reports</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statValue}>{publishedRate != null ? `${publishedRate}%` : '—'}</Text>
          <Text style={styles.statLabel}>Published Rate</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statValue}>{score}</Text>
          <Text style={styles.statLabel}>Credibility</Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.credibilityLabel}>Credibility Score</Text>
        <Text style={styles.credibilityValue}>
          {score} <Text style={styles.credibilityMax}>/ 100</Text>
        </Text>
        <View style={styles.progressTrack}>
          <LinearGradient
            colors={[theme.colors.blue, theme.colors.deepBlue]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={[styles.progressFill, { width: `${Math.min(100, Math.max(0, score))}%` }]}
          />
        </View>
        <Text style={styles.credibilityExplainer}>Reflects your report quality, publishing history, and community feedback.</Text>
      </View>

      <View style={styles.menuCard}>
        <Pressable style={styles.menuRow} onPress={() => navigation.navigate('MyReports')}>
          <Ionicons name="document-text-outline" size={20} color={theme.colors.dark} />
          <Text style={styles.menuRowText}>My Reports</Text>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.gray} />
        </Pressable>
        <View style={styles.menuDivider} />
        <Pressable
          style={styles.menuRow}
          onPress={() => (navigation.getParent() as any)?.navigate('Earnings', { screen: 'PayoutSettings' })}
        >
          <Ionicons name="card-outline" size={20} color={theme.colors.dark} />
          <Text style={styles.menuRowText}>Payout Settings</Text>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.gray} />
        </Pressable>
        <View style={styles.menuDivider} />
        <Pressable style={styles.menuRow} onPress={() => navigation.navigate('DataPrivacy')}>
          <Ionicons name="shield-checkmark-outline" size={20} color={theme.colors.dark} />
          <Text style={styles.menuRowText}>Data & Privacy</Text>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.gray} />
        </Pressable>
        <View style={styles.menuDivider} />
        <Pressable style={styles.menuRow} onPress={() => navigation.navigate('NotificationSettings')}>
          <Ionicons name="notifications-outline" size={20} color={theme.colors.dark} />
          <Text style={styles.menuRowText}>Notification Preferences</Text>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.gray} />
        </Pressable>
        <View style={styles.menuDivider} />
        <Pressable style={styles.menuRow} onPress={confirmSignOut}>
          <Ionicons name="log-out-outline" size={20} color="#DC2626" />
          <Text style={[styles.menuRowText, styles.signOutText]}>Sign Out</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { backgroundColor: theme.colors.bone, flex: 1 },
  centerWrap: { alignItems: 'center', backgroundColor: theme.colors.bone, flex: 1, justifyContent: 'center' },
  scrollContent: { padding: 16, paddingBottom: 40, paddingTop: 54 },

  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 },
  headerTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 22 },
  settingsIconButton: { alignItems: 'center', backgroundColor: theme.colors.white, borderRadius: 18, height: 36, justifyContent: 'center', width: 36 },

  card: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    borderRadius: 16,
    marginBottom: 16,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  avatarWrap: { marginBottom: 12 },
  avatarImage: { borderRadius: 40, height: 80, width: 80 },
  avatarGradient: { alignItems: 'center', borderRadius: 40, height: 80, justifyContent: 'center', width: 80 },
  avatarInitials: { color: theme.colors.white, fontFamily: theme.fonts.heading, fontSize: 26 },
  editBadge: {
    alignItems: 'center',
    backgroundColor: theme.colors.dark,
    borderColor: theme.colors.white,
    borderRadius: 11,
    borderWidth: 2,
    bottom: 0,
    height: 22,
    justifyContent: 'center',
    position: 'absolute',
    right: 0,
    width: 22,
  },
  displayName: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 18 },
  username: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13, marginTop: 2 },
  metaRow: { alignItems: 'center', flexDirection: 'row', gap: 4, marginTop: 8 },
  metaText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12 },
  metaDot: { color: theme.colors.gray, fontSize: 12 },
  tierBadge: { alignItems: 'center', borderRadius: 14, flexDirection: 'row', gap: 5, marginTop: 12, paddingHorizontal: 12, paddingVertical: 6 },
  tierBadgeText: { fontFamily: theme.fonts.bodySemiBold, fontSize: 12 },
  bio: { color: theme.colors.dark, fontFamily: theme.fonts.body, fontSize: 13, lineHeight: 18, marginTop: 14, textAlign: 'center' },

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
  statLabel: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 4, textAlign: 'center' },

  credibilityLabel: { alignSelf: 'flex-start', color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  credibilityValue: { alignSelf: 'flex-start', color: theme.colors.blue, fontFamily: theme.fonts.heading, fontSize: 30, marginTop: 2 },
  credibilityMax: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 15 },
  progressTrack: { alignSelf: 'stretch', backgroundColor: theme.colors.lightBorder, borderRadius: 5, height: 10, marginTop: 14, overflow: 'hidden' },
  progressFill: { borderRadius: 5, height: '100%' },
  credibilityExplainer: { alignSelf: 'flex-start', color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 10 },

  menuCard: { backgroundColor: theme.colors.white, borderRadius: 16, overflow: 'hidden' },
  menuRow: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 15 },
  menuRowText: { color: theme.colors.dark, flex: 1, fontFamily: theme.fonts.bodyMedium, fontSize: 14 },
  menuDivider: { backgroundColor: theme.colors.lightBorder, height: 1, marginLeft: 16 },
  signOutText: { color: '#DC2626' },
});
