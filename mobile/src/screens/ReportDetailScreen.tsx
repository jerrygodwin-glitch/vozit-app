import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, SafeAreaView, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import type { VideoPlayer } from 'expo-video';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { HomeStackParamList } from '../navigation/HomeStack';
import { supabase } from '../lib/supabase';
import { API_BASE, authedFetch } from '../lib/api';
import { isExclusivelyHeld } from '../lib/exclusive-hold';
import { TIERS } from '../lib/tiers';
import { theme } from '../theme';
import Avatar from '../components/Avatar';
import type { ReportDetailData } from '../types/report';

type Props = NativeStackScreenProps<HomeStackParamList, 'ReportDetail'>;

// Mirrors the website's /report/[id] select (src/app/report/[id]/page.tsx),
// minus the `assignment` join, which that page fetches but never renders.
const REPORT_SELECT = `
  id, title, location_name, location_lat, location_lng, thumbnail_url,
  duration_seconds, credibility_pct, gps_verified, view_count, upvotes, downvotes,
  ai_tags, created_at, who, what, where_text, when_happened, why, playback_id,
  watermark_applied, watermarked_url, user_id, exclusive_hold_until,
  user:users(id, username, display_name, tier, avatar_url, credibility_score)
`;

// 48200 -> "48.2K" -- same compact style the website uses.
function formatViewCount(n: number): string {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

function tierInfo(tier: string | undefined) {
  return TIERS.find((x) => x.tier === tier) ?? TIERS[0];
}

// Same 7-position drift pattern as the website's live overlay
// (src/app/report/[id]/ReportDetailClient.tsx) -- anti-scraping: hard to
// crop out consistently if it never sits still.
const FLOAT_POSITIONS: { left?: string; right?: string; top: string }[] = [
  { left: '8%', top: '15%' },
  { right: '10%', top: '22%' },
  { left: '15%', top: '40%' },
  { right: '6%', top: '45%' },
  { left: '40%', top: '12%' },
  { left: '30%', top: '38%' },
  { right: '22%', top: '18%' },
];

const FLAG_REASONS: { v: string; l: string }[] = [
  { v: 'fake_or_ai_generated', l: 'Looks AI-generated / deepfake' },
  { v: 'recycled_footage', l: 'Old footage passed off as new' },
  { v: 'wrong_location_or_time', l: 'Wrong location or time' },
  { v: 'explicit_content', l: 'Explicit or inappropriate content' },
  { v: 'hateful_content', l: 'Hateful or discriminatory content' },
  { v: 'other', l: 'Other' },
];

// Padding the container had zero visible effect (confirmed directly,
// across multiple inset sources) -- React Native's absolutely positioned
// children ignore their parent's padding, unlike the web, so the
// status-bar offset has to be baked into each badge's own `top` value
// instead (done by the caller via `renderOverlay(topInset)`). The inset
// itself comes from `useSafeAreaInsets()` read in the parent and passed
// down as `topInset` -- `expo-constants`'s `statusBarHeight` was tried
// first but is set once by Expo Go's own container at launch, not
// measured per screen, so it was reporting a stale/wrong number.
function FullscreenVideoContent({
  player,
  renderOverlay,
  topInset,
  onClose,
}: {
  player: VideoPlayer;
  renderOverlay: (topInset: number) => React.ReactNode;
  topInset: number;
  onClose: () => void;
}) {
  return (
    <View style={styles.fullscreenContainer}>
      <VideoView
        style={styles.videoFill}
        player={player}
        nativeControls
        contentFit="contain"
        fullscreenOptions={{ enable: false }}
      />
      {renderOverlay(topInset + 10)}
      <Pressable
        onPress={onClose}
        style={[styles.collapseButton, { top: topInset + 46 }]}
        hitSlop={10}
      >
        <Ionicons name="contract" size={20} color="#fff" />
      </Pressable>
    </View>
  );
}

// Parity scope for this screen: real video playback, thumbnails, the 5 W's,
// credibility/tier/verified badge, voting, share, and flagging -- the same
// things most viewers of a report actually use. Deliberately NOT ported yet
// (each is its own sizable feature, tracked separately): live translation,
// multi-reporter corroboration, confirmed/contradicted community badges,
// series "ongoing story" grouping, Field Notes, mid-roll ads, the gore-blur
// overlay, and the live anti-scraping watermark overlay (the baked-in
// watermarked_url file, when present, already covers the branding that
// overlay exists for).
export default function ReportDetailScreen({ route, navigation }: Props) {
  const { reportId } = route.params;
  const [report, setReport] = useState<ReportDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [heldUntil, setHeldUntil] = useState<string | null>(null);

  const [voted, setVoted] = useState<'up' | 'down' | null>(null);
  const [votes, setVotes] = useState({ up: 0, down: 0 });
  const [voteMsg, setVoteMsg] = useState('');
  const [viewCount, setViewCount] = useState(0);
  const [showFlagMenu, setShowFlagMenu] = useState(false);
  const [flagged, setFlagged] = useState(false);
  const [flagMsg, setFlagMsg] = useState('');
  const [firstFrameRendered, setFirstFrameRendered] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const insets = useSafeAreaInsets();

  // Must be called unconditionally (before the loading/notFound/held early
  // returns below), so this is computed straight off `report` rather than
  // reusing the `videoUri` derived further down after those returns.
  const videoUri = report
    ? report.watermark_applied && report.watermarked_url
      ? report.watermarked_url
      : report.playback_id
      ? `https://stream.mux.com/${report.playback_id}.m3u8`
      : null
    : null;
  const player = useVideoPlayer(videoUri, (p) => {
    p.loop = false;
    // Matches the website's <video autoPlay muted> -- phones (like
    // browsers) block autoplay with sound, so it starts muted and the
    // viewer can unmute from the native controls bar.
    p.muted = true;
    // Default is 0 (disabled) -- needed so `timeUpdate` actually fires,
    // which drives the floating-stamp drift and end-card timing below.
    p.timeUpdateEventInterval = 0.5;
    p.play();
  });
  const { currentTime } = useEvent(player, 'timeUpdate', { currentTime: 0, currentLiveTimestamp: null, currentOffsetFromLive: null, bufferedPosition: 0 });
  const duration = player.duration || 0;
  const showEndCard = duration > 0 && currentTime >= duration - 1.5;
  const floatPos = FLOAT_POSITIONS[Math.floor(currentTime / 4) % FLOAT_POSITIONS.length];
  // Mirrors the website's showLiveOverlay: once the watermark worker has
  // burned the username/VozIt branding into the actual file, this live
  // DOM-style overlay has nothing left to add -- and drawing both at once
  // doubles up the same text on screen.
  const showLiveOverlay = !(report?.watermark_applied && report?.watermarked_url);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const { data, error } = await supabase.from('reports').select(REPORT_SELECT).eq('id', reportId).single();
      if (cancelled) return;
      if (error || !data) {
        setNotFound(true);
        setLoading(false);
        return;
      }
      const row = {
        ...data,
        user: Array.isArray((data as any).user) ? (data as any).user[0] ?? null : (data as any).user ?? null,
      } as ReportDetailData;
      if (isExclusivelyHeld(row.exclusive_hold_until)) {
        setHeldUntil(row.exclusive_hold_until);
        setLoading(false);
        return;
      }
      setReport(row);
      setVotes({ up: row.upvotes ?? 0, down: row.downvotes ?? 0 });
      setViewCount(row.view_count ?? 0);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [reportId]);

  // Same de-dupe approach as the website's per-tab sessionStorage guard isn't
  // meaningful here (no shared session storage across screens), but the
  // server already de-dupes per IP+report, so a plain call on each visit is
  // fine -- it just won't double-count within one viewing.
  useEffect(() => {
    fetch(`${API_BASE}/api/reports/view`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ report_id: reportId }),
    })
      .then((res) => res.json())
      .then((d) => {
        if (typeof d?.view_count === 'number') setViewCount(d.view_count);
      })
      .catch(() => {});
  }, [reportId]);

  async function vote(direction: 'up' | 'down') {
    if (!report || voted === direction) return;
    const prevVoted = voted;
    const prevVotes = votes;
    setVoted(direction);
    setVotes((v) => ({ up: v.up + (direction === 'up' ? 1 : 0), down: v.down + (direction === 'down' ? 1 : 0) }));
    try {
      const res = await authedFetch('/api/votes', {
        method: 'POST',
        body: JSON.stringify({ report_id: report.id, value: direction === 'up' ? 1 : -1 }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setVoted(prevVoted);
        setVotes(prevVotes);
        setVoteMsg('Could not record your vote — please try again.');
        setTimeout(() => setVoteMsg(''), 4000);
      } else if (typeof data?.upvotes === 'number') {
        setVotes({ up: data.upvotes, down: data.downvotes });
      }
    } catch {
      setVoted(prevVoted);
      setVotes(prevVotes);
      setVoteMsg('Could not record your vote — check your connection and try again.');
      setTimeout(() => setVoteMsg(''), 4000);
    }
  }

  async function flag(reason: string) {
    if (!report) return;
    try {
      const res = await authedFetch('/api/reports/flag', {
        method: 'POST',
        body: JSON.stringify({ report_id: report.id, reason }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) {
        setFlagMsg(d?.error || 'Could not flag this report');
        return;
      }
      setFlagged(true);
      setShowFlagMenu(false);
      setFlagMsg('Thanks — this helps other viewers.');
    } catch (e: any) {
      setFlagMsg(e.message || 'Could not flag this report');
    }
  }

  async function onShare() {
    if (!report) return;
    const url = `https://www.vozit.net/report/${report.id}`;
    try {
      await Share.share({ message: `${report.title} — ${report.location_name}\n${url}`, url, title: report.title });
    } catch {}
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.centerFill}>
        <ActivityIndicator color={theme.colors.orange} />
      </SafeAreaView>
    );
  }

  if (notFound) {
    return (
      <SafeAreaView style={styles.messageScreen}>
        <Pressable onPress={() => navigation.goBack()} style={styles.messageBack}>
          <Ionicons name="chevron-back" size={22} color={theme.colors.white} />
        </Pressable>
        <Text style={styles.messageTitle}>Report not found</Text>
        <Text style={styles.messageBody}>This report may have been removed or doesn't exist.</Text>
      </SafeAreaView>
    );
  }

  if (heldUntil) {
    return (
      <SafeAreaView style={styles.messageScreen}>
        <Pressable onPress={() => navigation.goBack()} style={styles.messageBack}>
          <Ionicons name="chevron-back" size={22} color={theme.colors.white} />
        </Pressable>
        <Text style={styles.messageTitle}>Exclusively licensed</Text>
        <Text style={styles.messageBody}>
          This report is temporarily unavailable under an active exclusive license, until{' '}
          {new Date(heldUntil).toLocaleString()}.
        </Text>
      </SafeAreaView>
    );
  }

  if (!report) return null;

  const t = tierInfo(report.user?.tier);

  const fiveWs = [
    { l: 'WHO', v: report.who, c: '#B53D0F' },
    { l: 'WHAT', v: report.what, c: '#1565C0' },
    { l: 'WHERE', v: report.where_text || report.location_name, c: '#085041' },
    { l: 'WHEN', v: report.when_happened ? new Date(report.when_happened).toLocaleString() : '', c: '#854F0B' },
    { l: 'WHY', v: report.why, c: '#993556' },
  ].filter((w) => !!w.v);

  // Shared between the in-page player and the fullscreen Modal below, so
  // the branding/watermark overlay is never lost -- unlike the website,
  // where tapping into the OS's native video fullscreen is "a hard
  // OS-level wall no webpage can draw over" (see ReportDetailClient.tsx).
  // A plain RN Modal stays inside our own view hierarchy, so there's no
  // such wall here: the native per-platform fullscreen button is turned
  // off (fullscreenOptions.enable: false) and this custom expand/collapse
  // button takes its place instead.
  //
  // A function rather than a plain node: React Native's absolutely
  // positioned children ignore their parent's padding (confirmed
  // directly -- padding the fullscreen container's top had zero visible
  // effect), so clearing the status bar in the Modal has to be done by
  // offsetting these badges' own `top` value instead, via `topInset`.
  const renderOverlay = (topInset: number) => (
    <>
      {showLiveOverlay && (
        <View style={[styles.overlayCornerLeft, { top: topInset + 8 }]} pointerEvents="none">
          <Text style={styles.overlayBrand}>VozIt!</Text>
          <Text style={styles.overlayCornerText} numberOfLines={1}>
            @{report.user?.username} · I was there...
          </Text>
        </View>
      )}
      {showLiveOverlay && (
        <View style={[styles.overlayCornerRight, { top: topInset + 8 }]} pointerEvents="none">
          <Text style={styles.overlayTierBadge}>★ {t.label}</Text>
        </View>
      )}
      {showLiveOverlay && !showEndCard && (
        <View style={[styles.overlayStamp, floatPos]} pointerEvents="none">
          <Text style={styles.overlayStampText}>VozIt! — I was there...</Text>
        </View>
      )}
      {showLiveOverlay && showEndCard && (
        <View style={styles.endCard} pointerEvents="none">
          <Image source={require('../../assets/logo.png')} style={styles.endCardLogo} />
          <Text style={styles.endCardTagline}>I was there...</Text>
          <Text style={styles.endCardUrl}>vozit.net</Text>
        </View>
      )}
    </>
  );

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={() => navigation.goBack()} style={styles.headerBack}>
          <Ionicons name="chevron-back" size={22} color={theme.colors.dark} />
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {report.title}
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {videoUri ? (
          <View style={styles.video}>
            <VideoView
              style={styles.videoFill}
              player={player}
              nativeControls
              contentFit="contain"
              fullscreenOptions={{ enable: false }}
              onFirstFrameRender={() => setFirstFrameRendered(true)}
            />
            {!firstFrameRendered && report.thumbnail_url && (
              <Image
                source={{ uri: report.thumbnail_url }}
                style={styles.videoFill}
                resizeMode="contain"
              />
            )}
            {renderOverlay(0)}
            <Pressable onPress={() => setIsFullscreen(true)} style={styles.expandButton} hitSlop={10}>
              <Ionicons name="expand" size={16} color="#fff" />
            </Pressable>
          </View>
        ) : (
          <View style={[styles.video, styles.videoProcessing]}>
            <Text style={styles.videoProcessingText}>Video processing…</Text>
          </View>
        )}

        {videoUri && (
          <Modal
            visible={isFullscreen}
            animationType="fade"
            onRequestClose={() => setIsFullscreen(false)}
            supportedOrientations={['portrait', 'landscape']}
          >
            <FullscreenVideoContent
              player={player}
              renderOverlay={renderOverlay}
              topInset={insets.top}
              onClose={() => setIsFullscreen(false)}
            />
          </Modal>
        )}

        <View style={styles.body}>
          <Text style={styles.metaLine}>
            {report.location_name} · {new Date(report.created_at).toLocaleDateString()}
            {viewCount > 0 ? ` · ${formatViewCount(viewCount)} views` : ''}
          </Text>

          {fiveWs.length > 0 && (
            <View style={styles.fiveWBox}>
              {fiveWs.map((w) => (
                <View key={w.l} style={styles.fiveWRow}>
                  <Text style={[styles.fiveWLabel, { color: w.c }]}>{w.l}</Text>
                  <Text style={styles.fiveWValue}>{w.v}</Text>
                </View>
              ))}
            </View>
          )}

          {!!report.ai_tags?.length && (
            <View style={styles.tagsRow}>
              {report.ai_tags.slice(0, 6).map((tag) => (
                <Text key={tag} style={styles.tag}>
                  #{tag}
                </Text>
              ))}
            </View>
          )}

          <View style={styles.reporterRow}>
            <Avatar name={report.user?.display_name ?? '?'} url={report.user?.avatar_url} size={36} />
            <View style={styles.reporterText}>
              <Text style={styles.reporterName}>
                @{report.user?.username}{' '}
                <Text style={[styles.tierBadge, { backgroundColor: t.bg, color: t.color }]}> ★ {t.label} </Text>
              </Text>
              <Text style={styles.credibility}>{Math.round(report.credibility_pct ?? 80)}% credibility</Text>
            </View>
            <Pressable
              onPress={() => vote('up')}
              style={[styles.voteButton, voted === 'up' && styles.voteButtonUpActive]}
            >
              <Text style={[styles.voteButtonText, voted === 'up' && { color: '#085041' }]}>▲ {votes.up}</Text>
            </Pressable>
            <Pressable
              onPress={() => vote('down')}
              style={[styles.voteButton, voted === 'down' && styles.voteButtonDownActive]}
            >
              <Text style={[styles.voteButtonText, voted === 'down' && { color: '#DC2626' }]}>▼ {votes.down}</Text>
            </Pressable>
          </View>
          {!!voteMsg && <Text style={styles.voteMsg}>{voteMsg}</Text>}

          <Pressable onPress={onShare} style={styles.shareButton}>
            <Ionicons name="share-social-outline" size={16} color={theme.colors.dark} />
            <Text style={styles.shareButtonText}>Share</Text>
          </Pressable>

          <View style={styles.flagSection}>
            {flagged || flagMsg ? (
              <Text style={styles.flagMsg}>{flagMsg}</Text>
            ) : showFlagMenu ? (
              <View style={styles.flagMenu}>
                <Text style={styles.flagMenuTitle}>What's the concern?</Text>
                {FLAG_REASONS.map((o) => (
                  <Pressable key={o.v} onPress={() => flag(o.v)} style={styles.flagOption}>
                    <Text style={styles.flagOptionText}>{o.l}</Text>
                  </Pressable>
                ))}
                <Pressable onPress={() => setShowFlagMenu(false)}>
                  <Text style={styles.flagCancel}>Cancel</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable onPress={() => setShowFlagMenu(true)}>
                <Text style={styles.flagLink}>🚩 Flag this report</Text>
              </Pressable>
            )}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: theme.colors.bone, flex: 1 },
  centerFill: { alignItems: 'center', backgroundColor: theme.colors.bone, flex: 1, justifyContent: 'center' },
  header: {
    alignItems: 'center',
    backgroundColor: theme.colors.white,
    borderBottomColor: theme.colors.lightBorder,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  headerBack: { padding: 4 },
  headerTitle: { color: theme.colors.dark, flex: 1, fontFamily: theme.fonts.headingMedium, fontSize: 15 },
  scrollContent: { paddingBottom: 60 },
  video: { aspectRatio: 16 / 9, backgroundColor: '#0a1e30', width: '100%' },
  videoFill: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
  videoProcessing: { alignItems: 'center', justifyContent: 'center' },
  overlayCornerLeft: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: 6,
    flexDirection: 'row',
    gap: 5,
    left: 8,
    maxWidth: '72%',
    paddingHorizontal: 8,
    paddingVertical: 4,
    position: 'absolute',
    top: 8,
  },
  overlayCornerRight: {
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    position: 'absolute',
    right: 8,
    top: 8,
  },
  overlayBrand: { color: theme.colors.orange, fontFamily: theme.fonts.headingMedium, fontSize: 12 },
  overlayCornerText: { color: 'rgba(255,255,255,0.85)', flexShrink: 1, fontFamily: theme.fonts.body, fontSize: 11 },
  overlayTierBadge: { color: '#fff', fontFamily: theme.fonts.headingMedium, fontSize: 10 },
  overlayStamp: {
    backgroundColor: 'rgba(254,61,7,0.18)',
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    position: 'absolute',
  },
  overlayStampText: {
    color: 'rgba(255,255,255,0.5)',
    fontFamily: theme.fonts.body,
    fontSize: 11,
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  endCard: {
    alignItems: 'center',
    backgroundColor: theme.colors.orange,
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  endCardLogo: { borderRadius: 24, height: 112, width: 112 },
  endCardTagline: {
    color: 'rgba(255,255,255,0.92)',
    fontFamily: theme.fonts.body,
    fontSize: 15,
    fontStyle: 'italic',
    marginTop: 6,
  },
  endCardUrl: { color: 'rgba(255,255,255,0.4)', fontFamily: theme.fonts.body, fontSize: 11, marginTop: 10 },
  expandButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: 14,
    height: 28,
    justifyContent: 'center',
    position: 'absolute',
    right: 8,
    top: 38,
    width: 28,
  },
  fullscreenContainer: { backgroundColor: '#000', flex: 1, justifyContent: 'center' },
  collapseButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: 18,
    height: 36,
    justifyContent: 'center',
    position: 'absolute',
    right: 14,
    top: 14,
    width: 36,
  },
  videoProcessingText: { color: 'rgba(255,255,255,0.4)', fontFamily: theme.fonts.body, fontSize: 13 },
  body: { padding: 16 },
  metaLine: { color: theme.colors.blue, fontFamily: theme.fonts.bodyMedium, fontSize: 12, marginBottom: 12 },
  fiveWBox: {
    backgroundColor: '#fafafa',
    borderColor: theme.colors.lightBorder,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 16,
    padding: 14,
  },
  fiveWRow: { flexDirection: 'row', gap: 10, marginBottom: 8 },
  fiveWLabel: { fontFamily: theme.fonts.bodyBold, fontSize: 10, width: 42 },
  fiveWValue: { color: theme.colors.dark, flex: 1, fontFamily: theme.fonts.body, fontSize: 13, lineHeight: 18 },
  tagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  tag: { color: theme.colors.blue, fontFamily: theme.fonts.bodyMedium, fontSize: 12 },
  reporterRow: {
    alignItems: 'center',
    borderBottomColor: theme.colors.lightBorder,
    borderBottomWidth: 1,
    borderTopColor: theme.colors.lightBorder,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 14,
  },
  reporterText: { flex: 1 },
  reporterName: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  tierBadge: { borderRadius: 4, fontFamily: theme.fonts.bodySemiBold, fontSize: 9, overflow: 'hidden', paddingHorizontal: 5 },
  credibility: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, marginTop: 2 },
  voteButton: {
    borderColor: theme.colors.lightBorder,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  voteButtonUpActive: { backgroundColor: '#ECFDF5' },
  voteButtonDownActive: { backgroundColor: '#FEF2F2' },
  voteButtonText: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 13 },
  voteMsg: { color: '#DC2626', fontFamily: theme.fonts.body, fontSize: 12, marginTop: 8, textAlign: 'center' },
  shareButton: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderColor: theme.colors.lightBorder,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    marginTop: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  shareButtonText: { color: theme.colors.dark, fontFamily: theme.fonts.bodyMedium, fontSize: 13 },
  flagSection: { marginTop: 20 },
  flagMsg: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 12, textAlign: 'center' },
  flagLink: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11, textDecorationLine: 'underline' },
  flagMenu: { borderColor: theme.colors.lightBorder, borderRadius: 10, borderWidth: 1, padding: 12 },
  flagMenuTitle: { color: theme.colors.dark, fontFamily: theme.fonts.bodySemiBold, fontSize: 12, marginBottom: 8 },
  flagOption: {
    borderColor: theme.colors.lightBorder,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  flagOptionText: { color: theme.colors.dark, fontFamily: theme.fonts.body, fontSize: 12 },
  flagCancel: { color: theme.colors.gray, fontFamily: theme.fonts.body, fontSize: 11 },
  messageScreen: { backgroundColor: theme.colors.deepBlue, flex: 1, justifyContent: 'center', paddingHorizontal: 32 },
  messageBack: { left: 16, position: 'absolute', top: 16 },
  messageTitle: { color: theme.colors.white, fontFamily: theme.fonts.heading, fontSize: 20, marginBottom: 8, textAlign: 'center' },
  messageBody: { color: 'rgba(255,255,255,0.7)', fontFamily: theme.fonts.body, fontSize: 13, textAlign: 'center' },
});
