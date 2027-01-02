import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { supabase } from './supabase';

// Mirrors the website's own Google/Facebook sign-in (src/app/auth/login/page.tsx's
// oauth() calling supabase.auth.signInWithOAuth). The website does a plain browser
// redirect; mobile has no address bar to redirect back to, so instead it opens the
// provider's consent screen in an in-app browser tab (WebBrowser.openAuthSessionAsync)
// and catches the final hop back into the app via the `vozit://` custom URL scheme
// registered in app.json. This reuses the exact same Google/Facebook OAuth client
// Supabase already has configured for the website — no separate mobile app
// registration needed on Google's or Facebook's side.
//
// Requires one manual, one-time step in the Supabase Dashboard: Authentication ->
// URL Configuration -> Redirect URLs must include `vozit://auth/callback`, or
// Supabase will refuse to redirect back into the app after login.
const REDIRECT_TO = Linking.createURL('auth/callback');

export type OAuthProvider = 'google' | 'facebook';

// Supabase sends the result back as either a `#access_token=...&refresh_token=...`
// hash fragment (implicit flow) or a `?code=...` query param (PKCE) — handle both
// without depending on expo-auth-session's internal (unexported) QueryParams helper.
function parseCallbackUrl(url: string): { params: Record<string, string>; errorCode: string | null } {
  const raw = url.split('#')[1] ?? url.split('?')[1]?.split('#')[0] ?? '';
  const params: Record<string, string> = {};
  for (const pair of raw.split('&')) {
    if (!pair) continue;
    const [key, value] = pair.split('=');
    if (key) params[decodeURIComponent(key)] = decodeURIComponent(value ?? '');
  }
  return { params, errorCode: params.error ?? null };
}

export async function signInWithOAuthProvider(
  provider: OAuthProvider
): Promise<{ error: string | null }> {
  try {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: REDIRECT_TO, skipBrowserRedirect: true },
    });
    if (error || !data?.url) {
      return { error: error?.message ?? 'Could not start sign-in. Please try again.' };
    }

    const result = await WebBrowser.openAuthSessionAsync(data.url, REDIRECT_TO);
    if (result.type !== 'success' || !result.url) {
      // User cancelled/dismissed the browser — not a real error, just no-op.
      return { error: null };
    }

    const { params, errorCode } = parseCallbackUrl(result.url);
    if (errorCode) return { error: params.error_description ?? errorCode };

    if (params.code) {
      const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(params.code);
      if (exchangeError) return { error: exchangeError.message };
      return { error: null };
    }

    const { access_token, refresh_token } = params;
    if (!access_token || !refresh_token) {
      return { error: 'Sign-in did not complete. Please try again.' };
    }

    const { error: sessionError } = await supabase.auth.setSession({
      access_token,
      refresh_token,
    });
    if (sessionError) return { error: sessionError.message };

    return { error: null };
  } catch {
    return { error: 'Could not reach the sign-in provider. Check your connection and try again.' };
  } finally {
    // No-op on iOS; dismisses the lingering auth-session browser tab on Android.
    WebBrowser.maybeCompleteAuthSession();
  }
}
