import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { psurDrafts, type PsurDraft } from "@/services/psur/draft/drafts";
import { toast } from "sonner";
import {
  CalendarClock,
  CheckCircle2,
  Download,
  FilePen,
  FileText,
  RefreshCw,
  Settings2,
} from "lucide-react";
import { PermissionGate } from "@/components/pv/permission-gate";
import { PageHeader, Paged, QueryBoundary, Section, StatusPill } from "@/components/pv/primitives";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { usePvQuery } from "@/lib/data-source";
import { usePermission, useCurrentUser } from "@/lib/auth";
import { refreshDraftFacts } from "@/services/psur/draft/refresh";
import { products as productsApi, type CatalogDrug } from "@/services/api/products";
import { cases as casesApi } from "@/services/api/cases";
import { demoCases, demoProducts } from "@/services/demo/dataset";
import { oxusCalendarCatalog } from "@/services/demo/oxus-regulatory-presentation";
import { addDaysIso, todayIso } from "@/services/api/regulatory-clock";
import {
  PSUR_INTERVALS,
  addMonthsIso,
  buildCalendar,
  casesInPeriod,
  lineListingCsv,
  type CalendarEntry,
  type CalendarStatus,
} from "@/services/psur/own-brand-calendar";
import {
  MIN_OUTSIDE_REASON,
  draftForPeriod,
  draftProblem,
  submissionBlock,
} from "@/services/psur/submission-readiness";
import type { CaseSummary } from "@/types/pv";
import { ProductDocumentsButton } from "@/components/pv/product-documents-dialog";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_app/psur-calendar")({
  head: () => ({
    meta: [
      { title: "PSUR calendar — MedNova PV Assist" },
      {
        name: "description",
        content:
          "Data lock points and submission deadlines for the organisation's own-brand products.",
      },
    ],
  }),
  component: () => (
    <PermissionGate permission="catalog.view">
      <PsurCalendarPage />
    </PermissionGate>
  ),
});

const STATUS_TONE: Record<CalendarStatus, "critical" | "warning" | "info" | "neutral"> = {
  OVERDUE: "critical",
  DUE_SOON: "warning",
  IN_PREPARATION: "info",
  UPCOMING: "neutral",
  NOT_SET_UP: "neutral",
};

function downloadCsv(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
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
}

function ScheduleDialog({ drug, onSaved }: { drug: CatalogDrug; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ibd, setIbd] = useState("");
  const [interval, setInterval] = useState("");
  const [lastDlp, setLastDlp] = useState("");
  const [ibdUnavailableReason, setIbdUnavailableReason] = useState("");
  const [manualStartDate, setManualStartDate] = useState("");
  const [manualDlp, setManualDlp] = useState("");

  async function save() {
    if (!interval) {
      toast.error("Choose the PSUR interval.");
      return;
    }
    if (!ibd && !ibdUnavailableReason.trim()) {
      toast.error("Record why the international birth date is unavailable.");
      return;
    }
    if (lastDlp && lastDlp > todayIso()) {
      toast.error("The last data lock point cannot be in the future.");
      return;
    }
    const needsManualPeriod = !ibd && !lastDlp;
    if (needsManualPeriod && (!manualStartDate || !manualDlp)) {
      toast.error("Enter the start date and data lock point for the initial reporting period.");
      return;
    }
    if (needsManualPeriod && (manualDlp <= manualStartDate || !ibdUnavailableReason.trim())) {
      toast.error("Check the manual reporting dates and the reason the IBD is unavailable.");
      return;
    }
    if (
      needsManualPeriod &&
      addDaysIso(manualStartDate, -1) !== addMonthsIso(manualDlp, -Number(interval))
    ) {
      toast.error(
        `The manually entered period must match the selected ${interval}-month interval.`,
      );
      return;
    }
    setSaving(true);
    const psur = {
      ...drug.psur,
      ibd: ibd || undefined,
      ibdUnavailableReason: ibd ? undefined : ibdUnavailableReason.trim(),
      intervalMonths: Number(interval),
      lastDlp: lastDlp || undefined,
      manualPeriod: needsManualPeriod
        ? {
            startDate: manualStartDate,
            dlp: manualDlp,
            rationale:
              drug.psur?.manualPeriod?.rationale ??
              "Manually anchored because no IBD or previous DLP is available.",
          }
        : undefined,
    };
    try {
      await productsApi.update(
        drug.id,
        { psur },
        {
          action: "PSUR_SCHEDULE_SET",
          previousValue: JSON.stringify(drug.psur ?? {}),
          newValue: `IBD ${psur.ibd ?? "NIL/unavailable"}, every ${psur.intervalMonths} months, last DLP ${psur.lastDlp ?? "—"}`,
          reason: `PSUR schedule for ${drug.name} set`,
        },
      );
      const { error: syncError } = await supabase.rpc("sync_pv_psur_schedule", {
        p_product_id: drug.id,
      });
      if (syncError) throw new Error(syncError.message);
      toast.success(`Schedule saved for ${drug.name}.`);
      setOpen(false);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The schedule could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (v) {
          setIbd(drug.psur?.ibd ?? "");
          setInterval(drug.psur?.intervalMonths ? String(drug.psur.intervalMonths) : "");
          setLastDlp(drug.psur?.lastDlp ?? "");
          setIbdUnavailableReason(drug.psur?.ibdUnavailableReason ?? "");
          setManualStartDate(drug.psur?.manualPeriod?.startDate ?? "");
          setManualDlp(drug.psur?.manualPeriod?.dlp ?? "");
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" aria-label={`Schedule for ${drug.name}`}>
          <Settings2 className="size-3.5" /> Schedule
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>PSUR schedule — {drug.name}</DialogTitle>
          <DialogDescription>
            The next data lock point follows the last one by the interval. If neither a previous DLP
            nor an IBD is available, enter the initial reporting period manually and record why the
            IBD is unavailable.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="schedIbd">International birth date</Label>
            <Input id="schedIbd" type="date" value={ibd} onChange={(e) => setIbd(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              Leave blank only when the source records no IBD (for example, “NIL”).
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="schedInterval">PSUR interval</Label>
            <Select value={interval} onValueChange={setInterval}>
              <SelectTrigger id="schedInterval">
                <SelectValue placeholder="Select" />
              </SelectTrigger>
              <SelectContent>
                {PSUR_INTERVALS.map((m) => (
                  <SelectItem key={m} value={String(m)}>
                    {m % 12 === 0 ? `${m / 12} year${m === 12 ? "" : "s"}` : `${m} months`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="schedLastDlp">
              Last data lock point submitted{" "}
              <span className="text-xs text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="schedLastDlp"
              type="date"
              max={todayIso()}
              value={lastDlp}
              onChange={(e) => setLastDlp(e.target.value)}
            />
          </div>
          {!ibd ? (
            <div className="space-y-3 rounded-md border border-border p-3 sm:col-span-2">
              <p className="text-sm font-medium">IBD unavailable</p>
              <div className="space-y-1.5">
                <Label htmlFor="ibdUnavailableReason">Why is the IBD unavailable?</Label>
                <Input
                  id="ibdUnavailableReason"
                  value={ibdUnavailableReason}
                  onChange={(e) => setIbdUnavailableReason(e.target.value)}
                  placeholder="For example: the source report states IBD: NIL."
                />
              </div>
              {!lastDlp ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="manualStartDate">Initial reporting period starts</Label>
                    <Input
                      id="manualStartDate"
                      type="date"
                      value={manualStartDate}
                      onChange={(e) => setManualStartDate(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="manualDlp">Initial data lock point</Label>
                    <Input
                      id="manualDlp"
                      type="date"
                      value={manualDlp}
                      onChange={(e) => setManualDlp(e.target.value)}
                    />
                  </div>
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">
                The dates are stored as a manual schedule, not inferred from an IBD. A manager must
                confirm the basis against the applicable requirements.
              </p>
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save schedule"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecordSubmissionDialog({
  entry,
  drafts,
  onSaved,
}: {
  entry: CalendarEntry & { nextDlp: string };
  drafts: PsurDraft[];
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submittedOn, setSubmittedOn] = useState(todayIso());
  const [outside, setOutside] = useState({ confirmed: false, reason: "" });
  const { drug, nextDlp } = entry;
  const problem = draftProblem(draftForPeriod(drafts, drug.id, nextDlp));
  const blocked = submissionBlock(problem, outside);

  async function save() {
    if (!submittedOn || submittedOn > todayIso() || submittedOn < nextDlp) {
      toast.error("The submission date must be between the data lock point and today.");
      return;
    }
    setSaving(true);
    try {
      // The drafts on this page may be old; decide on the current ones.
      const current = draftProblem(draftForPeriod(await psurDrafts.list(), drug.id, nextDlp));
      const stillBlocked = submissionBlock(current, outside);
      if (stillBlocked) throw new Error(stillBlocked);
      const psur = { ...drug.psur, lastDlp: nextDlp, lastSubmittedOn: submittedOn };
      if (entry.fromManualPeriod) {
        delete psur.intervalMonths;
        delete psur.manualPeriod;
      }
      await productsApi.update(
        drug.id,
        { psur },
        {
          action: "PSUR_SUBMISSION_RECORDED",
          previousValue: `last DLP ${drug.psur?.lastDlp ?? "—"}`,
          newValue: `PSUR with DLP ${nextDlp} submitted ${submittedOn}`,
          reason: current
            ? `Prepared outside PV Assist: ${outside.reason.trim()}`
            : `PSUR for ${drug.name} recorded as submitted`,
        },
      );
      toast.success(`Recorded: ${drug.name} PSUR (DLP ${nextDlp}) submitted.`);
      setOpen(false);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The submission could not be recorded.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          <CheckCircle2 className="size-3.5" /> Submitted
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record PSUR submission — {drug.name}</DialogTitle>
          <DialogDescription>
            Records the PSUR with data lock point {nextDlp} as submitted to NAFDAC.{" "}
            {entry.fromManualPeriod
              ? "Set a reporting interval for the next period once its schedule is known."
              : "The calendar then moves on to the next period."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="submittedOn">Date submitted</Label>
          <Input
            id="submittedOn"
            type="date"
            min={nextDlp}
            max={todayIso()}
            value={submittedOn}
            onChange={(e) => setSubmittedOn(e.target.value)}
          />
        </div>
        {problem ? (
          <div className="space-y-3 rounded-md border border-warning/40 bg-warning-soft p-3 text-sm">
            <p role="status">{problem}</p>
            <label className="flex items-start gap-2">
              <Checkbox
                checked={outside.confirmed}
                onCheckedChange={(v) => setOutside((o) => ({ ...o, confirmed: v === true }))}
              />
              <span>This PSUR was prepared outside PV Assist and has been submitted.</span>
            </label>
            {outside.confirmed ? (
              <div className="space-y-1.5">
                <Label htmlFor="outsideReason">
                  How it was prepared and where the submitted copy is kept
                </Label>
                <Input
                  id="outsideReason"
                  value={outside.reason}
                  minLength={MIN_OUTSIDE_REASON}
                  onChange={(e) => setOutside((o) => ({ ...o, reason: e.target.value }))}
                />
                <p className="text-xs text-muted-foreground">Recorded in the audit trail.</p>
              </div>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button onClick={save} disabled={saving || blocked !== null}>
            {saving ? "Saving…" : "Record submission"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DraftButton({ entry, drafts }: { entry: CalendarEntry; drafts: PsurDraft[] | undefined }) {
  const user = useCurrentUser();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const { drug, periodStart, nextDlp } = entry;
  if (!periodStart || !nextDlp || !drafts) return null;
  const existing = drafts.find((d) => d.productId === drug.id && d.dlp === nextDlp);
  if (existing)
    return (
      <Button asChild size="sm" variant="ghost">
        <Link to="/psur-drafts/$draftId" params={{ draftId: existing.id }}>
          <FilePen className="size-3.5" /> Open draft
        </Link>
      </Button>
    );
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const d = await psurDrafts.create({
            productId: drug.id,
            productName: drug.name,
            periodStart,
            dlp: nextDlp,
            intervalMonths: drug.psur?.intervalMonths ?? 12,
            ibd: drug.psur?.ibd,
            ibdUnavailableReason: drug.psur?.ibdUnavailableReason,

          });
          try { await refreshDraftFacts(d, user?.organisation ?? drug.holder ?? "Organization"); }
          catch (error) { toast.error(`Draft created; safety-record refresh is still needed: ${error instanceof Error ? error.message : "source unavailable"}`); }
          navigate({ to: "/psur-drafts/$draftId", params: { draftId: d.id } });
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "The draft could not be started.");
          setBusy(false);
        }
      }}
    >
      <FilePen className="size-3.5" /> {busy ? "Starting…" : "Start PSUR draft"}
    </Button>
  );
}

function CalendarTable({
  entries,
  cases,
  drafts,
  onSaved,
}: {
  entries: CalendarEntry[];
  cases: CaseSummary[];
  drafts: PsurDraft[];
  onSaved: () => void;
}) {
  const canManage = usePermission("catalog.manage");
  const canRecord = usePermission("psur.review");
  const canDraft = usePermission("case.assign");
  const today = todayIso();

  return (
    <Paged items={entries}>
      {(pageEntries) => (
        <div className="panel overflow-x-auto">
          <table className="w-full min-w-[980px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50 text-left">
                {[
                  "Product",
                  "Interval",
                  "Reporting period",
                  "Data lock point",
                  "Submission deadline",
                  "Status",
                  "Cases",
                  "",
                ].map((h) => (
                  <th key={h} className="label-caps px-3 py-2 whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageEntries.map((e) => {
                const inPeriod =
                  e.periodStart && e.nextDlp
                    ? casesInPeriod(cases, e.drug, e.periodStart, e.nextDlp)
                    : [];
                return (
                  <tr key={e.drug.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-2">
                      <p className="font-medium">{e.drug.name}</p>
                      {e.drug.psurScheduleSource === "ILLUSTRATIVE" ? (
                        <p className="text-xs font-medium text-warning">
                          Illustrative demo schedule — verify before use
                        </p>
                      ) : null}
                      {e.drug.psurScheduleSource === "EXISTING_DRAFT" ? (
                        <p className="text-xs text-muted-foreground">
                          Anchored to saved PSUR draft
                        </p>
                      ) : null}
                      {e.drug.psur?.lastSubmittedOn ? (
                        <p className="text-xs text-muted-foreground">
                          Last submitted {e.drug.psur.lastSubmittedOn}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {e.drug.psur?.intervalMonths ? `${e.drug.psur.intervalMonths} months` : "—"}
                    </td>
                    <td className="mono-num px-3 py-2 whitespace-nowrap">
                      {e.periodStart && e.nextDlp ? `${addDaysIso(e.periodStart, 1)} → ${e.nextDlp}` : "—"}
                      {e.periodStart && e.nextDlp ? <span className="block text-xs text-muted-foreground">Both dates inclusive</span> : null}
                    </td>
                    <td className="mono-num px-3 py-2 whitespace-nowrap">
                      {e.nextDlp ?? "—"}
                      {e.fromBirthDate ? (
                        <span className="block text-xs text-muted-foreground">from birth date</span>
                      ) : null}
                      {e.fromManualPeriod ? (
                        <span className="block text-xs text-muted-foreground">
                          initial reporting period
                        </span>
                      ) : null}
                    </td>
                    <td className="mono-num px-3 py-2 whitespace-nowrap">
                      {e.deadline ?? "—"}
                      {e.windowDays ? (
                        <span className="block text-xs text-muted-foreground">
                          DLP + {e.windowDays} days
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <StatusPill tone={STATUS_TONE[e.status]}>{e.label}</StatusPill>
                    </td>
                    <td className="mono-num px-3 py-2">{e.nextDlp ? inPeriod.length : "—"}</td>
                    <td className="px-3 py-2">
                      <div className="flex min-w-36 flex-col items-start gap-0.5">
                        {e.periodStart && e.nextDlp ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              downloadCsv(
                                `line-listing-${e.drug.name.replace(/[^a-z0-9]+/gi, "-")}-DLP-${e.nextDlp}.csv`,
                                lineListingCsv(inPeriod),
                              )
                            }
                          >
                            <Download className="size-3.5" /> Line listing
                          </Button>
                        ) : null}
                        {canRecord && e.nextDlp && e.nextDlp <= today ? (
                          <RecordSubmissionDialog
                            entry={e as CalendarEntry & { nextDlp: string }}
                            drafts={drafts}
                            onSaved={onSaved}
                          />
                        ) : null}
                        {canDraft ? <DraftButton entry={e} drafts={drafts} /> : null}
                        {canManage ? <><ScheduleDialog drug={e.drug} onSaved={onSaved} /><ProductDocumentsButton product={e.drug} /></> : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Paged>
  );
}

function PsurCalendarPage() {
  const queryClient = useQueryClient();
  const productsQuery = usePvQuery(
    ["products"],
    () => productsApi.list(),
    () => demoProducts,
  );
  const casesQuery = usePvQuery(
    ["cases"],
    () => casesApi.list(),
    () => demoCases,
  );
  const draftsQuery = useQuery({
    queryKey: ["psur-drafts"],
    queryFn: () => psurDrafts.list(),
    retry: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["products"] });
  async function refreshCalendar() {
    const [result, draftResult] = await Promise.all([
      productsQuery.refetch(),
      draftsQuery.refetch(),
    ]);
    if (result.isError) {
      toast.error(`Could not refresh the PSUR calendar: ${result.error.message}`);
      return;
    }
    if (draftResult.isError) {
      toast.error(`Could not refresh saved PSUR drafts: ${draftResult.error.message}`);
      return;
    }
    const products = oxusCalendarCatalog(
      result.data?.data ?? [],
      draftResult.data ?? [],
      todayIso(),
    );
    const ownBrandProducts = products.filter((product) => product.ownBrand);
    const scheduledProducts = ownBrandProducts.filter(
      (product) =>
        product.psur?.intervalMonths &&
        (product.psur.ibd || product.psur.lastDlp || product.psur.manualPeriod),
    );
    toast.success(
      `Calendar refreshed — ${ownBrandProducts.length} own-brand product(s), ${scheduledProducts.length} with a schedule.`,
    );
  }

  return (
    <>
      <PageHeader
        title="PSUR calendar"
        description="Data lock points and NAFDAC submission deadlines for the products you hold the registration for."
        actions={
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={productsQuery.isFetching || draftsQuery.isFetching}
              onClick={() => void refreshCalendar()}
            >
              <RefreshCw
                className={`size-4 ${productsQuery.isFetching || draftsQuery.isFetching ? "animate-spin" : ""}`}
              />
              {productsQuery.isFetching || draftsQuery.isFetching ? "Refreshing…" : "Refresh"}
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to="/psur">
                <FileText className="size-4" /> Draft & review PSURs
              </Link>
            </Button>
          </div>
        }
      />
      <div className="space-y-4 p-6">
        {draftsQuery.error ? (
          <p className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm">
            Could not load saved PSUR drafts: {draftsQuery.error.message}. The Abacavir sample
            schedule may be shown as illustrative instead.
          </p>
        ) : null}
        <QueryBoundary query={productsQuery} loadingLabel="Loading products">
          {(catalog) => {
            const today = todayIso();
            const presentedCatalog = oxusCalendarCatalog(catalog, draftsQuery.data ?? [], today);
            const entries = buildCalendar(presentedCatalog, today);
            if (entries.length === 0) {
              return (
                <Section title="No own-brand products yet">
                  <div className="flex flex-col items-center gap-2 py-6 text-center">
                    <CalendarClock className="size-5 text-muted-foreground" />
                    <p className="text-sm">
                      Tick <span className="font-medium">Own brand</span> on the products you hold
                      the registration for in the{" "}
                      <Link to="/drugs" className="text-primary hover:underline">
                        Drug Catalog
                      </Link>
                      , then set each one&apos;s PSUR schedule here.
                    </p>
                  </div>
                </Section>
              );
            }
            return (
              <>
                <CalendarTable
                  entries={entries}
                  cases={casesQuery.data?.data ?? []}
                  drafts={draftsQuery.data ?? []}
                  onSaved={refresh}
                />
                {entries.some((entry) => entry.drug.psurScheduleSource === "ILLUSTRATIVE") ? (
                  <p className="rounded-md border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-warning">
                    Illustrative demo schedules are shown for presentation only. Confirm each
                    product&apos;s IBD, interval, and prior DLP before using these dates for
                    regulatory work.
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  Deadline = data lock point + 70 days for intervals up to 12 months, + 90 days for
                  longer ones. The line listing holds this organisation&apos;s cases for the product
                  received in the reporting period.
                </p>
              </>
            );
          }}
        </QueryBoundary>
      </div>
    </>
  );
}
