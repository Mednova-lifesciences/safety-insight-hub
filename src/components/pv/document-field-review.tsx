import { DocumentBulkApproval } from "./document-bulk-approval";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useRole } from "@/lib/auth";
import {
  documentFieldReview,
  DOCUMENT_FIELD_TARGETS,
  displayFieldValue,
  parseEditedValue,
  type FieldProposal,
} from "@/services/api/document-field-review";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const DOMAINS: Record<string, string> = {
  catalog: "Drug catalogue",
  profile: "Product search profile",
  psur: "PSUR calendar",
  draft: "PSUR draft",
};
export function DocumentFieldReview({
  productId,
  initialDomain = "all",
  focusReview = false,
}: {
  productId: string;
  initialDomain?: string;
  focusReview?: boolean;
}) {
  const role = useRole();
  const client = useQueryClient();
  const [domain, setDomain] = useState(initialDomain);
  const reviewRef = useRef<HTMLElement>(null);
  const query = useQuery({
    queryKey: ["document-field-proposals", productId],
    queryFn: () => documentFieldReview.list(productId),
    refetchInterval: 4000,
  });
  useEffect(() => {
    if (focusReview && query.isSuccess) reviewRef.current?.focus();
  }, [focusReview, query.isSuccess]);
  async function updated() {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["document-field-proposals", productId] }),
      client.invalidateQueries({ queryKey: ["products"] }),
      client.invalidateQueries({ queryKey: ["psur-drafts"] }),
    ]);
  }
  if (query.isPending)
    return <p className="text-sm text-muted-foreground">Loading document field proposals...</p>;
  if (query.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {query.error.message}
      </p>
    );
  const proposals = query.data ?? [];
  const relevant = DOCUMENT_FIELD_TARGETS.filter(
    (target) => domain === "all" || target.domain === domain,
  );
  const missing = relevant.filter(
    (target) => !proposals.some((proposal) => proposal.target_key === target.key),
  );
  return (
    <section
      ref={reviewRef}
      tabIndex={-1}
      className="space-y-4 rounded-md border border-border p-3"
      aria-label="Apply document evidence"
    >
      <div>
        <h3 className="font-medium">Review and apply document fields</h3>
        <p className="text-sm text-muted-foreground">
          Manager approval saves selected values to the catalogue, calendar or PSUR draft inputs.
          Missing source information stays blank.
        </p>
      </div>
      {role === "PV_MANAGER" ? (
        <DocumentBulkApproval proposals={proposals} onApplied={updated} />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {[["all", "All fields"], ...Object.entries(DOMAINS)].map(([value, label]) => (
          <Button
            key={value}
            size="sm"
            variant={domain === value ? "default" : "outline"}
            onClick={() => setDomain(value!)}
          >
            {label}
          </Button>
        ))}
      </div>
      <p className="text-sm">
        {proposals.filter((proposal) => proposal.review_status === "APPLIED").length} applied |{" "}
        {proposals.filter((proposal) => proposal.review_status === "PENDING").length} awaiting
        approval
      </p>
      {role !== "PV_MANAGER" ? (
        <p className="text-sm text-muted-foreground">
          A PV Manager must approve changes to saved product information.
        </p>
      ) : null}
      {!proposals.length ? (
        <p className="text-sm text-muted-foreground">
          Use "Extract application fields" on a processed document to prepare catalogue, schedule
          and draft proposals from its saved text.
        </p>
      ) : null}
      {proposals
        .filter((proposal) => domain === "all" || proposal.target.domain === domain)
        .map((proposal) => (
          <ProposalCard
            key={proposal.id}
            proposal={proposal}
            canApply={role === "PV_MANAGER"}
            onApplied={updated}
          />
        ))}
      <details>
        <summary className="cursor-pointer text-sm">
          {missing.length} fields have no source proposal
        </summary>
        <p className="my-2 text-xs text-muted-foreground">
          A missing proposal is not a negative finding or permission to invent a value. Supply
          supporting documents or complete the existing form.
        </p>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {missing.map((target) => (
            <li key={target.key}>
              {DOMAINS[target.domain]}: {target.label}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function ProposalCard({
  proposal,
  canApply,
  onApplied,
}: {
  proposal: FieldProposal;
  canApply: boolean;
  onApplied: () => Promise<void>;
}) {
  const [edit, setEdit] = useState(() => displayFieldValue(proposal.proposed_value));
  const [reason, setReason] = useState("");
  const [periodStart, setPeriodStart] = useState(proposal.period_start ?? "");
  const [periodEnd, setPeriodEnd] = useState(proposal.period_end ?? "");
  const [busy, setBusy] = useState(false);
  const edited = edit !== displayFieldValue(proposal.proposed_value);
  const conflict =
    proposal.currentValue != null &&
    displayFieldValue(proposal.currentValue) !== "" &&
    displayFieldValue(proposal.currentValue) !== edit;
  const periodSpecific = proposal.target.domain === "draft" && proposal.target.scope === "PERIOD";
  const pending = proposal.review_status === "PENDING";
  const needsReason = conflict || edited || proposal.target.domain === "psur";
  async function apply(action: "APPROVED" | "EDITED" | "REJECTED") {
    setBusy(true);
    try {
      await documentFieldReview.apply(proposal, action, {
        ...(action === "EDITED" ? { editedValue: parseEditedValue(edit, proposal.target) } : {}),
        reason,
        periodStart,
        periodEnd,
      });
      toast.success(
        action === "REJECTED"
          ? "Proposal rejected; saved fields unchanged."
          : `Saved to ${DOMAINS[proposal.target.domain]}.`,
      );
      await onApplied();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The field could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <article
      className="space-y-3 rounded-md border border-border p-3"
      aria-label={proposal.target.label}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="font-medium">{proposal.target.label}</h4>
          <p className="text-xs text-muted-foreground">
            {DOMAINS[proposal.target.domain]} | {proposal.documentTitle}
          </p>
        </div>
        <span className="text-xs">
          {proposal.review_status === "APPLIED" ? "APPLIED" : proposal.review_status}
        </span>
      </div>
      {proposal.target.description ? (
        <p className="text-xs text-muted-foreground">{proposal.target.description}</p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="text-xs font-medium">Current saved value</p>
          <p className="whitespace-pre-wrap break-words text-sm">
            {displayFieldValue(proposal.currentValue) || "Not set"}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium">Extracted proposal</p>
          <p className="whitespace-pre-wrap break-words text-sm">
            {displayFieldValue(proposal.proposed_value)}
          </p>
        </div>
      </div>
      <details>
        <summary className="cursor-pointer text-xs">
          Source evidence{proposal.page_number ? ` | page ${proposal.page_number}` : ""}
        </summary>
        <blockquote className="mt-2 whitespace-pre-wrap border-l-2 pl-3 text-sm">
          {proposal.source_quote}
        </blockquote>
        <p className="mt-1 text-xs text-muted-foreground">
          {proposal.source_reference} | Version {proposal.document_version_id}
        </p>
      </details>
      {pending && canApply ? (
        <>
          <div className="space-y-1">
            <Label htmlFor={`proposal-${proposal.id}`}>
              Value to save{proposal.target.valueType === "array" ? " (one item per line)" : ""}
            </Label>
            {proposal.target.valueType === "boolean" ? (
              <select
                id={`proposal-${proposal.id}`}
                value={edit}
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                onChange={(event) => setEdit(event.target.value)}
              >
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            ) : proposal.target.valueType === "integer" || proposal.target.valueType === "date" ? (
              <Input
                id={`proposal-${proposal.id}`}
                type={proposal.target.valueType === "date" ? "date" : "number"}
                step={proposal.target.valueType === "integer" ? 1 : undefined}
                value={edit}
                onChange={(event) => setEdit(event.target.value)}
              />
            ) : (
              <Textarea
                id={`proposal-${proposal.id}`}
                value={edit}
                onChange={(event) => setEdit(event.target.value)}
              />
            )}
            {proposal.target.valueType === "array" ? (
              <p className="text-xs text-muted-foreground">
                Enter each item on its own line. Brackets and surrounding quotes are unnecessary.
              </p>
            ) : null}
          </div>
          {periodSpecific ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <Label htmlFor={`start-${proposal.id}`}>Evidence period starts</Label>
                <Input
                  id={`start-${proposal.id}`}
                  type="date"
                  value={periodStart}
                  readOnly={!!proposal.period_start}
                  onChange={(event) => setPeriodStart(event.target.value)}
                />
              </div>
              <div>
                <Label htmlFor={`end-${proposal.id}`}>Evidence period ends</Label>
                <Input
                  id={`end-${proposal.id}`}
                  type="date"
                  value={periodEnd}
                  readOnly={!!proposal.period_end}
                  onChange={(event) => setPeriodEnd(event.target.value)}
                />
              </div>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Used only in drafts for this reporting period. A previous report's figures are not
                carried into another period.
              </p>
            </div>
          ) : null}
          {conflict ? (
            <p className="text-sm text-amber-700">
              This will replace an existing value. Check the source's date and explain the change.
            </p>
          ) : null}
          <Input
            aria-label={`Reason for ${proposal.target.label}`}
            placeholder={needsReason ? "Reason required" : "Approval note (optional)"}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={
                busy ||
                (needsReason && !reason.trim()) ||
                (periodSpecific && (!periodStart || !periodEnd))
              }
              onClick={() => void apply(edited ? "EDITED" : "APPROVED")}
            >
              {busy ? "Saving..." : edited ? "Approve edit & apply" : "Approve & apply"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void apply("REJECTED")}
            >
              Reject
            </Button>
          </div>
        </>
      ) : proposal.review_status === "APPLIED" ? (
        <p className="text-sm text-emerald-700">
          Saved to {DOMAINS[proposal.target.domain]}. Open the existing form to see the applied
          value.
        </p>
      ) : null}
    </article>
  );
}
