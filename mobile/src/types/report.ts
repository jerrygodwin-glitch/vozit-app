export type ReportCardData = {
  id: string;
  title: string;
  location_name: string;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  credibility_pct: number;
  gps_verified: boolean;
  view_count: number;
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
