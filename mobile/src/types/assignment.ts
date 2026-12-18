// Mirrors the real `assignments` table and the shape returned by
// GET /api/assignments (src/app/api/assignments/route.ts) -- not the
// prompt's "guaranteed pay, deadline, radius" bounty framing, which matches
// the separate, untested `tasks` table instead (see AssignmentsScreen.tsx).
export type AssignmentUrgency = 'critical' | 'high' | 'medium';

export type AssignmentContributor = {
  id: string;
  user_id: string;
  reports_filed: number;
  total_earned: number;
  user?: { id: string; username: string; display_name: string | null; avatar_url: string | null; tier: string; credibility_score: number };
};

export type Assignment = {
  id: string;
  created_by: string;
  title: string;
  description: string;
  image_url: string | null;
  status: string;
  urgency: AssignmentUrgency;
  regions: string[];
  assignment_fee_pool_usd: number;
  assignment_fee_per_report_usd: number;
  assignment_fee_spent_usd: number;
  safety_notes: string | null;
  allows_anonymous: boolean;
  contributor_count: number;
  report_count: number;
  interest_count: number;
  created_at: string;
  contributors?: AssignmentContributor[];
};

export type AssignmentSubmission = {
  id: string;
  title: string;
  created_at: string;
  assignment_accepted: boolean;
  assignment_fee_paid: boolean;
  assignment_review_feedback: string | null;
  assignment: { id: string; title: string; assignment_fee_per_report_usd: number; assignment_fee_pool_usd: number } | null;
};
