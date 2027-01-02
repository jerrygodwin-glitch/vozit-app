import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { HomeStackParamList } from '../navigation/HomeStack';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { theme } from '../theme';
import { boundingBox, haversineMiles } from '../lib/distance';
import { excludeExclusiveHoldFilter } from '../lib/exclusive-hold';
import ReportCard from '../components/ReportCard';
import type { ReportCardData } from '../types/report';

type Props = NativeStackScreenProps<HomeStackParamList, 'HomeFeed'>;

// "Live" in the design mockup has no backing data — there's no live-streaming
// concept anywhere in the schema (checked directly), VozIt reports are
// uploaded video. This tab is the closest honest equivalent: newest first.
type TabKey = 'latest' | 'trending' | 'nearby' | 'following';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'latest', label: 'Live' },
  { key: 'trending', label: 'Trending' },
  { key: 'nearby', label: 'Nearby' },
  { key: 'following', label: 'Following' },
];

const PAGE_SIZE = 20;
const NEARBY_RADIUS_MILES = 50;
const NEARBY_BATCH_SIZE = 200;

const REPORT_SELECT =
  'id, title, location_name, thumbnail_url, duration_seconds, credibility_pct, gps_verified, view_count, upvotes, ai_tags, location_lat, location_lng, created_at, user:users(id, username, display_name, tier, avatar_url)';

function normalizeUser(row: any) {
  return Array.isArray(row.user) ? row.user[0] ?? null : row.user ?? null;
}

export default function HomeFeedScreen({ navigation }: Props) {
  const { session } = useAuth();
  const [activeTab, setActiveTab] = useState<TabKey>('latest');
  const [reports, setReports] = useState<ReportCardData[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState('');

  const [locationLabel, setLocationLabel] = useState('Finding you…');
  const [pushNeedsAttention, setPushNeedsAttention] = useState(false);
  const coordsRef = useRef<{ lat: number; lng: number } | null>(null);

  // Nearby has no DB-side distance sort (no PostGIS/earthdistance extension
  // on this project), so it's fetched as one sorted-by-distance batch and
  // "pages" are just slices of that already-fetched, already-filtered list.
  const nearbyAllRef = useRef<ReportCardData[]>([]);

  const pageRef = useRef(0);
  const followedIdsRef = useRef<string[] | null>(null);

  useEffect(() => {
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationLabel('Location unavailable');
        return;
      }
      try {
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        coordsRef.current = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const places = await Location.reverseGeocodeAsync({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        });
        const place = places[0];
        setLocationLabel(place ? [place.city, place.region].filter(Boolean).join(', ') : 'Unknown location');
      } catch {
        setLocationLabel('Location unavailable');
      }
    })();
  }, []);

  // The bell has no in-app notification feed to open -- VozIt's only real
  // notification channel is OS push (src/lib/push-notifications.ts on the
  // backend, NotificationSettingsScreen on the device). Re-checked on focus
  // so the dot clears right after the user enables push from that screen.
  useEffect(() => {
    const checkPushPermission = async () => {
      const { status } = await Notifications.getPermissionsAsync();
      setPushNeedsAttention(status !== 'granted');
    };
    checkPushPermission();
    const unsubscribe = navigation.addListener('focus', checkPushPermission);
    return unsubscribe;
  }, [navigation]);

  function openSearch() {
    navigation.navigate('Search');
  }

  function openNotificationSettings() {
    (navigation.getParent() as any)?.navigate('Profile', { screen: 'NotificationSettings' });
  }

  const fetchFollowedIds = useCallback(async (): Promise<string[]> => {
    if (followedIdsRef.current) return followedIdsRef.current;
    if (!session?.user?.id) return [];
    const { data } = await supabase.from('follows').select('followed_id').eq('follower_id', session.user.id);
    const ids = (data ?? []).map((r) => r.followed_id as string);
    followedIdsRef.current = ids;
    return ids;
  }, [session?.user?.id]);

  const fetchNearbyBatch = useCallback(async (): Promise<ReportCardData[]> => {
    const coords = coordsRef.current;
    if (!coords) return [];
    const box = boundingBox(coords.lat, coords.lng, NEARBY_RADIUS_MILES);
    const { data, error: err } = await supabase
      .from('reports')
      .select(REPORT_SELECT)
      .eq('status', 'published')
      .or(excludeExclusiveHoldFilter())
      .gte('location_lat', box.minLat)
      .lte('location_lat', box.maxLat)
      .gte('location_lng', box.minLng)
      .lte('location_lng', box.maxLng)
      .order('created_at', { ascending: false })
      .limit(NEARBY_BATCH_SIZE);
    if (err) throw err;
    const withDistance = (data ?? [])
      .map((row: any) => ({ ...row, user: normalizeUser(row) }) as ReportCardData)
      .filter((r) => r.location_lat != null && r.location_lng != null)
      .map((r) => ({ r, miles: haversineMiles(coords.lat, coords.lng, r.location_lat as number, r.location_lng as number) }))
      .filter((x) => x.miles <= NEARBY_RADIUS_MILES)
      .sort((a, b) => a.miles - b.miles)
      .map((x) => x.r);
    return withDistance;
  }, []);

  const loadTab = useCallback(
    async (tab: TabKey, pageNum: number): Promise<{ rows: ReportCardData[]; more: boolean }> => {
      if (tab === 'nearby') {
        if (pageNum === 0) nearbyAllRef.current = await fetchNearbyBatch();
        const all = nearbyAllRef.current;
        const slice = all.slice(pageNum * PAGE_SIZE, (pageNum + 1) * PAGE_SIZE);
        return { rows: slice, more: (pageNum + 1) * PAGE_SIZE < all.length };
      }

      let query = supabase
        .from('reports')
        .select(REPORT_SELECT)
        .eq('status', 'published')
        .or(excludeExclusiveHoldFilter());

      if (tab === 'following') {
        const followedIds = await fetchFollowedIds();
        if (followedIds.length === 0) return { rows: [], more: false };
        query = query.in('user_id', followedIds).order('created_at', { ascending: false });
      } else if (tab === 'trending') {
        query = query.order('view_count', { ascending: false });
      } else {
        query = query.order('created_at', { ascending: false });
      }

      const from = pageNum * PAGE_SIZE;
      const { data, error: err } = await query.range(from, from + PAGE_SIZE - 1);
      if (err) throw err;
      const rows = (data ?? []).map((row: any) => ({ ...row, user: normalizeUser(row) }) as ReportCardData);
      return { rows, more: rows.length === PAGE_SIZE };
    },
    [fetchFollowedIds, fetchNearbyBatch]
  );

  const runLoad = useCallback(
    async (tab: TabKey, pageNum: number, mode: 'initial' | 'refresh' | 'more') => {
      if (mode === 'initial') setLoading(true);
      if (mode === 'refresh') setRefreshing(true);
      if (mode === 'more') setLoadingMore(true);
      setError('');
      try {
        const { rows, more } = await loadTab(tab, pageNum);
        setReports((prev) => (mode === 'more' ? [...prev, ...rows] : rows));
        setHasMore(more);
        pageRef.current = pageNum;
      } catch {
        setError('Could not load reports. Pull down to try again.');
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    [loadTab]
  );

  useEffect(() => {
    followedIdsRef.current = null;
    runLoad(activeTab, 0, 'initial');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const onRefresh = useCallback(() => {
    if (activeTab === 'nearby') nearbyAllRef.current = [];
    if (activeTab === 'following') followedIdsRef.current = null;
    runLoad(activeTab, 0, 'refresh');
  }, [activeTab, runLoad]);

  const onEndReached = useCallback(() => {
    if (loading || refreshing || loadingMore || !hasMore) return;
    runLoad(activeTab, pageRef.current + 1, 'more');
  }, [activeTab, loading, refreshing, loadingMore, hasMore, runLoad]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={styles.logoWrap} pointerEvents="none">
          <Image source={require('../../assets/logo.png')} style={styles.logo} />
        </View>
        <View style={styles.headerIcons}>
          <Pressable style={styles.iconButton} onPress={openSearch}>
            <Ionicons name="search" size={22} color={theme.colors.dark} />
          </Pressable>
          <Pressable style={styles.iconButton} onPress={openNotificationSettings}>
            <Ionicons name="notifications-outline" size={22} color={theme.colors.dark} />
            {pushNeedsAttention && <View style={styles.notifDot} />}
          </Pressable>
        </View>
      </View>

      <View style={styles.locationRow}>
        <View style={styles.locationDot} />
        <Text style={styles.locationText}>Near you · {locationLabel}</Text>
      </View>

      <View style={styles.tabBar}>
        {TABS.map((tab) => {
          const active = tab.key === activeTab;
          return (
            <Pressable key={tab.key} onPress={() => setActiveTab(tab.key)} style={styles.tabItem}>
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{tab.label}</Text>
              {active && <View style={styles.tabUnderline} />}
            </Pressable>
          );
        })}
      </View>

      {loading ? (
        <View style={styles.centerFill}>
          <ActivityIndicator color={theme.colors.orange} />
        </View>
      ) : (
        <FlatList
          data={reports}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colors.orange} />}
          onEndReachedThreshold={0.4}
          onEndReached={onEndReached}
          renderItem={({ item }) => (
            <ReportCard report={item} onPress={() => navigation.navigate('ReportDetail', { reportId: item.id })} />
          )}
          ListEmptyComponent={
            <View style={styles.centerFill}>
              <Text style={styles.emptyText}>
                {error ||
                  (activeTab === 'following'
                    ? 'Follow some reporters to see their reports here.'
                    : 'No reports yet. Be the first — tap Record!')}
              </Text>
            </View>
          }
          ListFooterComponent={loadingMore ? <ActivityIndicator color={theme.colors.orange} style={styles.footerSpinner} /> : undefined}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: theme.colors.bone, flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'flex-end', minHeight: 44, paddingHorizontal: 16, paddingTop: 8, position: 'relative' },
  logoWrap: { alignItems: 'center', bottom: 0, justifyContent: 'center', left: 0, position: 'absolute', right: 0, top: 8 },
  logo: { borderRadius: 10, height: 40, width: 40 },
  headerIcons: { flexDirection: 'row', gap: 16 },
  iconButton: { position: 'relative' },
  notifDot: { backgroundColor: '#d23b2e', borderRadius: 4, height: 8, position: 'absolute', right: -1, top: -1, width: 8 },
  locationRow: { alignItems: 'center', flexDirection: 'row', gap: 6, paddingHorizontal: 16, paddingTop: 6 },
  locationDot: { backgroundColor: theme.colors.success, borderRadius: 4, height: 8, width: 8 },
  locationText: { color: theme.colors.gray, fontFamily: theme.fonts.bodyMedium, fontSize: 12 },
  tabBar: {
    borderBottomColor: theme.colors.lightBorder,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 20,
    marginTop: 12,
    paddingHorizontal: 16,
  },
  tabItem: { paddingBottom: 10 },
  tabLabel: { color: theme.colors.gray, fontFamily: theme.fonts.bodySemiBold, fontSize: 14 },
  tabLabelActive: { color: theme.colors.orange },
  tabUnderline: { backgroundColor: theme.colors.orange, borderRadius: 2, bottom: -1, height: 2, position: 'absolute', width: '100%' },
  centerFill: { alignItems: 'center', flexGrow: 1, justifyContent: 'center', paddingHorizontal: 40, paddingTop: 60 },
  emptyText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 14, textAlign: 'center' },
  listContent: { flexGrow: 1, paddingTop: 14 },
  footerSpinner: { marginVertical: 20 },
});
