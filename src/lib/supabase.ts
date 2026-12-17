import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(url && anonKey);
export const supabase = isSupabaseConfigured
  ? createClient(url!, anonKey!, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

export async function ensureAnonymousSession(): Promise<string> {
  if (!supabase) throw new Error("Connect a Supabase project to create or join a room.");
  const { data: current, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (current.session) return current.session.user.id;
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
  if (!data.user) throw new Error("Could not establish a player session.");
  return data.user.id;
}

export async function gameRequest<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error("Connect a Supabase project to play online.");
  await ensureAnonymousSession();
  const { data, error } = await supabase.functions.invoke("game-room", { body: { action, ...payload } });
  if (error) {
    let message = data?.error;
    if (!message && "context" in error && error.context instanceof Response) {
      const body = await error.context.clone().json().catch(() => null) as { error?: string } | null;
      message = body?.error;
    }
    throw new Error(message ?? error.message);
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}
