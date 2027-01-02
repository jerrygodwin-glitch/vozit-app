import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { EarningsStackParamList } from '../navigation/EarningsStack';
import { theme } from '../theme';
import { authedFetch } from '../lib/api';

type Props = NativeStackScreenProps<EarningsStackParamList, 'DividendDetail'>;

type BuyerCategoryRow = { id: string; label: string; percent: number };
type DividendSummary = {
  total_all_time: number;
  total_this_month: number;
  product_count: number;
  data_points_contributed: number;
  buyer_category_breakdown: BuyerCategoryRow[];
};

// Mirrors the reporter-facing data src/app/api/earnings/dividend-summary/route.ts
// already returns (wraps the live get_dividend_summary() RPC) -- that backend
// has been wired and tested since the website build, it just never had a
// screen reading it anywhere, website included. This is the first UI for it.
export default function DividendDetailScreen({ navigation }: Props) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [data, setData] = useState<DividendSummary | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await authedFetch('/api/earnings/dividend-summary');
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not load your Ground Truth Dividend data.');
      setData(json);
    } catch (e: any) {
      Alert.alert('Could not load', e?.message || 'Could not load your Ground Truth Dividend data.');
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

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <Pressable onPress={() => navigation.goBack()} style={styles.backButton} hitSlop={10}>
          <Ionicons name="chevron-back" size={22} color={theme.colors.dark} />
        </Pressable>
        <Text style={styles.headerTitle}>Ground Truth Dividend</Text>
        <View style={{ width: 22 }} />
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
          <Text style={styles.intro}>
            Your location, motion, and environmental telemetry is bundled with other reporters' data into licensed data
            products for researchers, insurers, and other verified buyers. Earnings are split proportionally across every
            reporter who contributed to a given product.
          </Text>

          <View style={styles.statsRow}>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>All-time dividend</Text>
              <Text style={styles.statValue}>${(data?.total_all_time ?? 0).toFixed(2)}</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>This month</Text>
              <Text style={styles.statValue}>${(data?.total_this_month ?? 0).toFixed(2)}</Text>
            </View>
          </View>
          <View style={styles.statsRow}>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>Data points contributed</Text>
              <Text style={styles.statValue}>{(data?.data_points_contributed ?? 0).toLocaleString()}</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>Products included in</Text>
              <Text style={styles.statValue}>{data?.product_count ?? 0}</Text>
            </View>
          </View>

          <Text style={styles.sectionHeading}>Who's buying your data</Text>
          {!data?.buyer_category_breakdown?.length ? (
            <Text style={styles.emptyText}>
              No data sales yet. Once your contributions are included in a licensed data product, your share by buyer type
              will show up here.
            </Text>
          ) : (
            data.buyer_category_breakdown.map((row) => (
              <View key={row.id} style={styles.categoryRow}>
                <View style={styles.categoryHeaderRow}>
                  <Text style={styles.categoryLabel}>{row.label}</Text>
                  <Text style={styles.categoryPercent}>{row.percent.toFixed(0)}%</Text>
                </View>
                <View style={styles.categoryTrack}>
                  <View style={[styles.categoryFill, { width: `${Math.min(100, Math.max(0, row.percent))}%` }]} />
                </View>
              </View>
            ))
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { backgroundColor: theme.colors.bone, flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingBottom: 14, paddingHorizontal: 16, paddingTop: 54 },
  backButton: {},
  headerTitle: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 17 },
  centerWrap: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  scrollContent: { padding: 16, paddingBottom: 40 },

  intro: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, lineHeight: 18, marginBottom: 18 },

  statsRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  statCard: {
    backgroundColor: theme.colors.white,
    borderRadius: 14,
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  statLabel: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11 },
  statValue: { color: theme.colors.dark, fontFamily: theme.fonts.heading, fontSize: 20, marginTop: 4 },

  sectionHeading: { color: theme.colors.dark, fontFamily: theme.fonts.headingMedium, fontSize: 16, marginBottom: 10, marginTop: 10 },
  emptyText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 13, lineHeight: 19 },

  categoryRow: {
    backgroundColor: theme.colors.white,
    borderRadius: 14,
    marginBottom: 8,
    padding: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
  },
  categoryHeaderRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  categoryLabel: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  categoryPercent: { color: '#14B8A6', fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  categoryTrack: { backgroundColor: theme.colors.lightBorder, borderRadius: 4, height: 8, overflow: 'hidden', width: '100%' },
  categoryFill: { backgroundColor: '#14B8A6', borderRadius: 4, height: '100%' },
});
