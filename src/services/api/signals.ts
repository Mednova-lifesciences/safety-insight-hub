import { supabase } from "@/integrations/supabase/client";
import { currentActor, newId, recordAudit, toJson } from "./db";
import { normalizeLiteratureSourceUrl } from "@/services/literature/screener";
import type { Signal } from "@/types/pv";
import type { CatalogDrug } from "./products";

export interface DocumentSafetyCandidate {
  id: string;
  productId: string | null;
  documentId: string | null;
  documentVersionId: string | null;
  chunkId: string | null;
  finding: string;
  sourceExcerpt: string | null;
  pageNumber: number | null;
  sectionReference: string | null;
  candidateStatus: "CANDIDATE" | "FLAGGED" | "DISMISSED" | "UNDER_ASSESSMENT";
  priority: string | null;
  assignedReviewerId: string | null;
  reviewerNote: string | null;
  existingSignalId: string | null;
  createdAt: string;
}

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Standard disproportionality screening (Evans et al.): a product/reaction
 * pair is a signal candidate when, across a 2x2 contingency table built
 * from every other case in the system, it has at least MIN_CASES reports,
 * a Proportional Reporting Ratio >= MIN_PRR, and a (Yates-corrected)
 * chi-square >= MIN_CHI_SQUARE. This is the actual textbook rule of thumb
 * used for first-pass signal screening — not a demo threshold.
 */
const MIN_CASES = 3;
const MIN_PRR = 2;
const MIN_CHI_SQUARE = 4;

interface SignalCandidate {
  product: string;
  reaction: string;
  caseIds: string[];
  prr: number;
  chiSquare: number;
}

function computeCandidates(
  cases: { id: string; product: string; reaction: string }[],
): SignalCandidate[] {
  const total = cases.length;
  const productCounts = new Map<string, number>();
  const reactionCounts = new Map<string, number>();
  const pairs = new Map<
    string,
    { product: string; reaction: string; normProduct: string; normReaction: string; ids: string[] }
  >();

  for (const c of cases) {
    const p = norm(c.product);
    const r = norm(c.reaction);
    productCounts.set(p, (productCounts.get(p) ?? 0) + 1);
    reactionCounts.set(r, (reactionCounts.get(r) ?? 0) + 1);
    // A pipe-joined key is enough here since product/reaction text in
    // practice never contains a literal pipe; normProduct/normReaction are
    // also kept directly on the entry so nothing needs to be parsed back
    // out of the key.
    const key = `${p}|${r}`;
    const entry = pairs.get(key) ?? {
      product: c.product,
      reaction: c.reaction,
      normProduct: p,
      normReaction: r,
      ids: [] as string[],
    };
    entry.ids.push(c.id);
    pairs.set(key, entry);
  }

  const candidates: SignalCandidate[] = [];
  for (const entry of pairs.values()) {
    const p = entry.normProduct;
    const r = entry.normReaction;
    const a = entry.ids.length;
    if (a < MIN_CASES) continue;

    const b = (productCounts.get(p) ?? 0) - a;
    const cCount = (reactionCounts.get(r) ?? 0) - a;
    const d = total - a - b - cCount;
    if (a + b <= 0 || cCount + d <= 0) continue;

    const prr = a / (a + b) / (cCount / (cCount + d));
    if (!Number.isFinite(prr) || prr < MIN_PRR) continue;

    const n = a + b + cCount + d;
    const ad = a * d;
    const bc = b * cCount;
    const chiDenominator = (a + b) * (cCount + d) * (a + cCount) * (b + d);
    const chiSquare =
      chiDenominator > 0 ? (n * (Math.abs(ad - bc) - n / 2) ** 2) / chiDenominator : 0;
    if (chiSquare < MIN_CHI_SQUARE) continue;

    candidates.push({
      product: entry.product,
      reaction: entry.reaction,
      caseIds: entry.ids,
      prr,
      chiSquare,
    });
  }
  return candidates;
}

async function readSignal(signalId: string): Promise<Signal> {
  const { data, error } = await supabase
    .from("pv_signals")
    .select("data")
    .eq("id", signalId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Signal not found");
  return data.data as unknown as Signal;
}

async function saveSignal(signal: Signal, previous: Signal): Promise<Signal> {
  // Compare the complete previous JSON record; stale reviewers must reload rather
  // than silently overwrite one another's decisions or closure rationale.
  const { data, error } = await supabase
    .from("pv_signals")
    .update({ data: toJson(signal) })
    .eq("id", signal.id)
    .eq("data", JSON.stringify(previous))
    .select("id").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("The signal changed or is not editable. Reload Signal Review and try again.");
  return signal;
}

/**
 * Automated detection can only flag a candidate (POTENTIAL). Only a human
 * with signal.decide permission can move a signal to CONFIRMED or REFUTED —
 * enforced client-side via usePermission today; org membership (who can act
 * on this signal at all) is enforced server-side by RLS.
 */
export const signals = {
  list: async (status?: string): Promise<Signal[]> => {
    const { data, error } = await supabase.from("pv_signals").select("data");
    if (error) throw new Error(error.message);
    // Decisions from the administrator-side line-list screen live in the
    // same table but are not this page's signals (see signal-screen.ts).
    const rows = (data ?? [])
      .map((r) => r.data as unknown as Signal)
      .filter((s) => s.source !== "LINE_LIST");
    return status ? rows.filter((s) => s.status === status) : rows;
  },

  /** PSUR includes every recorded decision, including administrator line-list screening. */
  listForPsur: async (): Promise<Signal[]> => {
    const { data, error } = await supabase.from("pv_signals").select("data");
    if (error) throw new Error(error.message);
    return (data ?? []).map(r => r.data as unknown as Signal);
  },

  get: (signalId: string) => readSignal(signalId),

  update: async (
    signalId: string,
    changes: {
      product?: string;
      reaction?: string;
      detectionMethod?: string;
      detectionPeriod?: string;
      rationale?: string;
    },
  ): Promise<Signal> => {
    const signal = await readSignal(signalId);
    const next: Signal = {
      ...signal,
      ...(changes.product?.trim() ? { product: changes.product.trim() } : {}),
      ...(changes.product?.trim() && changes.product.trim() !== signal.product.trim()
        ? { productId: undefined }
        : {}),
      ...(changes.reaction?.trim() ? { reaction: changes.reaction.trim() } : {}),
      ...(changes.detectionMethod?.trim()
        ? { detectionMethod: changes.detectionMethod.trim() }
        : {}),
      ...(changes.detectionPeriod?.trim()
        ? { detectionPeriod: changes.detectionPeriod.trim() }
        : {}),
      ...(changes.rationale !== undefined ? { rationale: changes.rationale.trim() || null } : {}),
    };
    await saveSignal(next, signal);
    await recordAudit({
      action: "SIGNAL_EDITED",
      entity: "Signal",
      entityId: signalId,
      previousValue: `${signal.product} / ${signal.reaction}`,
      newValue: `${next.product} / ${next.reaction}`,
      reason: "Authorized signal record edit",
    });
    return next;
  },

  dismiss: async (signalId: string, rationale: string): Promise<Signal> => {
    const signal = await readSignal(signalId);
    if (rationale.trim().length < 10)
      throw new Error("A documented monitoring rationale is required.");
    if (signal.status !== "POTENTIAL" && signal.status !== "UNDER_REVIEW")
      throw new Error("Only unresolved candidates can move to monitoring.");
    const next: Signal = {
      ...signal,
      status: "MONITOR",
      reviewer: currentActor().name,
      rationale: rationale.trim(),
      decidedAt: new Date().toISOString(),
    };
    await saveSignal(next, signal);
    await recordAudit({
      action: "SIGNAL_DISMISSED",
      entity: "Signal",
      entityId: signalId,
      previousValue: signal.status,
      newValue: "MONITOR",
      reason: rationale.trim(),
    });
    return next;
  },

  setLiteratureSourceUrl: async (signalId: string, value: string): Promise<Signal> => {
    const sourceUrl = normalizeLiteratureSourceUrl(value);
    if (!sourceUrl) throw new Error("Enter a valid HTTPS link to the original article.");

    const signal = await readSignal(signalId);
    if (!signal.literature) throw new Error("This signal has no literature source.");

    const next: Signal = {
      ...signal,
      literature: { ...signal.literature, sourceUrl },
    };
    await saveSignal(next, signal);
    await recordAudit({
      action: "SIGNAL_SOURCE_LINK_UPDATED",
      entity: "Signal",
      entityId: signalId,
      previousValue: signal.literature.sourceUrl ?? "No source URL",
      newValue: sourceUrl,
    });
    return next;
  },

  startReview: async (signalId: string): Promise<Signal> => {
    const signal = await readSignal(signalId);
    if (signal.status !== "POTENTIAL" && signal.status !== "MONITOR") throw new Error("This signal is not awaiting review.");
    const next: Signal = { ...signal, status: "UNDER_REVIEW", reviewer: currentActor().name };
    await saveSignal(next, signal);
    await recordAudit({
      action: "SIGNAL_REVIEW_STARTED",
      entity: "Signal",
      entityId: signalId,
      previousValue: signal.status,
      newValue: "UNDER_REVIEW",
    });
    return next;
  },

  decide: async (
    signalId: string,
    decision: "CONFIRMED" | "REFUTED",
    rationale: string,
  ): Promise<Signal> => {
    const signal = await readSignal(signalId);
    if (rationale.trim().length < 10) throw new Error("A documented rationale is required before recording a decision.");
    if (signal.status !== "POTENTIAL" && signal.status !== "UNDER_REVIEW" && signal.status !== "MONITOR")
      throw new Error("This signal has already been decided.");
    const actor = currentActor();
    const next: Signal = {
      ...signal,
      status: decision,
      reviewer: actor.name,
      rationale: rationale.trim(),
      decidedAt: new Date().toISOString(),
    };
    await saveSignal(next, signal);
    await recordAudit({
      action: "SIGNAL_DECIDED",
      entity: "Signal",
      entityId: signalId,
      previousValue: signal.status,
      newValue: decision,
      reason: rationale,
    });
    return next;
  },

  close: async (signalId: string, rationale: string): Promise<Signal> => {
    const signal = await readSignal(signalId);
    if (signal.status !== "CONFIRMED" || signal.closedAt) throw new Error("Only an open confirmed signal can be closed.");
    if (rationale.trim().length < 10) throw new Error("Document completed evaluation, actions or justification before closure.");
    const next: Signal = { ...signal, closedAt: new Date().toISOString(), closedBy: currentActor().name, closureRationale: rationale.trim() };
    await saveSignal(next, signal);
    await recordAudit({ action: "SIGNAL_CLOSED", entity: "Signal", entityId: signalId, previousValue: "CONFIRMED_OPEN", newValue: "CONFIRMED_CLOSED", reason: rationale.trim() });
    return next;
  },

  documentCandidate: async (payload: {
    productId: string;
    documentId: string;
    documentVersionId: string;
    chunkId?: string;
    finding: string;
    sourceExcerpt?: string;
    pageNumber?: number;
    sectionReference?: string;
  }): Promise<string> => {
    const deduplicationText = `${payload.productId}|${payload.documentId}|${payload.documentVersionId}|${payload.finding.trim().toLowerCase()}`;
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(deduplicationText));
    const deduplicationHash = Array.from(new Uint8Array(hash))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    const { data: product } = await supabase
      .from("pv_products")
      .select("organization_id")
      .eq("id", payload.productId)
      .maybeSingle();
    if (!product?.organization_id) {
      throw new Error("The product organisation could not be determined.");
    }
    const { data: existing } = await supabase
      .from("pv_safety_candidates")
      .select("id,source_reference,data")
      .eq("organization_id", product.organization_id)
      .eq("deduplication_hash", deduplicationHash)
      .maybeSingle();
    const id = existing?.id ? String(existing.id) : newId("sfc");
    const existingReferences =
      existing?.data && typeof existing.data === "object"
        ? (existing.data as Record<string, unknown>)["supportingReferences"]
        : undefined;
    const references = Array.isArray(existingReferences) ? existingReferences : [];
    const reference = {
      documentId: payload.documentId,
      documentVersionId: payload.documentVersionId,
      chunkId: payload.chunkId ?? null,
      pageNumber: payload.pageNumber ?? null,
      sectionReference: payload.sectionReference ?? null,
    };
    const uniqueReferences = [...references, reference].filter(
      (item, index, all) =>
        all.findIndex((candidate) => JSON.stringify(candidate) === JSON.stringify(item)) === index,
    );
    const row = {
      organization_id: product.organization_id,
      product_id: payload.productId,
      document_id: payload.documentId,
      document_version_id: payload.documentVersionId,
      chunk_id: payload.chunkId ?? null,
      source_type: "DOCUMENT",
      finding: payload.finding,
      source_excerpt: payload.sourceExcerpt ?? null,
      page_number: payload.pageNumber ?? null,
      section_reference: payload.sectionReference ?? null,
      candidate_status: "CANDIDATE",
      deduplication_hash: deduplicationHash,
      source_reference: reference,
      data: {
        source: "DOCUMENT",
        supportingReferences: uniqueReferences,
      },
    };
    const { error } = existing?.id
      ? await supabase
          .from("pv_safety_candidates")
          .update({ source_reference: toJson(reference), data: toJson({ source: "DOCUMENT", supportingReferences: uniqueReferences }), updated_at: new Date().toISOString() })
          .eq("id", id)
          .eq("organization_id", product.organization_id)
      : await supabase.from("pv_safety_candidates").insert({ id, ...row, data: toJson(row.data) });
    if (error) throw new Error(error.message);
    await recordAudit({
      action: "DOCUMENT_SAFETY_CANDIDATE_CREATED",
      entity: "SafetyCandidate",
      entityId: id,
      newValue: payload.finding,
      reason: "AI-assisted document finding requires human assessment",
    });
    return id;
  },

  documentCandidates: async (): Promise<DocumentSafetyCandidate[]> => {
    const { data, error } = await supabase
      .from("pv_safety_candidates")
      .select(
        "id,product_id,document_id,document_version_id,chunk_id,finding,source_excerpt,page_number,section_reference,candidate_status,priority,assigned_reviewer_id,reviewer_note,existing_signal_id,created_at",
      )
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => ({
      id: String(row.id),
      productId: row.product_id ? String(row.product_id) : null,
      documentId: row.document_id ? String(row.document_id) : null,
      documentVersionId: row.document_version_id ? String(row.document_version_id) : null,
      chunkId: row.chunk_id ? String(row.chunk_id) : null,
      finding: String(row.finding),
      sourceExcerpt: row.source_excerpt ? String(row.source_excerpt) : null,
      pageNumber: typeof row.page_number === "number" ? row.page_number : null,
      sectionReference: row.section_reference ? String(row.section_reference) : null,
      candidateStatus: row.candidate_status as DocumentSafetyCandidate["candidateStatus"],
      priority: row.priority ? String(row.priority) : null,
      assignedReviewerId: row.assigned_reviewer_id ? String(row.assigned_reviewer_id) : null,
      reviewerNote: row.reviewer_note ? String(row.reviewer_note) : null,
      existingSignalId: row.existing_signal_id ? String(row.existing_signal_id) : null,
      createdAt: String(row.created_at),
    }));
  },

  reviewDocumentCandidate: async (input: {
    candidateId: string;
    status: "FLAGGED" | "DISMISSED" | "UNDER_ASSESSMENT";
    note: string;
    priority?: string;
    existingSignalId?: string;
  }): Promise<void> => {
    if (!input.note.trim()) throw new Error("A documented review note is required.");
    const { error } = await supabase
      .from("pv_safety_candidates")
      .update({
        candidate_status: input.status,
        reviewer_note: input.note.trim(),
        priority: input.priority ?? null,
        ...(input.existingSignalId ? { existing_signal_id: input.existingSignalId } : {}),
        reviewer_id: currentActor().name,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.candidateId);
    if (error) throw new Error(error.message);
    await recordAudit({
      action: "DOCUMENT_SAFETY_CANDIDATE_REVIEWED",
      entity: "SafetyCandidate",
      entityId: input.candidateId,
      newValue: input.status,
      reason: input.note.trim(),
    });
  },

  /** A reviewer explicitly promotes a document finding; AI suggestions alone never create signals. */
  promoteDocumentCandidate: async (candidateId: string, note: string): Promise<Signal> => {
    if (note.trim().length < 10) throw new Error("Document the reviewed evidence and reason for raising a candidate.");
    const candidate = (await signals.documentCandidates()).find(c => c.id === candidateId);
    if (!candidate?.productId || !candidate.documentId || !candidate.documentVersionId || candidate.candidateStatus === "DISMISSED")
      throw new Error("A non-dismissed product-linked document finding with source provenance is required.");
    const existing = (await signals.list()).find(s => s.id === candidate.existingSignalId || s.documentEvidence?.candidateId === candidateId);
    if (existing) {
      if (!candidate.existingSignalId) await signals.reviewDocumentCandidate({ candidateId, status:"UNDER_ASSESSMENT", note, existingSignalId:existing.id });
      return existing;
    }
    const {data: product, error: productError} = await supabase.from("pv_products").select("data").eq("id",candidate.productId).maybeSingle();
    if (productError) throw new Error(productError.message);
    const drug = product?.data as unknown as CatalogDrug | undefined;
    if (!drug?.name) throw new Error("The linked catalog product is not available.");
    const now = new Date().toISOString();
    const row: Signal = {
      id:newId("sig"), reference:`SIG-${now.slice(0,4)}-${Math.floor(1000+Math.random()*9000)}`,
      productId:candidate.productId, product:drug.name, reaction:candidate.finding,
      source:"DOCUMENT", detectedAt:now, createdAt:now, detectionMethod:"Reviewer-promoted document finding",
      detectionPeriod:`Screened ${now.slice(0,10)}`, caseCount:0, statistic:[], supportingCaseIds:[], status:"POTENTIAL",
      documentEvidence:{candidateId, documentId:candidate.documentId, documentVersionId:candidate.documentVersionId,
        pageNumber:candidate.pageNumber ?? undefined, sectionReference:candidate.sectionReference ?? undefined, reviewerNote:note.trim()},
    };
    const {error} = await supabase.from("pv_signals").insert({id:row.id,data:toJson(row)});
    if (error) throw new Error(error.message);
    await recordAudit({action:"DOCUMENT_SAFETY_SIGNAL_CREATED",entity:"Signal",entityId:row.id,newValue:row.reference,reason:note.trim()});
    await signals.reviewDocumentCandidate({candidateId,status:"UNDER_ASSESSMENT",note,existingSignalId:row.id});
    return row;
  },

  /**
   * Raises a POTENTIAL signal from a flagged local-literature article
   * (the weekly NAFDAC GVP screening duty). Literature signals carry no
   * supporting cases of their own — the article's provenance rides along
   * in `literature` so the Signal review page can triage without leaving
   * the app. Only a human with signal.decide can ever confirm or refute
   * it afterwards, same as any other signal.
   */
  createLiteratureSignal: async (payload: {
    product: string;
    productId?: string;
    reaction: string;
    literature: NonNullable<Signal["literature"]>;
  }): Promise<Signal> => {
    if (!payload.productId || !payload.product.trim() || payload.product === "Unspecified product")
      throw new Error("Select the registered product before creating a safety candidate.");
    if (!payload.reaction.trim() || payload.reaction.trim().toLowerCase() === "unspecified reaction")
      throw new Error("Document the suspected safety concern before creating a candidate.");
    const previous = (await signals.list()).find(s => s.productId === payload.productId && s.literature?.articleId === payload.literature.articleId);
    if (previous) {
      if (norm(previous.reaction) !== norm(payload.reaction)) throw new Error(`Source already linked to ${previous.reference}. Review the existing candidate before creating another concern.`);
      return previous;
    }
    const today = new Date().toISOString();
    const row: Signal = {
      id: newId("sig"),
      reference: `SIG-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
      product: payload.product,
      ...(payload.productId ? { productId: payload.productId } : {}),
      detectedAt: today,
      createdAt: today,
      reaction: payload.reaction.trim(),
      detectionMethod: "Literature monitoring — reviewer-identified concern",
      detectionPeriod: `Screened ${today.slice(0, 10)}`,
      caseCount: 0,
      statistic: [{ name: "Risk level", value: payload.literature.riskLevel }],
      supportingCaseIds: [],
      status: "POTENTIAL",
      literature: payload.literature,
    };
    const { error } = await supabase.from("pv_signals").insert({ id: row.id, data: toJson(row) });
    if (error) throw new Error(error.message);
    await recordAudit({
      action: "SIGNAL_LITERATURE_CREATED",
      entity: "Signal",
      entityId: row.id,
      newValue: `${row.reference} — ${payload.literature.publication}: ${payload.literature.headline}`,
      reason: `Keywords: ${payload.literature.keywords.join(", ")}`,
    });
    return row;
  },

  /**
   * Actually scans pv_cases for disproportionate product/reaction pairs
   * (see computeCandidates) instead of relying on hand-seeded rows. Existing
   * signals are matched by (product, reaction) and refreshed in place —
   * case count, supporting case IDs and statistics update, but status,
   * reviewer, and rationale are left untouched, since those represent a
   * human decision this engine must never silently overwrite. A pair with
   * no existing signal becomes a new POTENTIAL one.
   */
  runDetection: async (): Promise<{
    scanned: number;
    candidates: number;
    created: number;
    refreshed: number;
  }> => {
    const { data, error } = await supabase.from("pv_cases").select("data");
    if (error) throw new Error(error.message);
    const caseRows = (data ?? [])
      .map((r) => r.data as unknown as { id: string; product: string; reaction: string })
      .filter(
        (c) =>
          !!c.product &&
          !!c.reaction &&
          norm(c.product) !== "unspecified product" &&
          norm(c.reaction) !== "unspecified reaction",
      );

    const candidates = computeCandidates(caseRows);
    const existing = await signals.list();
    const existingByKey = new Map(
      existing.filter(s => !s.literature && !s.documentEvidence).map((s) => [`${norm(s.product)}|${norm(s.reaction)}`, s]),
    );

    let created = 0;
    let refreshed = 0;
    const today = new Date().toISOString().slice(0, 10);

    for (const cand of candidates) {
      const key = `${norm(cand.product)}|${norm(cand.reaction)}`;
      const existingSignal = existingByKey.get(key);
      const statistic = [
        { name: "PRR", value: cand.prr.toFixed(2) },
        { name: "Chi-square", value: cand.chiSquare.toFixed(2) },
      ];
      if (existingSignal) {
        await saveSignal({
          ...existingSignal,
          caseCount: cand.caseIds.length,
          supportingCaseIds: cand.caseIds,
          statistic,
          detectionMethod: "Disproportionality (PRR, Evans criteria)",
          detectedAt: existingSignal.detectedAt ?? existingSignal.detectionPeriod?.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0],
        }, existingSignal);
        refreshed++;
      } else {
        const row: Signal = {
          id: newId("sig"),
          reference: `SIG-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
          product: cand.product,
          reaction: cand.reaction,
          detectionMethod: "Disproportionality (PRR, Evans criteria)",
          detectionPeriod: `Computed ${today}`,
          detectedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          caseCount: cand.caseIds.length,
          statistic,
          supportingCaseIds: cand.caseIds,
          status: "POTENTIAL",
        };
        const { error: insertError } = await supabase
          .from("pv_signals")
          .insert({ id: row.id, data: toJson(row) });
        if (insertError) throw new Error(insertError.message);
        created++;
      }
    }

    await recordAudit({
      action: "SIGNAL_DETECTION_RUN",
      entity: "Signal",
      entityId: "bulk",
      newValue: `${candidates.length} candidate(s) found (${created} new, ${refreshed} refreshed)`,
      reason: `Scanned ${caseRows.length} case(s); threshold N>=${MIN_CASES}, PRR>=${MIN_PRR}, chi-square>=${MIN_CHI_SQUARE}`,
    });

    return { scanned: caseRows.length, candidates: candidates.length, created, refreshed };
  },
};
