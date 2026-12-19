import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { AuthUser, TrustedDevice } from '../types';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

const isPyWebViewContext = typeof window !== 'undefined' && Boolean(window.pywebview);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: !isPyWebViewContext,
        storage: typeof window !== 'undefined' ? window.localStorage : undefined,
      },
    })
  : null;

export interface OAuthCallbackPayload {
  code?: string;
  access_token?: string;
  refresh_token?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

export function getOAuthCallbackUrl(): string {
  return `${window.location.origin}/auth/callback`;
}

export function isEmailNotConfirmedError(message: string): boolean {
  return message.toLowerCase().includes('email not confirmed');
}

const PROFILE_CACHE_KEY = 'proxshare.auth.profile';
const TRUSTED_CACHE_KEY = 'proxshare.trusted.devices';

export function cacheProfile(user: AuthUser): void {
  try {
    window.localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(user));
  } catch {
    return;
  }
}

export function getCachedProfile(): AuthUser | null {
  try {
    const raw = window.localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

export function clearCachedProfile(): void {
  try {
    window.localStorage.removeItem(PROFILE_CACHE_KEY);
  } catch {
    return;
  }
}

export function mapSupabaseUser(user: {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
}): AuthUser {
  const email = user.email ?? '';
  const metaName =
    typeof user.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name
      : typeof user.user_metadata?.name === 'string'
        ? user.user_metadata.name
        : email.split('@')[0] || 'User';
  const avatarUrl =
    typeof user.user_metadata?.avatar_url === 'string'
      ? user.user_metadata.avatar_url
      : undefined;
  const provider =
    typeof user.app_metadata?.provider === 'string'
      ? user.app_metadata.provider
      : 'email';

  return {
    id: user.id,
    email,
    displayName: metaName,
    avatarUrl,
    provider,
  };
}

export async function signInWithEmail(email: string, password: string): Promise<AuthUser> {
  if (!supabase) {
    throw new Error('Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.');
  }
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    throw new Error(error?.message || 'Unable to sign in');
  }
  const mapped = mapSupabaseUser(data.user);
  cacheProfile(mapped);
  return mapped;
}

export async function signUpWithEmail(
  email: string,
  password: string,
  displayName: string
): Promise<{ user: AuthUser | null; needsConfirmation: boolean }> {
  if (!supabase) {
    throw new Error('Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.');
  }
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: getOAuthCallbackUrl(),
      data: { full_name: displayName.trim() || email.split('@')[0] },
    },
  });
  if (error) {
    throw new Error(error.message);
  }
  if (!data.user) {
    return { user: null, needsConfirmation: true };
  }
  if (!data.session) {
    return { user: null, needsConfirmation: true };
  }
  const mapped = mapSupabaseUser(data.user);
  cacheProfile(mapped);
  return { user: mapped, needsConfirmation: false };
}

export async function resendConfirmationEmail(email: string): Promise<void> {
  if (!supabase) {
    throw new Error('Authentication service is unavailable right now.');
  }
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email,
    options: {
      emailRedirectTo: getOAuthCallbackUrl(),
    },
  });
  if (error) {
    throw new Error(error.message);
  }
}

export async function signInWithOAuthProvider(
  provider: 'google' | 'github' | 'azure'
): Promise<{ openedExternally: boolean }> {
  if (!supabase) {
    throw new Error('Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.');
  }
  const redirectTo = getOAuthCallbackUrl();
  const desktopBridge = typeof window !== 'undefined' ? window.pywebview?.api : undefined;
  const useExternalBrowser = typeof desktopBridge?.open_external_url === 'function';

  if (useExternalBrowser) {
    await fetch('/api/auth/oauth-pending').catch(() => {});
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo,
        skipBrowserRedirect: true,
        scopes: provider === 'azure' ? 'email profile openid' : undefined,
      },
    });
    if (error) {
      throw new Error(error.message);
    }
    if (!data?.url) {
      throw new Error('Unable to start browser sign-in. Please try again.');
    }
    const opened = await desktopBridge!.open_external_url!(data.url);
    if (!opened) {
      throw new Error('Could not open your system browser for sign-in.');
    }
    return { openedExternally: true };
  }

  const { error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo,
      scopes: provider === 'azure' ? 'email profile openid' : undefined,
    },
  });
  if (error) {
    throw new Error(error.message);
  }
  return { openedExternally: false };
}

export async function focusDesktopWindow(): Promise<void> {
  await fetch('/api/auth/focus-window', { method: 'POST' }).catch(() => {});
  await window.pywebview?.api?.focus_window?.().catch(() => {});
}

export async function completeOAuthCallback(
  payload: OAuthCallbackPayload
): Promise<AuthUser> {
  if (!supabase) {
    throw new Error('Authentication service is unavailable right now.');
  }
  if (payload.error_description || payload.error) {
    throw new Error(payload.error_description || payload.error || 'OAuth sign-in failed');
  }
  if (payload.code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(payload.code);
    if (error || !data.user) {
      throw new Error(error?.message || 'Unable to complete sign-in from callback code');
    }
    const mapped = mapSupabaseUser(data.user);
    cacheProfile(mapped);
    return mapped;
  }
  if (payload.access_token && payload.refresh_token) {
    const { data, error } = await supabase.auth.setSession({
      access_token: payload.access_token,
      refresh_token: payload.refresh_token,
    });
    if (error || !data.user) {
      throw new Error(error?.message || 'Unable to establish session from sign-in link');
    }
    const mapped = mapSupabaseUser(data.user);
    cacheProfile(mapped);
    return mapped;
  }
  throw new Error('Sign-in callback did not include a session token.');
}

export async function signOutAccount(): Promise<void> {
  clearCachedProfile();
  if (supabase) {
    await supabase.auth.signOut().catch(() => {});
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function fetchTrustedDevicesCloud(userId: string): Promise<TrustedDevice[]> {
  if (!supabase || !UUID_RE.test(userId)) {
    try {
      const raw = window.localStorage.getItem(TRUSTED_CACHE_KEY);
      return raw ? (JSON.parse(raw) as TrustedDevice[]) : [];
    } catch {
      return [];
    }
  }
  const { data, error } = await supabase
    .from('trusted_devices')
    .select('*')
    .eq('user_id', userId)
    .order('last_seen', { ascending: false });
  if (error || !data) {
    return [];
  }
  return data.map((row) => ({
    id: row.id,
    device_fingerprint: row.device_fingerprint,
    device_name: row.device_name,
    device_type: row.device_type === 'laptop' ? 'laptop' : 'desktop',
    last_ip: row.last_ip || '',
    last_port: 8765,
    last_seen: row.last_seen,
  }));
}

export async function upsertTrustedDeviceCloud(
  userId: string,
  device: TrustedDevice
): Promise<void> {
  try {
    const raw = window.localStorage.getItem(TRUSTED_CACHE_KEY);
    const list = raw ? (JSON.parse(raw) as TrustedDevice[]) : [];
    const filtered = list.filter((d) => d.device_fingerprint !== device.device_fingerprint);
    window.localStorage.setItem(TRUSTED_CACHE_KEY, JSON.stringify([device, ...filtered]));
  } catch {
    void 0;
  }
  if (!supabase || !UUID_RE.test(userId)) return;
  await supabase.from('trusted_devices').upsert(
    {
      user_id: userId,
      device_name: device.device_name,
      device_type: device.device_type,
      device_fingerprint: device.device_fingerprint,
      last_ip: device.last_ip,
      last_seen: new Date().toISOString(),
    },
    { onConflict: 'user_id,device_fingerprint' }
  );
}
