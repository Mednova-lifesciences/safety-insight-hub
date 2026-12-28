import { draftReadiness } from "./draft/status";
import type { PsurDraft } from "./draft/drafts";

/**
 * May this PSUR be recorded as submitted?
 *
 * Recording a submission moves the calendar to the next period, so an
 * unfinished draft must not get through. A PSUR written outside PV Assist
 * has no finished draft here; it can still be recorded with a stated reason,
 * which goes into the audit trail.
 */
export const MIN_OUTSIDE_REASON = 10;

/** Why the draft does not support a submission, or null when it does. */
export function draftProblem(draft: PsurDraft | undefined): string | null {
  if (!draft) return "There is no PSUR draft for this reporting period.";
  const r = draftReadiness(draft);
  if (r.cleanAllowed) return null;
  if (r.blocking.length > 0)
    return `The PSUR draft is not finished: ${r.done} of ${r.total} sections are done.`;
  return "The PSUR draft has records that still need review. Open the draft and complete its checks.";
}

export function draftForPeriod(
  drafts: PsurDraft[],
  productId: string,
  dlp: string,
): PsurDraft | undefined {
  const matching = drafts.filter((d) => d.productId === productId && d.dlp === dlp);
  return matching.find((d) => draftProblem(d) === null) ?? matching[0];
}

/** The reason a submission cannot be recorded yet, or null when it can. */
export function submissionBlock(
  problem: string | null,
  outside: { confirmed: boolean; reason: string },
): string | null {
  if (!problem) return null;
  if (!outside.confirmed) return problem;
  return outside.reason.trim().length >= MIN_OUTSIDE_REASON
    ? null
    : "Say how this PSUR was prepared and where the submitted copy is kept.";
}
