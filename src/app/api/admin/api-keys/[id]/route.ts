// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'

// DELETE /api/admin/api-keys/:id -- revoke a key. Soft-revoke
// (is_active=false), not a row delete, so usage history and the key_hash
// stay around for audit purposes and the revoked key can never be
// silently reused if the id were ever re-inserted.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin(req)
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const { error } = await auth.admin.from('api_keys').update({ is_active: false }).eq('id', params.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ ok: true })
}
export const dynamic = 'force-dynamic'
