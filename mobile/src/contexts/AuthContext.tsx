import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

// Same host the website's own signup page posts to (src/app/auth/register/page.tsx).
// Registration can't be done with a plain supabase.auth.signUp() call from the
// client: this project requires email confirmation, so signUp() alone leaves
// `email` and `terms_accepted_at` NULL on the profile row forever (no DB trigger
// or column default fills them in) and leaves credibility_score at the table's
// generic default of 80 instead of the 0 a brand-new reporter should start at.
// Completing those fields needs the service-role key, which must never ship in
// a mobile bundle — so the mobile app posts to the same server route the
// website uses instead of touching Supabase auth directly for signup.
const REGISTER_URL = 'https://www.vozit.net/api/auth/register';

type RegisterInput = {
  email: string;
  password: string;
  displayName: string;
  username: string;
  termsAccepted: boolean;
};

type AuthContextValue = {
  session: Session | null;
  initializing: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  // requiresVerification is always true on success today — this Supabase
  // project requires email confirmation, so there's no session to sign in
  // with immediately after registering. Caller should route to Login with a
  // "check your email" message, not expect an active session.
  signUp: (input: RegisterInput) => Promise<{ error: string | null; requiresVerification?: boolean }>;
  signOut: () => Promise<void>;
  signOutEverywhere: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  // True until Supabase has told us whether a persisted session exists —
  // the splash screen stays up for this, not just for font loading.
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setInitializing(false);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
    });

    return () => subscription.subscription.unsubscribe();
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      initializing,
      async signIn(email, password) {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        return { error: error?.message ?? null };
      },
      async signUp({ email, password, displayName, username, termsAccepted }) {
        try {
          const res = await fetch(REGISTER_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email,
              password,
              username,
              display_name: displayName,
              terms_accepted: termsAccepted,
              // No turnstile_token: Cloudflare Turnstile isn't provisioned for
              // this app yet (server-side check is a no-op without it, same
              // as the website today). Add one here once it is.
            }),
          });
          const json = await res.json();
          if (!res.ok) return { error: json?.error || 'Account setup failed. Please try again.' };
          return { error: null, requiresVerification: !!json?.requiresVerification };
        } catch {
          return { error: 'Could not reach the server. Check your connection and try again.' };
        }
      },
      // Supabase's signOut() defaults to { scope: 'global' } -- every
      // session on every device, not just this phone -- so it's made
      // explicit here as a separate, deliberate action from
      // signOutEverywhere below, matching the two distinct Settings rows
      // ("Sign out" vs "Log out from every device").
      async signOut() {
        await supabase.auth.signOut({ scope: 'local' });
      },
      async signOutEverywhere() {
        await supabase.auth.signOut({ scope: 'global' });
      },
    }),
    [session, initializing]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
