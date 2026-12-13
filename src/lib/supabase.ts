import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';

const env = import.meta.env as Record<string, string | undefined>;
const clean = (value: string | undefined) => value?.trim().replace(/^["']|["']$/g, '') || undefined;

const url = clean(env.VITE_SUPABASE_URL);
// Supabase calls the same public key "anon" or "publishable" depending on where you copy it from.
const anonKey = clean(env.VITE_SUPABASE_ANON_KEY) ?? clean(env.VITE_SUPABASE_PUBLISHABLE_KEY) ?? clean(env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY);

/** False when the app was built without its Supabase settings; the UI shows setup help instead of crashing. */
export const isSupabaseConfigured = Boolean(url && anonKey);

/** Names of the settings this build did not receive, for the setup screen. */
export const missingSupabaseSettings = [!url && 'VITE_SUPABASE_URL', !anonKey && 'VITE_SUPABASE_ANON_KEY'].filter(Boolean) as string[];

/**
 * The single Supabase client for the whole app. It uses only the public
 * (anon / publishable) key: every permission is enforced in PostgreSQL by
 * Row Level Security and by the RPC functions, never by this code.
 */
export const supabase = createClient<Database>(url ?? 'http://localhost:54321', anonKey ?? 'missing-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export const ASSETS_BUCKET = 'company-assets';
