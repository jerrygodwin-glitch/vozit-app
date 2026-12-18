-- Adds the "follows" table the mobile Home Feed's Following tab needs.
-- Nothing in the existing schema created this -- confirmed by querying
-- information_schema directly before writing this migration.

CREATE TABLE public.follows (
  follower_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  followed_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followed_id),
  CHECK (follower_id <> followed_id)
);

CREATE INDEX idx_follows_followed ON public.follows(followed_id);

ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;

-- Follower/following lists are public (same as profiles), but only the
-- follower themself can create or remove their own follow row.
CREATE POLICY "Public follows" ON public.follows FOR SELECT USING (true);
CREATE POLICY "Follow as self" ON public.follows FOR INSERT WITH CHECK (auth.uid() = follower_id);
CREATE POLICY "Unfollow as self" ON public.follows FOR DELETE USING (auth.uid() = follower_id);

-- The Nearby tab filters reports by lat/lng; this index lets a bounding-box
-- pre-filter (done before the precise Haversine check in the app) use an
-- index instead of a full scan as the reports table grows.
CREATE INDEX IF NOT EXISTS idx_reports_location ON public.reports(location_lat, location_lng)
  WHERE status = 'published';
