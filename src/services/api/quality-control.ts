import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Json } from "@/integrations/supabase/types";
import type { QcEntry, QcTask, QcReview, QcRegister } from "@/services/quality-control";
import { fetchAllPages } from "./pagination";

// Local schema extension until the generated Supabase types are refreshed.
type QcTable<T> = {
  Row: { [K in keyof T]: T[K] };
  Insert: never;
  Update: never;
  Relationships: [];
};
type QcDatabase = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Tables" | "Functions"> & {
    Tables: Database["public"]["Tables"] & {
      pv_qc_entries: QcTable<QcEntry>;
      pv_qc_tasks: QcTable<QcTask>;
      pv_qc_reviews: QcTable<QcReview>;
    };
    Functions: Database["public"]["Functions"] & {
      pv_qc_action: { Args: { p_action: string; p_input: Json }; Returns: Json };
    };
  };
};
const db = supabase as unknown as SupabaseClient<QcDatabase>;
export const qualityControl = {
  async list(organizationId: string): Promise<QcRegister> {
    const [entries, tasks, reviews, staff] = await Promise.all([
      fetchAllPages((from, to) => db.from("pv_qc_entries").select("*")
        .order("created_at", { ascending: false }).order("id").range(from, to)),
      fetchAllPages((from, to) => db.from("pv_qc_tasks").select("*").order("id").range(from, to)),
      fetchAllPages((from, to) => db.from("pv_qc_reviews").select("*").order("id").range(from, to)),
      fetchAllPages((from, to) => db
        .from("profiles")
        .select("id,full_name,role")
        .eq("organization_id", organizationId)
        .in("role", ["FIELD_ASSOCIATE", "PV_COORDINATOR", "PV_MANAGER"])
        .order("id").range(from, to)),
    ]);
    return { entries, tasks, reviews, staff };
  },
  async act(action: "REGISTER" | "SAMPLE_REPORTS" | "SAMPLE_JOURNAL" | "REVIEW", input: Json = {}) {
    const { data, error } = await db.rpc("pv_qc_action", { p_action: action, p_input: input });
    if (error) throw new Error(error.message);
    return data;
  },
};
