// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { getAuthedUser, createAdminClient } from '@/lib/supabase-server'

// POST /api/account/avatar — upload/replace the authenticated user's own
// profile photo. Mirrors /api/assignments/image's validate-then-upload
// pattern against the new public `avatars` bucket (public is correct here
// -- unlike the private telemetry-data bucket, a profile photo needs to be
// visible to other users browsing reports/profiles).
export async function POST(req: NextRequest) {
  const { user, supabase } = await getAuthedUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const formData = await req.formData()
  const file = formData.get('avatar') as File | null
  if (!file) return NextResponse.json({ error: 'No image file provided' }, { status: 400 })

  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp']
  if (!allowedTypes.includes(file.type)) {
    return NextResponse.json({ error: 'Only JPEG, PNG, and WebP images allowed' }, { status: 400 })
  }
  if (file.size > 5 * 1024 * 1024) {
    return NextResponse.json({ error: 'Image must be under 5MB' }, { status: 400 })
  }

  const admin = createAdminClient()

  const { data: profile } = await supabase.from('users').select('avatar_url').eq('id', user.id).single()
  if (profile?.avatar_url) {
    const oldPath = profile.avatar_url.split('/avatars/')[1]
    if (oldPath) await admin.storage.from('avatars').remove([oldPath])
  }

  const ext = file.name.split('.').pop() ?? 'jpg'
  const filename = `${user.id}/avatar-${Date.now()}.${ext}`
  const buffer = Buffer.from(await file.arrayBuffer())

  const { error: uploadError } = await admin.storage.from('avatars').upload(filename, buffer, {
    contentType: file.type,
    upsert: true,
  })
  if (uploadError) return NextResponse.json({ error: 'Upload failed: ' + uploadError.message }, { status: 500 })

  const { data: urlData } = admin.storage.from('avatars').getPublicUrl(filename)
  const avatarUrl = urlData.publicUrl

  const { error: updateError } = await admin.from('users').update({ avatar_url: avatarUrl }).eq('id', user.id)
  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 })

  return NextResponse.json({ avatar_url: avatarUrl })
}
export const dynamic = 'force-dynamic'
