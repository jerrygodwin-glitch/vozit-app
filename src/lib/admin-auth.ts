// @ts-nocheck
import { NextRequest } from 'next/server'
import { createServerClient, createAdminClient } from '@/lib/supabase-server'
import { isAdminIpAllowed } from '@/lib/security'

// Shared by the 4 new /api/admin/pipeline/* routes. Mirrors the same
// IP-allowlist + role check src/app/api/admin/moderation/route.ts already
// uses (requireMod there), except scoped to 'admin' only, not
// 'moderator' -- these routes touch real marketplace credentials and
// trigger real money movement, a materially bigger blast radius than
// content moderation.
export async function requireAdmin(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (!isAdminIpAllowed(ip)) {
    return { error: 'Admin access is not permitted from this network.', status: 403 }
  }

  const supabase = createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized', status: 401 }

  const admin = createAdminClient()
  const { data: profile } = await admin.from('users').select('role').eq('id', user.id).single()
  if (!profile || profile.role !== 'admin') {
    return { error: 'Admin access required', status: 403 }
  }

  return { user, admin, ip }
}
