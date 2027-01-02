import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { HomeStackParamList } from '../navigation/HomeStack';
import { theme } from '../theme';
import { authedFetch } from '../lib/api';
import ReportCard from '../components/ReportCard';
import type { ReportCardData } from '../types/report';

type Props = NativeStackScreenProps<HomeStackParamList, 'Search'>;

// Mirrors the website's /search page filters exactly (src/app/search/page.tsx)
// -- same four pills, same sort values, same /api/reports query it calls.
const FILTERS = [
  { label: 'All', sort: 'recent' },
  { label: 'Latest', sort: 'recent' },
  { label: 'Trending', sort: 'trending' },
  { label: 'Credible', sort: 'credible' },
] as const;

function normalizeUser(row: any) {
  return Array.isArray(row.user) ? row.user[0] ?? null : row.user ?? null;
}

export default function SearchScreen({ navigation }: Props) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['label']>('All');
  const [results, setResults] = useState<ReportCardData[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runSearch = useCallback(async (query: string, sort: string) => {
    setLoading(true);
    try {
      const res = await authedFetch(`/api/reports?q=${encodeURIComponent(query)}&sort=${sort}&limit=30`);
      const data = await res.json();
      const rows = (data.reports || []).map((r: any) => ({ ...r, user: normalizeUser(r) }));
      setResults(rows);
    } catch {
      setResults([]);
    }
    setSearched(true);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!q.trim()) {
      setResults([]);
      setSearched(false);
      return;
    }
    const sort = FILTERS.find((f) => f.label === filter)?.sort || 'recent';
    debounceRef.current = setTimeout(() => runSearch(q.trim(), sort), 350);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [q, filter, runSearch]);

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.dark} />
        </Pressable>
        <View style={styles.inputWrap}>
          <Ionicons name="search" size={18} color={theme.colors.gray} style={styles.inputIcon} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Search reports..."
            placeholderTextColor={theme.colors.gray}
            style={styles.input}
            autoFocus
            returnKeyType="search"
          />
        </View>
      </View>

      <View style={styles.filterRow}>
        {FILTERS.map((f) => {
          const active = f.label === filter;
          return (
            <Pressable key={f.label} onPress={() => setFilter(f.label)} style={[styles.filterPill, active && styles.filterPillActive]}>
              <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>{f.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {!q.trim() ? (
        <View style={styles.centerFill}>
          <Ionicons name="search" size={40} color={theme.colors.lightBorder} />
          <Text style={styles.emptyText}>Search for eyewitness reports</Text>
        </View>
      ) : loading ? (
        <View style={styles.centerFill}>
          <ActivityIndicator color={theme.colors.orange} />
        </View>
      ) : searched && results.length === 0 ? (
        <View style={styles.centerFill}>
          <Text style={styles.emptyEmoji}>🤷</Text>
          <Text style={styles.emptyText}>No reports match "{q}"</Text>
        </View>
      ) : (
        <FlatList
          data={results}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <ReportCard report={item} onPress={() => navigation.navigate('ReportDetail', { reportId: item.id })} />
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: theme.colors.bone, flex: 1, paddingTop: 54 },
  header: { alignItems: 'center', flexDirection: 'row', gap: 8, paddingHorizontal: 12 },
  backButton: { alignItems: 'center', height: 36, justifyContent: 'center', width: 36 },
  inputWrap: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    borderRadius: 12,
    flex: 1,
    flexDirection: 'row',
    paddingHorizontal: 12,
  },
  inputIcon: { marginRight: 8 },
  input: { color: theme.colors.dark, flex: 1, fontFamily: theme.fonts.body, fontSize: 15, paddingVertical: 10 },
  filterRow: { flexDirection: 'row', gap: 6, marginTop: 14, paddingHorizontal: 16 },
  filterPill: { backgroundColor: theme.colors.white, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 6 },
  filterPillActive: { backgroundColor: '#FEF3E6' },
  filterPillText: { color: theme.colors.gray, fontFamily: theme.fonts.bodyMedium, fontSize: 13 },
  filterPillTextActive: { color: theme.colors.orange },
  centerFill: { alignItems: 'center', flexGrow: 1, gap: 10, justifyContent: 'center', paddingHorizontal: 40, paddingTop: 60 },
  emptyEmoji: { fontSize: 40 },
  emptyText: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 14, textAlign: 'center' },
  listContent: { flexGrow: 1, paddingTop: 16 },
});
