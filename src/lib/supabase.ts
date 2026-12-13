import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** False when the app was built without its Supabase settings; the UI shows setup help instead of crashing. */
export const isSupabaseConfigured = Boolean(url && anonKey);

/**
 * The single Supabase client for the whole app. It uses only the public
 * (anon / publishable) key: every permission is enforced in PostgreSQL by
 * Row Level Security and by the RPC functions, never by this code.
 */
export const supabase = createClient<Database>(url ?? 'http://localhost:54321', anonKey ?? 'missing-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export const ASSETS_BUCKET = 'company-assets';
