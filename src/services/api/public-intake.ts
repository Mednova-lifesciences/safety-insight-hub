import { supabase } from "@/integrations/supabase/client";
import { buildCaseDetail, type NewIcsrPayload } from "./cases";
import { toJson } from "./db";

/** Public submissions use a narrow server-validated RPC, not direct table writes. */
export async function createPublicCase(
  orgSlug: string,
  payload: NewIcsrPayload,
): Promise<{ caseId: string }> {
  const detail = buildCaseDetail("", payload, "Field Associate");
  const { data, error } = await supabase.rpc("public_reporting_submit", {
    p_slug: orgSlug,
    p_detail: toJson(detail),
  });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Unable to submit report.");
  return { caseId: data };
}
