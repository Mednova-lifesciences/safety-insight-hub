import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ChevronRight, Download, Newspaper, ScanSearch, Sparkles, Upload, X } from "lucide-react";
import { ai, type AiLiteratureAnalysis } from "@/services/api/ai";
import { isNotConfigured } from "@/services/api/client";
import { recordAudit } from "@/services/api/db";
import { signals as signalsApi } from "@/services/api/signals";
import {
  DEMO_LITERATURE_ARTICLES,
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
import { monitoring, type EvidenceRecord, type SourceSyncStatus } from "@/services/api/monitoring";
import { products as productsApi, type CatalogDrug } from "@/services/api/products";
import { literatureRuns, literatureSignalPayload } from "@/services/api/literature-runs";
import type { EvidenceReviewUpdate, LiteratureRun } from "@/services/api/literature-runs";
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

function newUserId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `usr-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}

function LiteratureScreeningPage() {
  const [userArticles, setUserArticles] = useState<LiteratureArticle[]>([]);
  const [pastedText, setPastedText] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [screenedAt, setScreenedAt] = useState<string | null>(null);
  const [screening, setScreening] = useState(false);
  const [extractingDoc, setExtractingDoc] = useState(false);
  const [results, setResults] = useState<ScreeningResult[]>([]);
  const [externalEvidence, setExternalEvidence] = useState<EvidenceRecord[]>([]);
  const [sourceStatus, setSourceStatus] = useState<SourceSyncStatus[]>([]);
  const [sourceRunAt, setSourceRunAt] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<EvidenceRecord["source_type"] | "ALL">("ALL");
  const [articleUrl, setArticleUrl] = useState("");
  const [retrievingUrl, setRetrievingUrl] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [selectedProfile, setSelectedProfile] = useState<ProductSearchProfile | null>(null);
  const [selectedIdentifiers, setSelectedIdentifiers] = useState<ProductIdentifier[]>([]);
  const [currentRunId, setCurrentRunId] = useState<string | null>(null);
  const [savingEvidenceId, setSavingEvidenceId] = useState<string | null>(null);
  const runLoadSequence = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const productQuery = usePvQuery(
    ["literature-products"],
    () => productsApi.list(),
    () => [],
  );

  const allArticles = useMemo(() => [...DEMO_LITERATURE_ARTICLES, ...userArticles], [userArticles]);
  const activeResults = useMemo(() => results.filter((r) => !r.dismissed), [results]);
  const highRiskCount = activeResults.filter((r) => r.flag.riskLevel === "HIGH").length;

  const applyMonitoringRun = useCallback((run: LiteratureRun | null) => {
    setCurrentRunId(run?.id ?? null);
    setExternalEvidence(run?.response.evidence ?? []);
    setSourceStatus(run?.response.source_status ?? []);
    setSourceRunAt(run?.response.run_completed_at ?? null);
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
      toast.error(err instanceof Error ? err.message : "Could not load the product search profile.");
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

  async function updateEvidenceReview(
    record: EvidenceRecord,
    update: EvidenceReviewUpdate,
    action: string,
    newValue: string,
    successMessage: string,
  ) {
    if (!currentRunId) {
      toast.error("Run global monitoring before changing saved evidence.");
      return;
    }
    setSavingEvidenceId(record.internal_id);
    try {
      const saved = await literatureRuns.updateEvidence(
        currentRunId,
        record,
        update,
        action,
        newValue,
      );
      setExternalEvidence(saved.response.evidence);
      toast.success(successMessage);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The evidence review could not be saved.");
    } finally {
      setSavingEvidenceId(null);
    }
  }

  async function createExternalSignal(record: EvidenceRecord) {
    if (record.signal_reference) return;
    const product = productQuery.data?.data.find((item) => item.id === selectedProductId);
    if (!product) {
      toast.error("Select a registered product before creating a signal candidate.");
      return;
    }
    if (!currentRunId) {
      toast.error("Run and save global monitoring before creating a signal candidate.");
      return;
    }

    setSavingEvidenceId(record.internal_id);
    try {
      const created = await signalsApi.createLiteratureSignal(
        literatureSignalPayload(product.name, record),
      );
      const update = {
        signal_status: "POTENTIAL" as const,
        signal_id: created.id,
        signal_reference: created.reference,
      };
      setExternalEvidence((items) =>
        items.map((item) =>
          item.internal_id === record.internal_id ? { ...item, ...update } : item,
        ),
      );

      try {
        const saved = await literatureRuns.updateEvidence(
          currentRunId,
          record,
          update,
          "LITERATURE_SIGNAL_CANDIDATE_CREATED",
          created.reference,
        );
        setExternalEvidence(saved.response.evidence);
        toast.success(`Signal ${created.reference} created and saved for Signal review.`);
      } catch (err) {
        toast.error(
          `Signal ${created.reference} was created, but its link could not be saved with the Literature results: ${
            err instanceof Error ? err.message : "unknown error"
          }`,
        );
      }
    } catch (err) {
      toast.error(
        isNotConfigured(err)
          ? "Service temporarily unavailable — the signal was not created."
          : err instanceof Error
            ? `Could not create the signal candidate: ${err.message}`
            : "Could not create the signal candidate.",
      );
    } finally {
      setSavingEvidenceId(null);
    }
  }

  function updateResult(articleId: string, patch: Partial<ScreeningResult>) {
    setResults((prev) =>
      prev.map((r) => (r.flag.article.id === articleId ? { ...r, ...patch } : r)),
    );
  }

  async function runScreening() {
    setScreening(true);
    try {
      const selectedProduct = productQuery.data?.data.find((drug) => drug.id === selectedProductId);
      if (!selectedProductId || !selectedProduct) {
        toast.error("Select a registered product before running global monitoring.");
        setScreening(false);
        return;
      }
      const synced = await monitoring.sync({
        product_id: selectedProduct.id,
        product: selectedProduct.name,
        synonyms: selectedProduct.activeIngredient ? [selectedProduct.activeIngredient] : [],
        sources: ["pubmed", "europepmc", "openfda_drug", "openfda_device", "clinicaltrials", "fda_recalls", "nafdac", "ema", "mhra", "tga", "health_canada"],
      });
      setExternalEvidence(synced.evidence);
      setSourceStatus(synced.source_status);
      setSourceRunAt(synced.run_completed_at);
      try {
        const saved = await literatureRuns.save(selectedProduct.id, selectedProduct.name, synced);
        applyMonitoringRun(saved);
        toast.success(
          `${synced.evidence.length} external evidence record(s) retrieved and saved for your organisation.`,
        );
      } catch (err) {
        setCurrentRunId(null);
        toast.error(
          `Evidence was retrieved, but could not be saved for your organisation: ${
            err instanceof Error ? err.message : "unknown error"
          }`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Global safety monitoring could not start.");
    }

    const flagged = screenArticles(allArticles);
    setResults(
      flagged.map((flag) => ({
        flag,
        ai: null,
        aiState: "idle" as const,
        aiNote: null,
        dismissed: false,
        signalReference: null,
      })),
    );
    setScreenedAt(new Date().toISOString());
    setScreening(false);
    toast.success(
      `${allArticles.length} publication(s) screened — ${flagged.length} flagged for review.`,
    );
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
    setScreenedAt((prev) => prev ?? new Date().toISOString());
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
      toast.success(result.error ?? `Article URL processed as ${result.extraction_status.toLowerCase().replaceAll("_", " ")}.`);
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
    try {
      const created = await signalsApi.createLiteratureSignal({
        product: result.ai?.products[0] ?? "Unspecified product",
        reaction: result.ai?.reaction_terms[0] ?? "Unspecified reaction",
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
          : "Could not create the signal.",
      );
    }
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
              {externalEvidence.length > 0
                ? `${externalEvidence.length} retrieved evidence records across connected sources. Search results and review decisions are saved for your organisation.`
                : "Run a synchronization to retrieve real PubMed, Europe PMC, OpenFDA and ClinicalTrials.gov evidence."}
            </p>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="literature-product">Monitoring product</label>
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
                  <option key={drug.id} value={drug.id}>{drug.name}</option>
                ))}
              </select>
              {selectedProductId && selectedProfile ? (
                <div className="space-y-1 rounded-md border border-border p-2">
                  <p className="text-xs text-muted-foreground">Verified profile identities</p>
                  <div className="flex flex-wrap gap-1">
                    {[selectedProfile.registeredName, selectedProfile.inn, selectedProfile.genericName, ...selectedProfile.brandNames, ...selectedProfile.activeIngredients]
                      .filter((value, index, values): value is string => !!value && values.indexOf(value) === index)
                      .map((value) => <StatusPill key={value} tone="success">{value}</StatusPill>) }
                  </div>
                  {selectedIdentifiers.filter((identifier) => identifier.verificationStatus === "VERIFIED").length > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Verified identifiers: {selectedIdentifiers.filter((identifier) => identifier.verificationStatus === "VERIFIED").map((identifier) => `${identifier.identifierType}: ${identifier.value}`).join(" · ")}
                    </p>
                  ) : null}
                  {selectedIdentifiers.filter((identifier) => identifier.verificationStatus === "SUGGESTED").length > 0 ? (
                    <p className="text-xs text-warning">
                      Suggested, unverified: {selectedIdentifiers.filter((identifier) => identifier.verificationStatus === "SUGGESTED").map((identifier) => identifier.value).join(" · ")}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="text-xs text-warning">A registered product is required for production global monitoring.</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={screening || !selectedProductId} onClick={runScreening}>
                <ScanSearch className="size-4" /> {screening ? "Synchronizing…" : "Run monitoring now"}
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

        {sourceStatus.length > 0 ? (
          <section className="panel p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="label-caps">Source synchronization health</p>
              {sourceRunAt ? <span className="mono-num text-xs text-muted-foreground">Run completed {sourceRunAt.slice(0, 16).replace("T", " ")}</span> : null}
            </div>
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-5">
              {sourceStatus.map((source) => (
                <div key={source.source} className="rounded-md border border-border px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium">{source.source}</p>
                    <StatusPill tone={source.status === "OPERATIONAL" ? "success" : source.status === "NOT_CONFIGURED" ? "neutral" : "warning"}>{source.status}</StatusPill>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {source.records_retrieved} retrieved · {source.duplicates} duplicates
                  </p>
                  {source.message ? <p className="mt-1 text-xs text-warning">{source.message}</p> : null}
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {externalEvidence.length > 0 ? (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {(["ALL", "SCIENTIFIC_LITERATURE", "REGULATORY_SAFETY_UPDATE", "PUBLIC_ADVERSE_EVENT", "RECALL_FSN", "CLINICAL_TRIAL"] as const).map((category) => (
                <Button
                  key={category}
                  size="sm"
                  variant={activeCategory === category ? "default" : "outline"}
                  onClick={() => setActiveCategory(category)}
                >
                  {category === "ALL" ? "All evidence" : category === "PUBLIC_ADVERSE_EVENT" ? "Public adverse-event data" : category === "RECALL_FSN" ? "Recalls and FSNs" : category === "REGULATORY_SAFETY_UPDATE" ? "Regulatory updates" : category === "SCIENTIFIC_LITERATURE" ? "Scientific literature" : "Clinical trials"}
                </Button>
              ))}
            </div>

            {externalEvidence
              .filter((record) => activeCategory === "ALL" || record.source_type === activeCategory)
              .map((record) => (
                <article key={record.internal_id} className="panel space-y-3 p-4">
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{record.title}</p>
                      <p className="mono-num mt-1 text-xs text-muted-foreground">
                        {record.source_name} · {record.jurisdiction} · {record.publication_date || "Publication date not reported"} · Retrieved {record.retrieved_at.slice(0, 10)}
                      </p>
                    </div>
                    <StatusPill tone="assist">{record.evidence_category}</StatusPill>
                    <StatusPill tone="neutral">{record.extraction_status.replaceAll("_", " ")}</StatusPill>
                  </div>
                  {record.abstract ? <p className="border-l-2 border-border pl-3 text-sm text-muted-foreground">{record.abstract}</p> : null}
                  {record.evidence_class === "PASSIVE_SURVEILLANCE" ? (
                    <p className="rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-xs">
                      Passive-surveillance record: suspected association, not verified causality and not suitable for incidence calculations.
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button asChild size="sm" variant="outline">
                      <a href={record.original_url} target="_blank" rel="noreferrer">Open original source</a>
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={savingEvidenceId === record.internal_id || record.screening_status === "INCLUDED_IN_PSUR"}
                      onClick={() => void updateEvidenceReview(
                        record,
                        { screening_status: "INCLUDED_IN_PSUR" },
                        "LITERATURE_EVIDENCE_MARKED_FOR_PSUR",
                        "Marked for PSUR review",
                        "Evidence saved for PSUR review. Select it in a specific PSUR draft section to include it in that draft.",
                      )}
                    >
                      {savingEvidenceId === record.internal_id ? "Saving…" : "Mark for PSUR review"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={savingEvidenceId === record.internal_id || record.screening_status === "EXCLUDED_FROM_PSUR"}
                      onClick={() => void updateEvidenceReview(
                        record,
                        { screening_status: "EXCLUDED_FROM_PSUR" },
                        "LITERATURE_EVIDENCE_EXCLUDED_FROM_PSUR",
                        "Excluded from PSUR review",
                        "Evidence exclusion saved.",
                      )}
                    >
                      Exclude from PSUR
                    </Button>
                    {record.signal_reference ? (
                      <Button asChild size="sm" variant="ghost">
                        <Link to="/signals">View signal {record.signal_reference}</Link>
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={savingEvidenceId === record.internal_id}
                        onClick={() => void createExternalSignal(record)}
                      >
                        {savingEvidenceId === record.internal_id ? "Saving…" : "Create signal candidate"}
                      </Button>
                    )}
                    <StatusPill tone={record.screening_status === "INCLUDED_IN_PSUR" ? "success" : record.screening_status === "EXCLUDED_FROM_PSUR" ? "critical" : "neutral"}>
                      PSUR: {record.screening_status === "INCLUDED_IN_PSUR" ? "MARKED FOR REVIEW" : record.screening_status.replaceAll("_", " ")}
                    </StatusPill>
                    <StatusPill tone={record.signal_status === "POTENTIAL" ? "warning" : "neutral"}>
                      Signal: {record.signal_status.replaceAll("_", " ")}
                    </StatusPill>
                  </div>
                </article>
              ))}
          </section>
        ) : null}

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
                          disabled={!!r.signalReference}
                          onClick={() => createSignal(r)}
                        >
                          Create signal
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => dismiss(r)}>
                          <X className="size-4" /> Dismiss
                        </Button>
                        {r.signalReference ? (
                          <Button asChild size="sm" variant="ghost">
                            <Link to="/signals">View on Signal review</Link>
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
      </div>
    </>
  );
}
