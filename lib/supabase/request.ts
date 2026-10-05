import "server-only";
import { createClient as createSupabaseClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

// Cookie SSR client and JWT client share the same query surface used by API routes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AppSupabase = SupabaseClient<any, "public", any>;

export type RequestAuth = {
  supabase: AppSupabase;
  user: User | null;
};

/** Cookie session (web) or `Authorization: Bearer <access_token>` (mobile). */
export async function createClientFromRequest(request: Request): Promise<RequestAuth> {
  const header = request.headers.get("authorization") ?? request.headers.get("Authorization");
  const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : null;

  if (token) {
    const supabase = createSupabaseClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      },
    );
    const {
      data: { user },
    } = await supabase.auth.getUser(token);
    return { supabase, user };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase: supabase as unknown as AppSupabase, user };
}

export async function requireUserFromRequest(request: Request) {
  const { supabase, user } = await createClientFromRequest(request);
  if (!user) return null;
  return { supabase, user };
}
