import { supabase } from "@/integrations/supabase/client";
import { currentActor, newId, pushNotification, recordAudit, stepStates, toJson } from "./db";
import { linelist, type ParsedRow } from "./linelist";
import { resolveIntake } from "./intake-channel";
import { fetchAllPages } from "./pagination";
import type { ForwardInput } from "./holder-forwarding";
import type {
  CaseDetail,
  CaseSummary,
  CausalityCategory,
  CausalityRecord,
  DynamicField,
  FollowUpRequest,
  HolderForward,
  LineListJob,
  RawExtractionRecord,
  Seriousness,
  WorkflowStep,
} from "@/types/pv";

export interface CaseFilters {
  q?: string;
  status?: string;
  seriousness?: string;
  assignee?: string;
  from?: string;
  to?: string;
}

export interface NewIcsrPayload {
  reporter: Record<string, unknown>;
  patient: Record<string, unknown>;
  product: Record<string, unknown>;
  reaction: Record<string, unknown>;
  narrative: string;
  reportedSeriousness: string;
  seriousnessCriteria: string[];
  additionalInformation?: string;
  /** Extra suspect drugs beyond the primary `product` above, from the
   *  repeatable drug-row editor. Absent/empty behaves exactly as before
   *  this field existed — `product` alone still becomes suspectProducts[0]. */
  additionalProducts?: Array<{
    reportedName?: string;
    dose?: string;
    route?: string;
    indication?: string;
    therapyStart?: string;
    action?: string;
    batchNumber?: string;
    expiryDate?: string;
  }>;
  concomitantMedicines?: Array<{
    name?: string;
    dose?: string;
    indication?: string;
  }>;
  /** Case-specific information detected on the source document that
   *  doesn't map to any canonical field — see DynamicField's own doc
   *  comment in types/pv.ts. Absent/empty behaves exactly as before this
   *  field existed. */
  dynamicFields?: Array<{
    id?: string;
    label: string;
    value?: string;
    originalLabel?: string | undefined;
    confidence?: number | undefined;
    source?: "ai_extraction" | "user_added" | undefined;
    status?: "detected" | "confirmed" | "edited" | undefined;
  }>;
  rawExtraction?: RawExtractionRecord;
  /** An IntakeChannel; anything else is ignored. */
  intakeChannel?: string;
  /** Kept only for the BRANCH channel. */
  branch?: string;
}

const str = (v: unknown, fallback = "") =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : fallback;

async function allCases(): Promise<CaseDetail[]> {
  const rows = await fetchAllPages<{ data: unknown }>((from, to) =>
    supabase
      .from("pv_cases")
      .select("data")
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to),
  );
  return rows.map((r) => r.data as unknown as CaseDetail);
}

function addDays(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Pure mapping from the intake form's payload to a stored CaseDetail —
 *  shared by the authenticated `/icsr/new` flow and the unauthenticated
 *  public field-associate flow (`src/services/api/public-intake.ts`), so
 *  the two never drift apart on how a case gets built. */
export function buildCaseDetail(
  caseId: string,
  payload: NewIcsrPayload,
  assignedTo: string,
): CaseDetail {
  const seriousness = (payload.reportedSeriousness as Seriousness) ?? "UNASSESSED";
  const product = str(payload.product["reportedName"], "Unspecified product");
  const reaction = str(payload.reaction["reportedTerm"], "Unspecified reaction");

  return {
    id: caseId,
    patientIdentifier: str(payload.patient["identifier"], "Unknown"),
    product,
    reaction,
    seriousness,
    outcome: (str(payload.reaction["outcome"], "UNKNOWN") as CaseDetail["outcome"]) ?? "UNKNOWN",
    workflowStep: "INTAKE",
    assignedTo,
    receivedDate: new Date().toISOString().slice(0, 10),
    dueDate: addDays(seriousness === "SERIOUS" ? 7 : 14),
    priority: seriousness === "SERIOUS" ? "HIGH" : "MEDIUM",
    flags: seriousness === "SERIOUS" ? ["EXPEDITED"] : [],
    source: "MANUAL",
    ...resolveIntake(payload.intakeChannel, payload.branch),
    ...(str(payload.product["catalogId"]) ? { productId: str(payload.product["catalogId"]) } : {}),
    ...(payload.product["unlisted"] === true && !str(payload.product["catalogId"])
      ? {
          unlistedProduct: true,
          ...(str(payload.product["reportedHolder"])
            ? { reportedHolder: str(payload.product["reportedHolder"]).slice(0, 120) }
            : {}),
        }
      : {}),
    reporter: {
      name: str(payload.reporter["name"], "Unknown reporter"),
      qualification: str(payload.reporter["qualification"], "Not stated"),
      country: str(payload.reporter["country"], "Not stated"),
      contact: str(payload.reporter["contact"]),
      consentToContact: true,
    },
    patient: {
      identifier: str(payload.patient["identifier"], "Unknown"),
      age: str(payload.patient["age"]),
      sex: (str(payload.patient["sex"], "UNKNOWN") as "MALE" | "FEMALE" | "UNKNOWN") ?? "UNKNOWN",
      weightKg: str(payload.patient["weightKg"]),
      medicalHistory: str(payload.patient["medicalHistory"]),
    },
    suspectProducts: [
      {
        reportedName: product,
        dose: str(payload.product["dose"]),
        route: str(payload.product["route"]),
        indication: str(payload.product["indication"]),
        therapyStart: str(payload.product["therapyStart"]),
        action: str(payload.product["action"]),
        batchNumber: str(payload.product["batchNumber"]),
        expiryDate: str(payload.product["expiryDate"]),
      },
      ...(
        (payload.additionalProducts ?? []) as Array<{
          reportedName?: string;
          dose?: string;
          route?: string;
          indication?: string;
          therapyStart?: string;
          action?: string;
          batchNumber?: string;
          expiryDate?: string;
        }>
      )
        .filter((p) => str(p["reportedName"]).length > 0)
        .map((p) => ({
          reportedName: str(p["reportedName"]),
          dose: str(p["dose"]),
          route: str(p["route"]),
          indication: str(p["indication"]),
          therapyStart: str(p["therapyStart"]),
          action: str(p["action"]),
          batchNumber: str(p["batchNumber"]),
          expiryDate: str(p["expiryDate"]),
        })),
    ],
    concomitantMedicines: (
      (payload.concomitantMedicines ?? []) as Array<{
        name?: string;
        dose?: string;
        indication?: string;
      }>
    )
      .filter((m) => str(m["name"]).length > 0)
      .map((m) => ({
        name: str(m["name"]),
        dose: str(m["dose"]),
        indication: str(m["indication"]),
      })),
    reactions: [
      {
        reportedTerm: reaction,
        onsetDate: str(payload.reaction["onsetDate"]),
        outcome:
          (str(payload.reaction["outcome"], "UNKNOWN") as CaseDetail["outcome"]) ?? "UNKNOWN",
        codedTerm: null,
      },
    ],
    narrative: payload.narrative,
    reportedSeriousnessCriteria: payload.seriousnessCriteria,
    dynamicFields: (payload.dynamicFields ?? [])
      .filter((f) => f.label.trim().length > 0)
      .map((f) => ({
        id: f.id ?? newId("dyn"),
        label: f.label.trim(),
        value: str(f.value),
        originalLabel: f.originalLabel ?? f.label.trim(),
        confidence: typeof f.confidence === "number" ? f.confidence : undefined,
        source: f.source ?? "ai_extraction",
        status: f.status ?? "detected",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })),
    ...(payload.rawExtraction ? { rawExtraction: payload.rawExtraction } : {}),
    followUpRequests: [],
    workflowState: stepStates("INTAKE"),
  };
}

export const CASE_CHANGED =
  "Someone else changed this case while you had it open. Nothing was saved. Reload the page and make your change again.";

/** Refuses an edit made on a copy of the case that is no longer current. */
function assertCurrent(detail: CaseDetail, openedVersion: string | undefined) {
  if (openedVersion && detail.version !== openedVersion) throw new Error(CASE_CHANGED);
}

/** Writes a case only if it is still the version that was read, and returns
 *  the new version. */
export async function saveCase(detail: CaseDetail): Promise<string> {
  const { version, ...data } = detail;
  if (!version) throw new Error(CASE_CHANGED);
  const { data: saved, error } = await supabase
    .from("pv_cases")
    .update({ data: toJson(data), updated_at: new Date().toISOString() })
    .eq("id", detail.id)
    .eq("updated_at", version)
    .select("updated_at")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!saved) throw new Error(CASE_CHANGED);
  return saved.updated_at;
}

/** Reported reactions that have no accepted dictionary code. The database
 *  applies the same rule (case_reactions_coded) when a case leaves Coding. */
export function uncodedReactions(c: Pick<CaseDetail, "reactions">): string[] {
  return c.reactions
    .filter((r) => {
      const code = r.codedTerm?.code?.trim();
      return !code || code === "AI-SUGGESTED";
    })
    .map((r) => r.reportedTerm);
}

export const CAUSALITY_LABELS: Record<CausalityCategory, string> = {
  CERTAIN: "Certain",
  PROBABLE: "Probable / likely",
  POSSIBLE: "Possible",
  UNLIKELY: "Unlikely",
  CONDITIONAL: "Conditional / unclassified",
  UNASSESSABLE: "Unassessable / unclassifiable",
};

export interface CausalityPair {
  product: string;
  reaction: string;
}

/** Every distinct suspect drug and reaction that needs a causality judgement. */
export function causalityPairs(
  c: Pick<CaseDetail, "suspectProducts" | "reactions">,
): CausalityPair[] {
  const pairs = new Map<string, CausalityPair>();
  for (const p of c.suspectProducts)
    for (const r of c.reactions) {
      const pair = { product: p.reportedName ?? "", reaction: r.reportedTerm ?? "" };
      pairs.set(JSON.stringify(pair), pair);
    }
  return [...pairs.values()];
}

export function causalityFor(
  c: Pick<CaseDetail, "causality">,
  pair: CausalityPair,
): CausalityRecord | undefined {
  return c.causality?.find((a) => a.product === pair.product && a.reaction === pair.reaction);
}

/** Pairs still to assess. The database applies the same rule
 *  (case_causality_assessed) when a case leaves Review. */
export function unassessedPairs(
  c: Pick<CaseDetail, "suspectProducts" | "reactions" | "causality">,
): CausalityPair[] {
  return causalityPairs(c).filter((pair) => !causalityFor(c, pair));
}

export const cases = {
  list: async (filters: CaseFilters = {}): Promise<CaseSummary[]> => {
    const rows = await allCases();
    const q = filters.q?.toLowerCase().trim();
    const withDynamicSummary: CaseSummary[] = rows.map((c) => ({
      ...c,
      dynamicFieldsCount: c.dynamicFields?.length ?? 0,
      dynamicFieldsSearchText: (c.dynamicFields ?? [])
        .map((f) => `${f.label} ${f.value}`)
        .join(" ")
        .toLowerCase(),
    }));
    return withDynamicSummary.filter((c) => {
      if (
        q &&
        !`${c.id} ${c.product} ${c.reaction} ${c.patientIdentifier} ${c.dynamicFieldsSearchText ?? ""}`
          .toLowerCase()
          .includes(q)
      )
        return false;
      if (filters.status && filters.status !== "ALL" && c.workflowStep !== filters.status)
        return false;
      if (
        filters.seriousness &&
        filters.seriousness !== "ALL" &&
        c.seriousness !== filters.seriousness
      )
        return false;
      if (filters.assignee && filters.assignee !== "ALL" && c.assignedTo !== filters.assignee)
        return false;
      return true;
    });
  },

  get: async (caseId: string): Promise<CaseDetail> => {
    const { data, error } = await supabase
      .from("pv_cases")
      .select("data,updated_at")
      .eq("id", caseId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error(`Case ${caseId} was not found.`);
    const detail = data.data as unknown as CaseDetail;
    const { data: fus } = await supabase.from("pv_follow_ups").select("data").eq("case_id", caseId);
    return {
      ...detail,
      version: data.updated_at,
      followUpRequests: (fus ?? []).map((r) => r.data as unknown as FollowUpRequest),
    };
  },

  create: async (
    payload: NewIcsrPayload,
  ): Promise<{ caseId: string; workflowStep: WorkflowStep }> => {
    const actor = currentActor();

    const candidate = buildCaseDetail("", payload, actor.name);
    const { data: caseId, error } = await supabase.rpc("pv_create_case", {
      p_data: toJson(candidate),
    });
    if (error) throw new Error(error.message);
    if (!caseId) throw new Error("No identifier returned for the new case.");
    const detail = { ...candidate, id: caseId };
    const product = detail.product;
    const reaction = detail.reaction;

    // The case is saved; its audit entry and notification are independent.
    await Promise.all([
      recordAudit({
        action: "CASE_CREATED",
        entity: "Case",
        entityId: caseId,
        newValue: `${product} / ${reaction}`,
        reason: "ICSR captured through the intake form",
      }),
      pushNotification({
        type: "CASE_ASSIGNED",
        title: `Case ${caseId} created`,
        body: `${product} — ${reaction}. Assigned to ${actor.name}.`,
        link: `/cases/${caseId}`,
      }),
    ]);

    return { caseId, workflowStep: "INTAKE" };
  },

  /** Moves a case one step on. Closing goes through `close` instead. */
  advanceWorkflow: async (
    caseId: string,
    from: WorkflowStep,
    step: WorkflowStep,
    reason: string,
  ): Promise<CaseDetail> => {
    const detail = await cases.get(caseId);
    if (detail.workflowStep !== from) throw new Error(CASE_CHANGED);
    const next: CaseDetail = {
      ...detail,
      workflowStep: step,
      workflowState: stepStates(step),
    };
    const version = await saveCase(next);
    await recordAudit({
      action: "WORKFLOW_ADVANCED",
      entity: "Case",
      entityId: caseId,
      previousValue: detail.workflowStep,
      newValue: step,
      reason,
    });
    return { ...next, version };
  },

  /** Closes a case. The database checks the manager's password and writes
   *  the audit entry, so neither depends on the browser. */
  close: async (caseId: string, reason: string, password: string): Promise<void> => {
    const { data, error } = await supabase.rpc("pv_close_case", {
      p_case: caseId,
      p_reason: reason,
      p_password: password,
    });
    if (error) throw new Error(error.message);
    const result = (data as { status?: string } | null)?.status;
    if (result === "CLOSED") return;
    throw new Error(
      result === "TOO_MANY_ATTEMPTS"
        ? "Too many incorrect passwords. Wait 15 minutes, then try again. The case was not closed."
        : "Incorrect password — the case was not closed.",
    );
  },

  /** Records one WHO-UMC judgement. The database checks the role and step,
   *  names the assessor and writes the audit event. */
  assessCausality: async (
    caseId: string,
    pair: CausalityPair,
    category: CausalityCategory,
    rationale: string,
    openedVersion: string | undefined,
  ): Promise<void> => {
    if (!openedVersion) throw new Error(CASE_CHANGED);
    const { error } = await supabase.rpc("pv_assess_causality", {
      p_case: caseId,
      p_product: pair.product,
      p_reaction: pair.reaction,
      p_category: category,
      p_rationale: rationale,
      p_version: openedVersion,
    });
    if (error) throw new Error(error.message);
  },

  /**
   * Exports a set of cases (typically whatever the Case workbench's
   * filters currently show) as a line-list: creates a matching job in
   * Line-list processing so it shows up there ready to be
   * reviewed/validated, then triggers a browser CSV download. The job is
   * created *before* the download fires deliberately — if the browser
   * shows a native "save file" prompt, that can stall the page, and the
   * job record is the side effect that matters; the CSV is a convenience
   * copy of the same data. Onset date isn't on CaseSummary, so each
   * case's full detail is fetched to get the real value rather than
   * substituting receivedDate — with the case counts this app deals
   * with, that's a handful of parallel requests, not a real cost.
   */
  exportToLineList: async (rows: CaseSummary[]): Promise<LineListJob> => {
    if (rows.length === 0) throw new Error("No cases to export.");

    const details = await Promise.all(rows.map((r) => cases.get(r.id)));
    const parsedRows: ParsedRow[] = details.map((d) => ({
      case_id: d.id,
      patient_identifier: d.patientIdentifier,
      product: d.product,
      reaction: d.reaction,
      onset_date: d.reactions[0]?.onsetDate ?? "",
      seriousness: d.seriousness,
      outcome: d.outcome,
    }));

    const filename = `case-line-list-${new Date().toISOString().slice(0, 10)}.csv`;
    const job = await linelist.createFromCases(parsedRows, filename);

    const columns = [
      "Case ID",
      "Patient Identifier",
      "Product",
      "Reaction",
      "Onset Date",
      "Seriousness",
      "Outcome",
    ] as const;
    const escapeCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const lines = [
      columns.join(","),
      ...parsedRows.map((r) =>
        [
          r.case_id,
          r.patient_identifier,
          r.product,
          r.reaction,
          r.onset_date,
          r.seriousness,
          r.outcome,
        ]
          .map((v) => escapeCell(v ?? ""))
          .join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      URL.revokeObjectURL(url);
    }

    return job;
  },

  followUps: async (caseId?: string): Promise<FollowUpRequest[]> => {
    const query = supabase.from("pv_follow_ups").select("data");
    const { data, error } = caseId ? await query.eq("case_id", caseId) : await query;
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => r.data as unknown as FollowUpRequest);
  },

  requestFollowUp: async (
    caseId: string,
    requestedInformation: string,
    channel: string,
  ): Promise<FollowUpRequest> => {
    const actor = currentActor();
    const due = new Date();
    due.setDate(due.getDate() + 7);
    const row: FollowUpRequest = {
      id: newId("fu"),
      caseId,
      requestedInformation,
      requestedBy: actor.name,
      requestedAt: new Date().toISOString(),
      dueAt: due.toISOString(),
      status: "OPEN",
      channel: (channel as FollowUpRequest["channel"]) ?? "EMAIL",
    };
    const { error } = await supabase
      .from("pv_follow_ups")
      .insert({ id: row.id, case_id: caseId, data: toJson(row) });
    if (error) throw new Error(error.message);
    await recordAudit({
      action: "FOLLOW_UP_REQUESTED",
      entity: "Case",
      entityId: caseId,
      newValue: requestedInformation,
    });
    return row;
  },

  respondToFollowUp: async (requestId: string, note: string): Promise<FollowUpRequest> => {
    const { data, error } = await supabase
      .from("pv_follow_ups")
      .select("data")
      .eq("id", requestId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Follow-up request not found");
    const current = data.data as unknown as FollowUpRequest;
    const actor = currentActor();
    const next: FollowUpRequest = {
      ...current,
      status: "RESPONDED",
      responseNote: note,
      respondedBy: actor.name,
      respondedAt: new Date().toISOString(),
    };
    const { error: updateError } = await supabase
      .from("pv_follow_ups")
      .update({ data: toJson(next) })
      .eq("id", requestId);
    if (updateError) throw new Error(updateError.message);
    await recordAudit({
      action: "FOLLOW_UP_RESPONDED",
      entity: "FollowUpRequest",
      entityId: requestId,
      previousValue: current.status,
      newValue: "RESPONDED",
      reason: note,
    });
    return next;
  },

  /**
   * Lets a field associate act on follow-up feedback: update the case's
   * own submitted details and send it back through the workflow from the
   * start, rather than leaving it stuck wherever it was (Triage/Coding)
   * with now-stale data. Only the fields a field associate would
   * realistically need to correct are covered here — coding and
   * seriousness stay on their own dedicated tabs/workflows.
   */
  updateAndResubmit: async (
    caseId: string,
    patch: {
      patient: Partial<
        Pick<CaseDetail["patient"], "identifier" | "age" | "sex" | "weightKg" | "medicalHistory">
      >;
      reporter: Partial<
        Pick<CaseDetail["reporter"], "name" | "qualification" | "country" | "contact">
      >;
      product: Partial<
        Pick<
          CaseDetail["suspectProducts"][number],
          "reportedName" | "dose" | "route" | "indication" | "therapyStart" | "action"
        >
      >;
      reaction: Partial<
        Pick<CaseDetail["reactions"][number], "reportedTerm" | "onsetDate" | "outcome">
      >;
      narrative: string;
    },
    reason: string,
    openedVersion?: string,
  ): Promise<CaseDetail> => {
    const detail = await cases.get(caseId);
    assertCurrent(detail, openedVersion);
    const updatedProduct = {
      ...(detail.suspectProducts[0] ?? { reportedName: "" }),
      ...patch.product,
    };
    // A dictionary code belongs to the words it was accepted for.
    if (updatedProduct.reportedName !== detail.suspectProducts[0]?.reportedName)
      updatedProduct.codedTerm = null;
    const updatedReaction = {
      ...(detail.reactions[0] ?? { reportedTerm: "", outcome: "UNKNOWN" as const }),
      ...patch.reaction,
    };
    if (updatedReaction.reportedTerm !== detail.reactions[0]?.reportedTerm)
      updatedReaction.codedTerm = null;
    const next: CaseDetail = {
      ...detail,
      patient: { ...detail.patient, ...patch.patient },
      reporter: { ...detail.reporter, ...patch.reporter },
      suspectProducts: [updatedProduct, ...detail.suspectProducts.slice(1)],
      reactions: [updatedReaction, ...detail.reactions.slice(1)],
      product: updatedProduct.reportedName,
      reaction: updatedReaction.reportedTerm,
      narrative: patch.narrative,
      workflowStep: "INTAKE",
      workflowState: stepStates("INTAKE"),
    };
    // The facts changed, so causality is judged again at the next Review.
    delete next.causality;
    const version = await saveCase(next);
    await recordAudit({
      action: "CASE_UPDATED_RESUBMITTED",
      entity: "Case",
      entityId: caseId,
      previousValue: detail.workflowStep,
      newValue: "INTAKE",
      reason,
    });
    return { ...next, version };
  },

  /**
   * Replaces a case's dynamic (non-canonical) field list wholesale — the
   * caller sends the full, already-edited array (added/edited/removed),
   * since editing happens client-side before one save. Deliberately
   * independent of updateAndResubmit/canEditThisCase: dynamic fields are
   * supplementary case metadata, not core clinical data, so they don't
   * require the stricter resubmit-to-Intake workflow reset that editing
   * patient/reporter/product/reaction does.
   */
  recordHolderForward: async (caseId: string, input: ForwardInput): Promise<CaseDetail> => {
    const actor = currentActor();
    const detail = await cases.get(caseId);
    const forward: HolderForward = {
      id: newId("fwd"),
      productName: input.productName.trim(),
      holder: input.holder.trim(),
      ...(input.contact?.trim() ? { contact: input.contact.trim() } : {}),
      method: input.method,
      sentOn: input.sentOn,
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      recordedBy: actor.name,
      recordedAt: new Date().toISOString(),
    };
    const next: CaseDetail = {
      ...detail,
      holderForwards: [...(detail.holderForwards ?? []), forward],
    };
    const version = await saveCase(next);
    await recordAudit({
      action: "CASE_FORWARDED_TO_HOLDER",
      entity: "Case",
      entityId: caseId,
      newValue: `${forward.productName} → ${forward.holder} (${forward.method.toLowerCase()}, sent ${forward.sentOn})`,
      reason:
        forward.note ?? "Third-party product report passed to its marketing authorisation holder",
    });
    return { ...next, version };
  },

  /** Replaces the narrative only; the workflow step is unchanged. */
  updateNarrative: async (
    caseId: string,
    narrative: string,
    openedVersion?: string,
  ): Promise<CaseDetail> => {
    const detail = await cases.get(caseId);
    assertCurrent(detail, openedVersion);
    const next: CaseDetail = { ...detail, narrative };
    const version = await saveCase(next);
    await recordAudit({
      action: "CASE_NARRATIVE_UPDATED",
      entity: "Case",
      entityId: caseId,
      previousValue: detail.narrative || "(empty)",
      newValue: narrative,
    });
    return { ...next, version };
  },

  updateDynamicFields: async (
    caseId: string,
    dynamicFields: DynamicField[],
    openedVersion?: string,
  ): Promise<CaseDetail> => {
    const detail = await cases.get(caseId);
    assertCurrent(detail, openedVersion);
    const next: CaseDetail = { ...detail, dynamicFields };
    const version = await saveCase(next);
    await recordAudit({
      action: "CASE_DYNAMIC_FIELDS_UPDATED",
      entity: "Case",
      entityId: caseId,
      previousValue: `${detail.dynamicFields?.length ?? 0} field(s)`,
      newValue: `${dynamicFields.length} field(s)`,
    });
    return { ...next, version };
  },
};
