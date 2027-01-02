export type ReportCardData = {
  id: string;
  title: string;
  location_name: string;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  credibility_pct: number;
  gps_verified: boolean;
  view_count: number;
  upvotes: number;
  ai_tags: string[] | null;
  location_lat: number | null;
  location_lng: number | null;
  created_at: string;
  user: {
    id: string;
    username: string;
    display_name: string;
    tier: string;
    avatar_url: string | null;
  } | null;
};

// Superset of ReportCardData for the single-report screen -- everything the
// website's /report/[id] page shows outside of the deferred features (live
// translation, corroboration, field notes, series/story grouping, mid-roll
// ads, gore blur). See ReportDetailScreen.tsx for which fields back what.
export type ReportDetailData = ReportCardData & {
  who: string | null;
  what: string | null;
  where_text: string | null;
  when_happened: string | null;
  why: string | null;
  playback_id: string | null;
  watermark_applied: boolean;
  watermarked_url: string | null;
  upvotes: number;
  downvotes: number;
  user_id: string;
  exclusive_hold_until: string | null;
  user: {
    id: string;
    username: string;
    display_name: string;
    tier: string;
    avatar_url: string | null;
    credibility_score: number | null;
  } | null;
};
