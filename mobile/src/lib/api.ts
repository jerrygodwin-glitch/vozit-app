import { supabase } from './supabase';

// Same host AuthContext.tsx posts registration to. Every other authenticated
// server-route call from the app should go through authedFetch below rather
// than reimplementing the header logic per screen, so a missing/expired
// session fails the same way everywhere.
export const API_BASE = 'https://vozit.net';

// Mirrors the Bearer-token path getAuthedUser() resolves on the server
// (src/lib/supabase-server.ts) -- the website uses its cookie session on the
// same routes, mobile has no cookies so it sends the access token instead.
export async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error('You need to be signed in to do that.');

  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  headers.Authorization = `Bearer ${session.access_token}`;
  if (init.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';

  return fetch(`${API_BASE}${path}`, { ...init, headers });
}
