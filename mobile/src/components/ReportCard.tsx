import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../theme';
import { formatRelativeTime } from '../lib/time';
import { TIERS } from '../lib/tiers';
import type { ReportCardData } from '../types/report';
import Avatar from './Avatar';

function tierInfo(tier: string | undefined) {
  return TIERS.find((t) => t.tier === tier) ?? TIERS[0];
}

function formatDuration(seconds: number | null): string {
  if (!seconds || seconds <= 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

// 48200 -> "48.2K" -- same compact style the website's feed/report pages use.
function formatViewCount(n: number): string {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

// The design spec's "verification_score" and "is_live" fields don't exist on
// the real reports table (checked information_schema directly) — gps_verified
// is the closest real signal for the "Verified" badge. There's no live-
// streaming concept in this schema at all; VozIt reports are uploaded video,
// not live streams, so no live badge is rendered here.
export default function ReportCard({ report, onPress }: { report: ReportCardData; onPress: () => void }) {
  const t = tierInfo(report.user?.tier);

  return (
    <Pressable style={styles.card} onPress={onPress}>
      <View style={styles.thumbWrap}>
        <View style={styles.thumbGradient} />
        {!!report.thumbnail_url && (
          <Image source={{ uri: report.thumbnail_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        )}
        <View style={styles.playOverlay}>
          <Ionicons name="play" size={20} color={theme.colors.white} style={{ marginLeft: 2 }} />
        </View>
        {report.gps_verified && (
          <View style={styles.verifiedBadge}>
            <Ionicons name="checkmark-circle" size={12} color={theme.colors.white} />
            <Text style={styles.verifiedText}>Verified</Text>
          </View>
        )}
        <View style={styles.durationBadge}>
          <Text style={styles.durationText}>{formatDuration(report.duration_seconds)}</Text>
        </View>
      </View>

      <Text style={styles.headline} numberOfLines={2}>
        {report.title}
      </Text>

      <View style={styles.footerRow}>
        <Avatar name={report.user?.display_name ?? '?'} url={report.user?.avatar_url} size={28} />
        <View style={styles.footerText}>
          <Text style={styles.reporterLine} numberOfLines={1}>
            {report.user?.display_name ?? 'Unknown reporter'} · <Text style={[styles.tier, { color: t.color }]}>{t.label}</Text>
          </Text>
          <Text style={styles.metaLine}>
            {formatRelativeTime(report.created_at)} · {report.location_name}
            {report.view_count > 0 ? ` · ${formatViewCount(report.view_count)} views` : ''}
          </Text>
        </View>
      </View>

      <View style={styles.statsRow}>
        <Text style={styles.upvotes}>▲ {report.upvotes ?? 0}</Text>
        <Text style={styles.credibility}>{Math.round(report.credibility_pct ?? 80)}% credibility</Text>
        <View style={[styles.tierBadge, { backgroundColor: t.bg }]}>
          <Text style={[styles.tierBadgeText, { color: t.color }]}>★ {t.label}</Text>
        </View>
      </View>

      {!!report.ai_tags?.length && (
        <View style={styles.tagsRow}>
          {report.ai_tags.slice(0, 4).map((tag) => (
            <Text key={tag} style={styles.tag}>
              #{tag}
            </Text>
          ))}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colors.white,
    borderRadius: 16,
    elevation: 2,
    marginBottom: 14,
    marginHorizontal: 16,
    overflow: 'hidden',
    paddingBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
  },
  thumbWrap: { aspectRatio: 16 / 9, backgroundColor: theme.colors.dark },
  thumbGradient: { ...StyleSheet.absoluteFill, backgroundColor: '#2a2a2a' },
  playOverlay: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: 24,
    height: 48,
    justifyContent: 'center',
    left: '50%',
    marginLeft: -24,
    marginTop: -24,
    position: 'absolute',
    top: '50%',
    width: 48,
  },
  verifiedBadge: {
    alignItems: 'center',
    backgroundColor: theme.colors.blue,
    borderRadius: 10,
    flexDirection: 'row',
    gap: 4,
    left: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    position: 'absolute',
    top: 10,
  },
  verifiedText: { color: theme.colors.white, fontFamily: theme.fonts.bodySemiBold, fontSize: 11 },
  durationBadge: {
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 6,
    bottom: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
    position: 'absolute',
    right: 10,
  },
  durationText: { color: theme.colors.white, fontFamily: theme.fonts.bodyMedium, fontSize: 11 },
  headline: {
    color: theme.colors.dark,
    fontFamily: theme.fonts.headingMedium,
    fontSize: 15,
    marginTop: 12,
    paddingHorizontal: 14,
  },
  footerRow: { alignItems: 'center', flexDirection: 'row', gap: 10, marginTop: 10, paddingHorizontal: 14 },
  footerText: { flex: 1 },
  reporterLine: { color: theme.colors.dark, fontFamily: theme.fonts.bodyMedium, fontSize: 13 },
  tier: { color: theme.colors.orange, fontFamily: theme.fonts.bodySemiBold },
  metaLine: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, marginTop: 2 },
  statsRow: { alignItems: 'center', flexDirection: 'row', gap: 8, marginTop: 8, paddingHorizontal: 14 },
  upvotes: { color: theme.colors.success, fontFamily: theme.fonts.bodySemiBold, fontSize: 12 },
  credibility: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12 },
  tierBadge: { borderRadius: 8, marginLeft: 'auto', paddingHorizontal: 6, paddingVertical: 2 },
  tierBadgeText: { fontFamily: theme.fonts.bodySemiBold, fontSize: 10 },
  tagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10, paddingHorizontal: 14 },
  tag: { color: theme.colors.blue, fontFamily: theme.fonts.bodyMedium, fontSize: 12 },
});
