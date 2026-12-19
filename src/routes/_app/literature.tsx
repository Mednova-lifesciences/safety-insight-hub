import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ChevronRight, Download, Newspaper, ScanSearch, Sparkles, Upload, X } from "lucide-react";
import { ai, type AiLiteratureAnalysis } from "@/services/api/ai";
import { isNotConfigured } from "@/services/api/client";
import { recordAudit } from "@/services/api/db";
import { signals as signalsApi } from "@/services/api/signals";
import {
  literatureSignalsToCsv,
  normalizeLiteratureSourceUrl,
  screenArticles,
  type FlaggedLiteratureSignal,
  type LiteratureArticle,
} from "@/services/literature/screener";
import { PageHeader, Paged, StatusPill } from "@/components/pv/primitives";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  monitoring,
  type EvidenceRecord,
  type EvidenceCategory,
  type SourceSyncStatus,
} from "@/services/api/monitoring";
import { products as productsApi } from "@/services/api/products";
import { literatureRuns, literatureSignalPayload } from "@/services/api/literature-runs";
import { isScreenableEvidence, matchesPublicationWindow } from "@/services/psur/draft/literature-selection";
import type { LiteratureRun } from "@/services/api/literature-runs";
import { usePvQuery } from "@/lib/data-source";
import {
  productSearchProfiles,
  type ProductIdentifier,
  type ProductSearchProfile,
} from "@/services/api/product-search-profile";

export const Route = createFileRoute("/_app/literature")({
  head: () => ({
    meta: [
      { title: "Literature & Global Safety Monitoring — MedNova PV Assist" },
      {
        name: "description",
        content:
          "Weekly local-literature surveillance: keyword screening plus AI-assisted clinical reading of Nigerian medical journals and health news.",
      },
      { property: "og:title", content: "Literature screening — MedNova PV Assist" },
      {
        property: "og:description",
        content: "Automated local literature surveillance feeding the signal review queue.",
      },
    ],
  }),
  component: LiteratureScreeningPage,
});

interface ScreeningResult {
  flag: FlaggedLiteratureSignal;
  ai: AiLiteratureAnalysis | null;
  aiState: "idle" | "loading" | "done" | "unavailable";
  aiNote: string | null;
  dismissed: boolean;
  signalReference: string | null;
}

const MONITORING_SOURCES: Record<string, { owner: string; url: string }> = {
  PubMed: {
    owner: "U.S. National Library of Medicine",
    url: "https://pubmed.ncbi.nlm.nih.gov",
  },
  "Europe PMC": {
    owner: "EMBL-EBI",
    url: "https://europepmc.org",
  },
  "FDA FAERS": {
    owner: "U.S. Food and Drug Administration",
    url: "https://open.fda.gov/apis/drug/event/",
  },
  "FDA MAUDE": {
    owner: "U.S. Food and Drug Administration",
    url: "https://open.fda.gov/apis/device/event/",
  },
  "ClinicalTrials.gov": {
    owner: "U.S. National Library of Medicine",
    url: "https://clinicaltrials.gov",
  },
  "FDA Drug Recalls": {
    owner: "U.S. Food and Drug Administration",
    url: "https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts",
  },
  NAFDAC: {
    owner: "National Agency for Food and Drug Administration and Control",
    url: "https://nafdac.gov.ng",
  },
  EMA: {
    owner: "European Medicines Agency",
    url: "https://www.ema.europa.eu",
  },
  MHRA: {
    owner: "Medicines and Healthcare products Regulatory Agency",
    url: "https://www.gov.uk/government/organisations/medicines-and-healthcare-products-regulatory-agency",
  },
  TGA: {
    owner: "Therapeutic Goods Administration, Australian Government",
    url: "https://www.tga.gov.au",
  },
  "Health Canada": {
    owner: "Health Canada",
    url: "https://www.canada.ca/en/health-canada.html",
  },
};

const EVIDENCE_FILTERS: { value: EvidenceCategory | "ALL"; label: string }[] = [
  { value: "ALL", label: "All evidence" },
  { value: "SCIENTIFIC_LITERATURE", label: "Scientific literature" },
  { value: "REGULATORY_SAFETY_UPDATE", label: "Regulatory updates" },
  { value: "PUBLIC_ADVERSE_EVENT", label: "Public adverse-event data" },
  { value: "RECALL_FSN", label: "Recalls and FSNs" },
  { value: "CLINICAL_TRIAL", label: "Clinical trials" },
];

function newUserId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `usr-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}

function LiteratureScreeningPage() {
  const [userArticles, setUserArticles] = useState<LiteratureArticle[]>([]);
  const [pastedText, setPastedText] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [screening, setScreening] = useState(false);
  const [monitorFrom, setMonitorFrom] = useState("");
  const [monitorTo, setMonitorTo] = useState("");
  const [candidateConcerns, setCandidateConcerns] = useState<Record<string, string>>({});
  const [extractingDoc, setExtractingDoc] = useState(false);
  const [results, setResults] = useState<ScreeningResult[]>([]);
  const [savedEvidence, setSavedEvidence] = useState<EvidenceRecord[]>([]);
  const [sourceStatuses, setSourceStatuses] = useState<SourceSyncStatus[]>([]);
  const [activeEvidenceCategory, setActiveEvidenceCategory] = useState<EvidenceCategory | "ALL">(
    "ALL",
  );
  const [sourceRunAt, setSourceRunAt] = useState<string | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [savingEvidenceId, setSavingEvidenceId] = useState<string | null>(null);
  const [articleUrl, setArticleUrl] = useState("");
  const [retrievingUrl, setRetrievingUrl] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [selectedProfile, setSelectedProfile] = useState<ProductSearchProfile | null>(null);
  const [selectedIdentifiers, setSelectedIdentifiers] = useState<ProductIdentifier[]>([]);
  const runLoadSequence = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const productQuery = usePvQuery(
    ["literature-products"],
    () => productsApi.list(),
    () => [],
  );

  useEffect(() => {
    if (!selectedProductId || !activeRunId) return;
    let active = true;
    literatureRuns.evidenceForProduct(selectedProductId).then(records => {
      if (active) setSavedEvidence(records.filter(isScreenableEvidence));
    }).catch(error => { if (active) toast.error(error instanceof Error ? error.message : "Saved monitoring history could not be read."); });
    return () => { active = false; };
  }, [selectedProductId, activeRunId]);

  const activeResults = useMemo(() => results.filter((r) => !r.dismissed), [results]);
  const highRiskCount = activeResults.filter((r) => r.flag.riskLevel === "HIGH").length;
  const windowEvidence = useMemo(() => savedEvidence.filter(record => matchesPublicationWindow(record, monitorFrom, monitorTo)), [savedEvidence, monitorFrom, monitorTo]);
  const visibleEvidence = useMemo(
    () =>
      activeEvidenceCategory === "ALL"
        ? windowEvidence
        : windowEvidence.filter((record) => record.source_type === activeEvidenceCategory),
    [activeEvidenceCategory, windowEvidence],
  );

  const applyMonitoringRun = useCallback((run: LiteratureRun | null) => {
    setSavedEvidence((run?.response.evidence ?? []).filter(isScreenableEvidence));
    if (run) {
      setMonitorFrom(run.response.from_date ?? "");
      setMonitorTo(run.response.to_date ?? "");
    }
    setSourceStatuses(run?.response.source_status ?? []);
    setSourceRunAt(run?.response.run_completed_at ?? null);
    setActiveRunId(run?.id ?? null);
    setActiveEvidenceCategory("ALL");
  }, []);

  const loadProductProfile = useCallback(async (productId: string) => {
    setSelectedProfile(null);
    setSelectedIdentifiers([]);
    if (!productId) return;
    try {
      const [profile, identifiers] = await Promise.all([
        productSearchProfiles.get(productId),
        productSearchProfiles.listIdentifiers(productId),
      ]);
      setSelectedProfile(profile);
      setSelectedIdentifiers(identifiers.filter((identifier) => identifier.active));
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not load the product search profile.",
      );
    }
  }, []);

  useEffect(() => {
    const availableProducts = productQuery.data?.data;
    if (!availableProducts) return;

    let active = true;
    const requestId = ++runLoadSequence.current;
    void literatureRuns
      .latest()
      .then((run) => {
        if (
          !active ||
          requestId !== runLoadSequence.current ||
          !run ||
          !availableProducts.some((product) => product.id === run.productId)
        ) {
          return;
        }
        setSelectedProductId(run.productId);
        applyMonitoringRun(run);
        void loadProductProfile(run.productId);
      })
      .catch((err: unknown) => {
        if (active) {
          toast.error(
            err instanceof Error
              ? `Saved Literature results could not be loaded: ${err.message}`
              : "Saved Literature results could not be loaded.",
          );
        }
      });

    return () => {
      active = false;
      runLoadSequence.current += 1;
    };
  }, [applyMonitoringRun, loadProductProfile, productQuery.data]);

  async function restoreMonitoringRun(productId: string) {
    const requestId = ++runLoadSequence.current;
    if (!productId) {
      applyMonitoringRun(null);
      return;
    }

    applyMonitoringRun(null);
    try {
      const run = await literatureRuns.latest(productId);
      if (requestId === runLoadSequence.current) applyMonitoringRun(run);
    } catch (err) {
      if (requestId === runLoadSequence.current) {
        toast.error(
          err instanceof Error
            ? `Saved Literature results could not be loaded: ${err.message}`
            : "Saved Literature results could not be loaded.",
        );
      }
    }
  }

  function updateResult(articleId: string, patch: Partial<ScreeningResult>) {
    setResults((prev) =>
      prev.map((r) => (r.flag.article.id === articleId ? { ...r, ...patch } : r)),
    );
  }

  async function reviewSavedEvidence(
    record: EvidenceRecord,
    update: Parameters<typeof literatureRuns.updateEvidence>[2],
    action: string,
    newValue: string,
    successMessage: string,
  ) {
    const runId = record.literature_run_id ?? activeRunId;
    if (!runId) {
      toast.error(
        "This evidence is not attached to a saved monitoring run. Run monitoring again before reviewing it.",
      );
      return;
    }
    setSavingEvidenceId(record.internal_id);
    try {
      await literatureRuns.updateEvidence(
        runId,
        record,
        update,
        action,
        newValue,
      );
      const history = await literatureRuns.evidenceForProduct(selectedProductId);
      setSavedEvidence(history.filter(isScreenableEvidence));
      toast.success(successMessage);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The evidence review could not be saved.");
    } finally {
      setSavingEvidenceId(null);
    }
  }

  async function createEvidenceCandidate(record: EvidenceRecord) {
    if (!isScreenableEvidence(record)) { toast.error("Product relevance must be established before creating a safety candidate."); return; }
    const concern = candidateConcerns[record.internal_id]?.trim();
    if (!concern) { toast.error("Record the suspected safety concern supported by the source."); return; }
    const product = productQuery.data?.data.find((item) => item.id === selectedProductId);
    if (!product) {
      toast.error("Select the product associated with this evidence before creating a candidate.");
      return;
    }
    const runId = record.literature_run_id ?? activeRunId;
    if (!runId) {
      toast.error(
        "This evidence is not attached to a saved monitoring run. Run monitoring again before reviewing it.",
      );
      return;
    }
    setSavingEvidenceId(record.internal_id);
    let createdReference: string | null = null;
    try {
      const created = await signalsApi.createLiteratureSignal({
        ...literatureSignalPayload(product.name, record),
        reaction: concern,
        productId: product.id,
      });
      createdReference = created.reference;
      await literatureRuns.updateEvidence(
        runId,
        record,
        {
          signal_status: "POTENTIAL",
          signal_id: created.id,
          signal_reference: created.reference,
        },
        "LITERATURE_EVIDENCE_SIGNAL_CREATED",
        `Potential safety candidate ${created.reference} created`,
      );
      const history = await literatureRuns.evidenceForProduct(selectedProductId);
      setSavedEvidence(history.filter(isScreenableEvidence));
      toast.success(
        `Safety candidate ${created.reference} created — awaiting review on the Signal page.`,
      );
    } catch (err) {
      const detail = err instanceof Error ? err.message : "unknown error";
      toast.error(
        createdReference
          ? `Candidate ${createdReference} was created, but its evidence link could not be saved: ${detail}`
          : `Could not create a safety candidate: ${detail}`,
      );
    } finally {
      setSavingEvidenceId(null);
    }
  }

  async function runScreening() {
    setScreening(true);
    try {
      const selectedProduct = productQuery.data?.data.find((drug) => drug.id === selectedProductId);
      if (!selectedProductId || !selectedProduct) {
        toast.error("Select a registered product before running global monitoring.");
        return;
      }
      if (monitorFrom && monitorTo && monitorFrom > monitorTo) {
        toast.error("The monitoring start date must be before its end date.");
        return;
      }
      const synced = await monitoring.sync({
        product_id: selectedProduct.id,
        product: selectedProduct.name,
        synonyms: selectedProduct.activeIngredient ? [selectedProduct.activeIngredient] : [],
        ...(monitorFrom ? { from_date: monitorFrom } : {}),
        ...(monitorTo ? { to_date: monitorTo } : {}),
        sources: [
          "pubmed",
          "europepmc",
          "openfda_drug",
          "openfda_device",
          "clinicaltrials",
          "fda_recalls",
          "nafdac",
          "ema",
          "mhra",
          "tga",
          "health_canada",
        ],
      });
      const saved = await literatureRuns.save(selectedProduct.id, selectedProduct.name, synced);
      applyMonitoringRun(saved);
      toast.success(
        `Monitoring completed and saved for ${selectedProduct.name} — ${synced.evidence.length} evidence record(s).`,
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? `Monitoring could not be completed and saved: ${err.message}`
          : "Monitoring could not be completed and saved.",
      );
      return;
    } finally {
      setScreening(false);
    }
  }

  function addUserArticle(
    title: string,
    text: string,
    ai?: { analysis: AiLiteratureAnalysis | null; note: string | null },
    sourceLabel = "Pasted by reviewer",
    articleSourceUrl = sourceUrl,
  ) {
    const normalizedSourceUrl = normalizeLiteratureSourceUrl(articleSourceUrl);
    if (articleSourceUrl.trim() && !normalizedSourceUrl) {
      toast.error("Enter a valid HTTPS link to the original article.");
      return false;
    }
    const article: LiteratureArticle = {
      id: newUserId(),
      title,
      publication: sourceLabel,
      sourceUrl: normalizedSourceUrl,
      date: new Date().toISOString().slice(0, 10),
      author: "Manual submission",
      text,
      origin: "user",
    };
    setUserArticles((prev) => [...prev, article]);
    const flag = screenArticles([article])[0];
    if (!flag) {
      toast.info("No safety keywords matched this text.");
      return true;
    }
    setResults((prev) => [
      ...prev.filter((r) => r.flag.article.id !== article.id),
      {
        flag,
        ai: ai?.analysis ?? null,
        aiState: ai
          ? ai.analysis
            ? ("done" as const)
            : ("unavailable" as const)
          : ("idle" as const),
        aiNote: ai?.note ?? null,
        dismissed: false,
        signalReference: null,
      },
    ]);
    toast.success(`Added and screened — flagged (${flag.riskLevel} risk).`);
    return true;
  }

  function screenPasted() {
    const text = pastedText.trim();
    if (!text) return;
    const firstLine = text.split("\n")[0]?.trim() ?? "";
    const title = firstLine.length > 8 ? firstLine.slice(0, 120) : "Pasted article text";
    if (addUserArticle(title, text)) {
      setPastedText("");
      setSourceUrl("");
    }
  }

  async function retrieveArticleUrl() {
    const url = articleUrl.trim();
    if (!url) return;
    setRetrievingUrl(true);
    try {
      const result = await monitoring.retrieveUrl(url);
      addUserArticle(
        result.title,
        result.text || result.title,
        undefined,
        result.publication || "Public article / safety information",
        result.canonical_url,
      );
      toast.success(
        result.error ??
          `Article URL processed as ${result.extraction_status.toLowerCase().replaceAll("_", " ")}.`,
      );
      setArticleUrl("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The article URL could not be retrieved.");
    } finally {
      setRetrievingUrl(false);
    }
  }

  async function onFileChosen(file: File) {
    const name = file.name.toLowerCase();

    if (name.endsWith(".txt") || name.endsWith(".md") || name.endsWith(".csv")) {
      const reader = new FileReader();
      reader.onload = () => {
        const text = typeof reader.result === "string" ? reader.result.trim() : "";
        if (!text) {
          toast.error("That file appears to be empty.");
          return;
        }
        const added = addUserArticle(
          file.name.replace(/\.[^.]+$/, ""),
          text.slice(0, 20_000),
          undefined,
          "Uploaded document",
        );
        if (added) setSourceUrl("");
      };
      reader.readAsText(file);
      return;
    }

    if (name.endsWith(".pdf") || name.endsWith(".docx")) {
      setExtractingDoc(true);
      try {
        const res = await ai.literature.analyzeDocument(file);
        if (!res.extracted_text.trim()) {
          toast.error(res.error ?? "Could not extract text from this document.");
          return;
        }
        const added = addUserArticle(
          file.name.replace(/\.[^.]+$/, ""),
          res.extracted_text,
          {
            analysis: res.ai_used ? res.analysis : null,
            note: res.ai_used
              ? (res.model ?? null)
              : (res.error ?? "AI analysis unavailable — keyword results only."),
          },
          "Uploaded document",
        );
        if (added) setSourceUrl("");
        if (res.truncated) {
          toast.info("Document was long — only the first portion was screened.");
        }
      } catch (err) {
        toast.error(
          isNotConfigured(err)
            ? "Document processing is temporarily unavailable. Please try again."
            : "Could not process this document.",
        );
      } finally {
        setExtractingDoc(false);
      }
      return;
    }

    toast.error("Unsupported file type — upload a PDF, Word (.docx) or plain-text file.");
  }

  async function analyzeWithAi(result: ScreeningResult) {
    const id = result.flag.article.id;
    updateResult(id, { aiState: "loading", aiNote: null });
    try {
      const res = await ai.literature.analyze({
        title: result.flag.article.title,
        text: result.flag.article.text,
      });
      if (!res.ai_used || !res.analysis) {
        updateResult(id, {
          aiState: "unavailable",
          aiNote: res.error ?? "AI analysis unavailable — keyword results only.",
        });
        return;
      }
      updateResult(id, { aiState: "done", ai: res.analysis, aiNote: res.model ?? null });
    } catch {
      updateResult(id, {
        aiState: "unavailable",
        aiNote: "AI analysis failed — keyword results only.",
      });
    }
  }

  async function createSignal(result: ScreeningResult) {
    const id = result.flag.article.id;
    const product = productQuery.data?.data.find(item => item.id === selectedProductId);
    const concern = candidateConcerns[id]?.trim();
    if (!product || !concern || result.flag.article.origin === "demo") {
      toast.error("Select the registered product and document a human-reviewed safety concern from a real source.");
      return;
    }
    setSavingEvidenceId(id);
    try {
      const created = await signalsApi.createLiteratureSignal({
        product: product.name,
        productId: product.id,
        reaction: concern,
        literature: {
          articleId: result.flag.article.id,
          publication: result.flag.article.publication,
          headline: result.flag.article.title,
          sourceUrl: normalizeLiteratureSourceUrl(result.flag.article.sourceUrl),
          publicationDate: result.flag.article.date,
          author: result.flag.article.author,
          keywords: result.flag.keywords,
          contextSnippet: result.flag.snippet,
          riskLevel: result.flag.riskLevel,
        },
      });
      toast.success(`Signal ${created.reference} created — awaiting review on the Signal page.`);
      updateResult(id, { signalReference: created.reference });
    } catch (err) {
      toast.error(
        isNotConfigured(err)
          ? "Service temporarily unavailable — the signal was not created."
          : err instanceof Error ? err.message : "Could not create the signal.",
      );
    } finally { setSavingEvidenceId(null); }
  }

  function dismiss(result: ScreeningResult) {
    updateResult(result.flag.article.id, { dismissed: true });
    void recordAudit({
      action: "LITERATURE_FINDING_DISMISSED",
      entity: "LiteratureArticle",
      entityId: result.flag.article.id,
      newValue: `${result.flag.article.publication}: ${result.flag.article.title}`,
      reason: "Reviewed — not actionable",
    });
  }

  function exportCsv() {
    const csv = literatureSignalsToCsv(activeResults.map((r) => r.flag));
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "mednova_literature_safety_signals.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <PageHeader
        title="Literature & Global Safety Monitoring"
        description="Scientific literature, regulatory safety updates, public adverse-event data, recalls, field safety notices and clinical-trial evidence. AI supports screening but does not decide signals or PSUR inclusion."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to="/quality-control">Journal quality control</Link>
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={activeResults.length === 0}
              onClick={exportCsv}
            >
              <Download className="size-4" /> Export CSV
            </Button>
          </div>
        }
      />

      <div className="space-y-4 p-6">
        <div className="rounded-md border border-info/30 bg-info-soft px-3 py-2 text-xs text-foreground">
          Keyword flags are triage signals only — they never auto-create anything. Creating a signal
          records an audited POTENTIAL entry on the Signal review page, where a qualified reviewer
          confirms or refutes it.
        </div>

        <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
          <section className="panel space-y-3 p-4">
            <p className="label-caps">Global monitoring corpus</p>
            <p className="text-sm text-muted-foreground">
              {sourceRunAt
                ? `Monitoring completed ${sourceRunAt.slice(0, 16).replace("T", " ")}. ${windowEvidence.length} relevant record(s) in the selected publication window; ${savedEvidence.length} across saved history.`
                : "Run monitoring to retrieve and save product-specific evidence for PSUR and literature review."}
            </p>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="literature-product">
                Monitoring product
              </label>
              <select
                id="literature-product"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={selectedProductId}
                disabled={screening}
                onChange={async (event) => {
                  const productId = event.target.value;
                  setSelectedProductId(productId);
                  void restoreMonitoringRun(productId);
                  await loadProductProfile(productId);
                }}
              >
                <option value="">Select a registered product</option>
                {(productQuery.data?.data ?? []).map((drug) => (
                  <option key={drug.id} value={drug.id}>
                    {drug.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <div><Label htmlFor="monitor-from">Publication from (optional)</Label>
                  <Input id="monitor-from" type="date" value={monitorFrom} disabled={screening} onChange={event => setMonitorFrom(event.target.value)} /></div>
                <div><Label htmlFor="monitor-to">Publication through (optional)</Label>
                  <Input id="monitor-to" type="date" value={monitorTo} disabled={screening} onChange={event => setMonitorTo(event.target.value)} /></div>
              </div>
              {selectedProductId && selectedProfile ? (
                <div className="space-y-1 rounded-md border border-border p-2">
                  <p className="text-xs text-muted-foreground">Verified profile identities</p>
                  <div className="flex flex-wrap gap-1">
                    {[
                      selectedProfile.registeredName,
                      selectedProfile.inn,
                      selectedProfile.genericName,
                      ...selectedProfile.brandNames,
                      ...selectedProfile.activeIngredients,
                    ]
                      .filter(
                        (value, index, values): value is string =>
                          !!value && values.indexOf(value) === index,
                      )
                      .map((value) => (
                        <StatusPill key={value} tone="success">
                          {value}
                        </StatusPill>
                      ))}
                  </div>
                  {selectedIdentifiers.filter(
                    (identifier) => identifier.verificationStatus === "VERIFIED",
                  ).length > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Verified identifiers:{" "}
                      {selectedIdentifiers
                        .filter((identifier) => identifier.verificationStatus === "VERIFIED")
                        .map((identifier) => `${identifier.identifierType}: ${identifier.value}`)
                        .join(" · ")}
                    </p>
                  ) : null}
                  {selectedIdentifiers.filter(
                    (identifier) => identifier.verificationStatus === "SUGGESTED",
                  ).length > 0 ? (
                    <p className="text-xs text-warning">
                      Suggested, unverified:{" "}
                      {selectedIdentifiers
                        .filter((identifier) => identifier.verificationStatus === "SUGGESTED")
                        .map((identifier) => identifier.value)
                        .join(" · ")}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="text-xs text-warning">
                  A registered product is required for production global monitoring.
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={screening || !selectedProductId} onClick={runScreening}>
                <ScanSearch className="size-4" />{" "}
                {screening ? "Synchronizing…" : "Run monitoring now"}
              </Button>
              {sourceRunAt ? (
                <span className="mono-num text-xs text-muted-foreground">
                  Last synchronized {sourceRunAt.slice(0, 16).replace("T", " ")}
                </span>
              ) : null}
            </div>
            {results.length > 0 ? (
              <div className="grid grid-cols-3 gap-2 pt-1">
                {[
                  ["Flagged", String(results.length)],
                  ["High risk", String(highRiskCount)],
                  ["Signals created", String(results.filter((r) => r.signalReference).length)],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-md border border-border px-3 py-2">
                    <p className="label-caps">{label}</p>
                    <p className="mono-num mt-0.5 text-xl font-semibold">{value}</p>
                  </div>
                ))}
              </div>
            ) : null}
          </section>

          <section className="panel space-y-3 p-4">
            <p className="label-caps">Screen your own article or notice</p>
            <p className="text-xs text-muted-foreground">
              Paste the article's text, or upload the actual document — PDFs and Word files are
              extracted server-side and read with AI before the keyword screen runs. Add its
              original HTTPS link so reviewers can open the source from Signal review.
            </p>
            <div className="space-y-2">
              <div className="space-y-1.5">
                <Label htmlFor="literature-source-url">Original article link (optional)</Label>
                <Input
                  id="literature-source-url"
                  type="url"
                  inputMode="url"
                  placeholder="https://journal.example/article"
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                />
              </div>
              <div className="flex gap-2">
                <Input
                  value={articleUrl}
                  onChange={(event) => setArticleUrl(event.target.value)}
                  placeholder="https://official source or publication URL"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!articleUrl.trim() || retrievingUrl}
                  onClick={retrieveArticleUrl}
                >
                  {retrievingUrl ? "Retrieving…" : "Retrieve URL"}
                </Button>
              </div>
            </div>
            <Textarea
              rows={5}
              placeholder="Paste the article's text here (title on the first line helps), then screen it…"
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!pastedText.trim()}
                onClick={screenPasted}
              >
                <ScanSearch className="size-4" /> Screen pasted text
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={extractingDoc}
                onClick={() => fileRef.current?.click()}
              >
                <Upload className="size-4" />
                {extractingDoc ? "Extracting & analyzing…" : "Upload PDF / Word / text"}
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.docx,.txt,.md,.csv"
                className="sr-only"
                disabled={extractingDoc}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) onFileChosen(f);
                }}
              />
            </div>
          </section>
        </div>

        {results.length > 0 ? (
          <section className="space-y-3">
            <p className="label-caps">Flagged publications</p>
            <Paged items={results}>
              {(pageItems) =>
                pageItems.map((r) => (
                  <details key={r.flag.article.id} className="group panel p-4">
                    <summary className="flex cursor-pointer list-none flex-wrap items-start gap-x-3 gap-y-1 [&::-webkit-details-marker]:hidden">
                      <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      <Newspaper className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{r.flag.article.title}</p>
                        <p className="mono-num mt-0.5 text-xs text-muted-foreground">
                          {r.flag.article.publication} · {r.flag.article.date} ·{" "}
                          {r.flag.article.author}
                        </p>
                      </div>
                      <StatusPill tone={r.flag.riskLevel === "HIGH" ? "critical" : "warning"}>
                        {r.flag.riskLevel} risk
                      </StatusPill>
                      <StatusPill tone={r.flag.article.origin === "demo" ? "neutral" : "info"}>
                        {r.flag.article.origin === "demo" ? "Demo corpus" : "Pasted"}
                      </StatusPill>
                      {r.signalReference ? (
                        <StatusPill tone="success">Signal {r.signalReference}</StatusPill>
                      ) : null}
                    </summary>

                    <div className="mt-3 space-y-3">
                      <div className="flex flex-wrap gap-1.5">
                        {r.flag.keywords.map((k) => (
                          <StatusPill key={k} tone="assist">
                            {k}
                          </StatusPill>
                        ))}
                      </div>

                      <p className="border-l-2 border-border pl-3 text-xs italic text-muted-foreground">
                        {r.flag.snippet}
                      </p>

                      {r.aiState === "done" && r.ai ? (
                        <div className="space-y-2 rounded-md border border-assist/30 bg-assist-soft px-3 py-2.5 text-sm">
                          <p className="flex items-center gap-1.5 text-xs font-medium text-assist">
                            <Sparkles className="size-3.5" /> AI assist — review before acting
                            {r.aiNote ? (
                              <span className="font-normal text-muted-foreground">
                                · {r.aiNote}
                              </span>
                            ) : null}
                          </p>
                          <p>{r.ai.summary}</p>
                          {r.ai.products.length > 0 || r.ai.reaction_terms.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {r.ai.products.map((p) => (
                                <StatusPill key={`p-${p}`} tone="neutral">
                                  {p}
                                </StatusPill>
                              ))}
                              {r.ai.reaction_terms.map((t) => (
                                <StatusPill key={`r-${t}`} tone="warning">
                                  {t}
                                </StatusPill>
                              ))}
                            </div>
                          ) : null}
                          <p className="text-xs text-muted-foreground">{r.ai.rationale}</p>
                        </div>
                      ) : null}
                      {r.aiState === "unavailable" ? (
                        <div className="rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-foreground">
                          {r.aiNote}
                        </div>
                      ) : null}
                      {r.aiState === "loading" ? (
                        <p className="animate-pulse text-xs text-muted-foreground">
                          Analyzing with AI…
                        </p>
                      ) : null}

                      {!r.signalReference && r.flag.article.origin !== "demo" ? (
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">Selected monitoring product: {productQuery.data?.data.find(p => p.id === selectedProductId)?.name ?? "Select a product above"}. Verify this source is relevant to that product.</p>
                          <Input aria-label={`Safety concern for ${r.flag.article.title}`} placeholder="Document the suspected safety concern (human reviewed)" value={candidateConcerns[r.flag.article.id] ?? ""} onChange={e => setCandidateConcerns(prev => ({...prev, [r.flag.article.id]: e.target.value}))} />
                        </div>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={r.aiState === "loading" || r.aiState === "done"}
                          onClick={() => analyzeWithAi(r)}
                        >
                          <Sparkles className="size-4" />
                          {r.aiState === "done" ? "AI analysis applied" : "Analyze with AI"}
                        </Button>
                        <Button
                          size="sm"
                          disabled={!!r.signalReference || savingEvidenceId !== null || !selectedProductId || !candidateConcerns[r.flag.article.id]?.trim() || r.flag.article.origin === "demo"}
                          onClick={() => createSignal(r)}
                        >
                          Create safety candidate
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => dismiss(r)}>
                          <X className="size-4" /> Dismiss
                        </Button>
                        {r.signalReference ? (
                          <Button asChild size="sm" variant="ghost">
                            <Link to="/signals" search={{ reference: r.signalReference }}>View on Signal review</Link>
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </details>
                ))
              }
            </Paged>
          </section>
        ) : null}

        {sourceRunAt ? (
          <section className="space-y-3">
            {sourceStatuses.length > 0 ? (
              <div className="panel space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="label-caps">Monitoring sources</p>
                  <span className="text-xs text-muted-foreground">
                    Reachability checked during the latest run
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">Each run retrieves a bounded set of records. Source failures, undated records and retrieval limits must be reconciled before claiming comprehensive reporting-period coverage.</p>
                <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                  {sourceStatuses.map((source) => {
                    const sourceInfo = MONITORING_SOURCES[source.source];
                    const reachable = source.status === "OPERATIONAL";
                    const notChecked = source.status === "NOT_CONFIGURED";
                    return (
                      <article
                        key={source.source}
                        className="rounded-md border border-border px-3 py-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-medium">{source.source}</p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              Owner: {sourceInfo?.owner ?? "Source provider"}
                            </p>
                          </div>
                          <StatusPill
                            tone={reachable ? "success" : notChecked ? "neutral" : "warning"}
                          >
                            {reachable ? "Reachable" : notChecked ? "Not checked" : "Not reachable"}
                          </StatusPill>
                        </div>
                        <p className="mt-2 text-xs text-muted-foreground">
                          {source.records_retrieved} record
                          {source.records_retrieved === 1 ? "" : "s"} retrieved ·{" "}
                          {source.duplicates} duplicate
                          {source.duplicates === 1 ? "" : "s"}
                        </p>
                        {source.message ? <p className="mt-1 text-xs text-muted-foreground">{source.message}</p> : null}
                        {sourceInfo ? (
                          <a
                            className="mt-2 inline-block text-xs text-primary underline-offset-4 hover:underline"
                            href={sourceInfo.url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Visit source website
                          </a>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="label-caps">Global monitoring results</p>
              <span className="mono-num text-xs text-muted-foreground">
                {windowEvidence.length} record{windowEvidence.length === 1 ? "" : "s"} in selected publication window
              </span>
            </div>
            <div
              className="flex flex-wrap items-center gap-2"
              aria-label="Filter evidence by category"
            >
              {EVIDENCE_FILTERS.map((filter) => {
                const count =
                  filter.value === "ALL"
                    ? windowEvidence.length
                    : windowEvidence.filter((record) => record.source_type === filter.value).length;
                return (
                  <Button
                    key={filter.value}
                    size="sm"
                    variant={activeEvidenceCategory === filter.value ? "default" : "outline"}
                    aria-pressed={activeEvidenceCategory === filter.value}
                    onClick={() => setActiveEvidenceCategory(filter.value)}
                  >
                    {filter.label} ({count})
                  </Button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              PSUR inclusion decisions are saved centrally. Eligible approved records synchronize into the product’s PSUR when opened or refreshed; signal candidates are assessed separately in Signal Review.
            </p>
            {windowEvidence.length > 0 ? (
              visibleEvidence.length > 0 ? (
                <Paged items={visibleEvidence}>
                  {(pageItems) =>
                    pageItems.map((record) => {
                      const saving = savingEvidenceId === record.internal_id;
                      const included = record.screening_status === "INCLUDED_IN_PSUR";
                      const excluded = record.screening_status === "EXCLUDED_FROM_PSUR";
                      const hasCandidate =
                        !!record.signal_id ||
                        !!record.signal_reference ||
                        record.signal_status !== "NOT_ASSESSED";
                      return (
                        <article key={record.internal_id} className="panel space-y-3 p-4">
                          <div className="flex flex-wrap items-start gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium">{record.title}</p>
                              <p className="mono-num mt-1 text-xs text-muted-foreground">
                                {record.source_name} · {record.jurisdiction} ·{" "}
                                {record.publication_date || "Publication date not reported"}
                              </p>
                            </div>
                            <StatusPill tone="assist">{record.evidence_category}</StatusPill>
                            {record.match_reason ? <span className="text-xs text-muted-foreground">{record.match_reason}</span> : null}
                            <StatusPill tone="neutral">
                              {record.extraction_status.replaceAll("_", " ")}
                            </StatusPill>
                            <StatusPill
                              tone={included ? "success" : excluded ? "warning" : "neutral"}
                            >
                              {included
                                ? "Included in PSUR"
                                : excluded
                                  ? "Excluded from PSUR"
                                  : "PSUR review pending"}
                            </StatusPill>
                            {hasCandidate ? (
                              <StatusPill tone="info">
                                {record.signal_reference
                                  ? `Safety candidate ${record.signal_reference}`
                                  : "Safety candidate created"}
                                {" · "}{record.signal_status === "ACCEPTED" ? "Confirmed" : record.signal_status === "NOT_VALIDATED" ? "Refuted" : record.signal_status === "UNDER_ASSESSMENT" ? "Under review" : record.signal_status === "MONITOR" ? "Monitoring" : "Potential"}
                              </StatusPill>
                            ) : null}
                          </div>
                          {record.abstract || record.content ? (
                            <p className="border-l-2 border-border pl-3 text-sm text-muted-foreground">
                              {record.abstract || record.content}
                            </p>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-2">
                            <Button asChild size="sm" variant="outline">
                              <a href={record.original_url} target="_blank" rel="noreferrer">
                                Open original source
                              </a>
                            </Button>
                            <Button
                              size="sm"
                              variant={included ? "secondary" : "outline"}
                              disabled={savingEvidenceId !== null || included || !activeRunId}
                              onClick={() =>
                                void reviewSavedEvidence(
                                  record,
                                  { screening_status: "INCLUDED_IN_PSUR" },
                                  "LITERATURE_EVIDENCE_INCLUDED_IN_PSUR",
                                  "Included in PSUR",
                                  "Evidence marked for PSUR inclusion.",
                                )
                              }
                            >
                              {saving
                                ? "Saving…"
                                : included
                                  ? "Included in PSUR"
                                  : "Include in PSUR"}
                            </Button>
                            <Button
                              size="sm"
                              variant={excluded ? "secondary" : "outline"}
                              disabled={savingEvidenceId !== null || excluded || !activeRunId}
                              onClick={() =>
                                void reviewSavedEvidence(
                                  record,
                                  { screening_status: "EXCLUDED_FROM_PSUR" },
                                  "LITERATURE_EVIDENCE_EXCLUDED_FROM_PSUR",
                                  "Excluded from PSUR",
                                  "Evidence excluded from the PSUR.",
                                )
                              }
                            >
                              {saving
                                ? "Saving…"
                                : excluded
                                  ? "Excluded from PSUR"
                                  : "Exclude from PSUR"}
                            </Button>
                            {hasCandidate ? (
                              <Button asChild size="sm" variant="ghost">
                                <Link to="/signals" search={record.signal_reference ? { reference: record.signal_reference } : { product: selectedProductId }}>View safety candidate</Link>
                              </Button>
                            ) : (
                              <div className="flex w-full flex-wrap items-center gap-2">
                                <Input aria-label={`Safety concern for ${record.title}`} placeholder="Suspected safety concern supported by this source"
                                  value={candidateConcerns[record.internal_id] ?? ""}
                                  onChange={event => setCandidateConcerns(previous => ({ ...previous, [record.internal_id]: event.target.value }))} />
                                <Button size="sm" disabled={savingEvidenceId !== null || !activeRunId || !candidateConcerns[record.internal_id]?.trim()}
                                  onClick={() => void createEvidenceCandidate(record)}>
                                  {saving ? "Saving…" : "Create safety candidate"}
                                </Button>
                              </div>
                            )}
                          </div>
                        </article>
                      );
                    })
                  }
                </Paged>
              ) : (
                <div className="panel px-4 py-6 text-sm text-muted-foreground">
                  No saved evidence in this category for the selected publication window.
                </div>
              )
            ) : (
              <div className="panel px-4 py-6 text-sm text-muted-foreground">
                No screened records are available in this publication window. Check the source status, date range and product profile; this is not evidence that no safety information exists.
              </div>
            )}
          </section>
        ) : null}
      </div>
    </>
  );
}
