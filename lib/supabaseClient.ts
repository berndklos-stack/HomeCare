import { createClient } from "@supabase/supabase-js";

const supabaseUrl = (undefined as string | undefined);
const supabaseAnonKey = (undefined as string | undefined);
let supabaseBrowserClient: ReturnType<typeof createClient> | null = null;

export function getSupabaseBrowserClient() {
  if (!supabaseUrl || !supabaseAnonKey) {
    return null;
  }

  supabaseBrowserClient ??= createClient(supabaseUrl, supabaseAnonKey);
  return supabaseBrowserClient;
}
