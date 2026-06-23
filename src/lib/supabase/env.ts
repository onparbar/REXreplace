function trim(value: string | undefined): string {
  return value?.trim() ?? "";
}

function isHttpUrl(value: string): boolean {
  return value.startsWith("http://") || value.startsWith("https://");
}

/** Resolve Supabase project URL from common env var names. */
export function getSupabaseUrl(): string {
  const direct = trim(process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (direct && isHttpUrl(direct)) return direct;

  const projectId = trim(process.env.SUPABASE_PROJECT_ID);
  if (projectId) return `https://${projectId}.supabase.co`;

  const misconfigured = trim(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (misconfigured && isHttpUrl(misconfigured)) return misconfigured;

  return direct;
}

/** Browser + anon client key (publishable / anon). */
export function getSupabaseAnonKey(): string {
  return (
    trim(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) ||
    trim(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) ||
    trim(process.env.SUPABASE_PUBLISHABLE_KEY) ||
    ""
  );
}

/** Server-side key — prefers service role JWT, falls back to anon for open RLS MVP. */
export function getSupabaseServiceRoleKey(): string {
  const serviceRole = trim(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (serviceRole && !isHttpUrl(serviceRole)) return serviceRole;
  return getSupabaseAnonKey();
}

export function isSupabaseConfigured(): boolean {
  return Boolean(getSupabaseUrl() && getSupabaseAnonKey());
}
