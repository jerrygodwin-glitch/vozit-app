import { supabase } from './supabase';

// Must be the canonical www host, not the bare domain -- vozit.net
// permanently redirects (308) to www.vozit.net (confirmed directly against
// the live site), and that cross-host redirect drops the Authorization
// header on both iOS (NSURLSession) and Android (OkHttp) before the
// request reaches the real endpoint. Every authedFetch call was silently
// landing unauthenticated after one hop: the server correctly returned 401,
// but nothing here checked res.ok, so every screen just rendered an empty
// list with no error -- exactly what surfaced as "Payout Settings shows no
// providers." Same host AuthContext.tsx posts registration to. Every other
// authenticated server-route call from the app should go through
// authedFetch below rather than reimplementing the header logic per
// screen, so a missing/expired session fails the same way everywhere.
export const API_BASE = 'https://www.vozit.net';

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
