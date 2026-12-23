import { useState } from "react";
import { toast } from "sonner";
import {
  documentFieldReview,
  displayFieldValue,
  type FieldProposal,
} from "@/services/api/document-field-review";
import {
  buildBulkGroups,
  defaultsForBulk,
  bulkDecisions,
  hasSavedValue,
  sameValue,
  periodRequired,
  type BulkGroup,
} from "@/services/api/document-bulk-review";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

export function DocumentBulkApproval({
  proposals,
  onApplied,
}: {
  proposals: FieldProposal[];
  onApplied: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<BulkGroup[]>([]);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [periods, setPeriods] = useState<Record<string, { start: string; end: string }>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = proposals.filter((proposal) => proposal.review_status === "PENDING").length;
  const chosen = groups.flatMap((group) => {
    const option = group.options.find((item) => item.id === selected[group.key]);
    return option ? [{ group, option, proposal: option.proposals[0]! }] : [];
  });
  const replacements = chosen.filter(
    ({ group, proposal }) =>
      hasSavedValue(group.currentValue) && !sameValue(group.currentValue, proposal.proposed_value),
  );
  const requiresReason =
    replacements.length > 0 || chosen.some(({ group }) => group.domain === "psur");
  const missingPeriod = chosen.some(
    ({ group, proposal }) =>
      periodRequired(proposal) &&
      (!(proposal.period_start || periods[group.key]?.start) ||
        !(proposal.period_end || periods[group.key]?.end)),
  );
  function startReview() {
    const next = buildBulkGroups(proposals);
    setGroups(next);
    setSelected(defaultsForBulk(next));
    setChoices(
      Object.fromEntries(
        next
          .filter((group) => group.options.length === 1)
          .map((group) => [group.key, group.options[0]!.id]),
      ),
    );
    setPeriods({});
    setReason("");
    setError("");
    setOpen(true);
  }
  async function apply() {
    setBusy(true);
    setError("");
    try {
      const decisions = bulkDecisions(groups, selected, periods);
      const result = await documentFieldReview.applyAll(decisions, reason);
      toast.success(
        `Approved and applied ${result.appliedDecisions} decisions across ${result.fields} fields.`,
      );
      setOpen(false);
      try {
        await onApplied();
      } catch {
        toast.error("Changes were saved. Reload the page to refresh their display.");
      }
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "No changes were saved. Refresh and review again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="sm" disabled={!pending} onClick={startReview}>
        Approve &amp; apply all
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Review all document decisions</DialogTitle>
            <DialogDescription>
              Approve selected catalogue, profile, calendar and draft values together. Conflicting
              sources need a choice. Existing values are kept unless you select their replacement.
              This review uses the extracted values shown below; save individual edits before
              opening it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm">
              {chosen.length} of {groups.length} fields selected. {replacements.length} existing
              values will be replaced.
            </p>
            <p className="text-xs text-muted-foreground">
              Identical values from multiple documents are grouped and approved together. Reporting
              periods remain separate. Missing source fields are excluded.
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setSelected(defaultsForBulk(groups))}
            >
              Select all without replacements
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setSelected({})}>
              Clear selection
            </Button>
            {groups.map((group) => {
              const option = group.options.find(
                (item) => item.id === (choices[group.key] || selected[group.key]),
              );
              const proposal = option?.proposals[0];
              const checked = !!selected[group.key];
              const replacement =
                proposal &&
                hasSavedValue(group.currentValue) &&
                !sameValue(group.currentValue, proposal.proposed_value);
              return (
                <article
                  key={group.key}
                  className="space-y-2 rounded-md border border-border p-3"
                  aria-label={`Bulk ${group.label}`}
                >
                  <div className="flex items-start gap-2">
                    <input
                      id={`bulk-${group.key}`}
                      type="checkbox"
                      checked={checked}
                      disabled={busy || !proposal}
                      onChange={(event) =>
                        setSelected((current) => {
                          const next = { ...current };
                          if (event.target.checked && option) next[group.key] = option.id;
                          else delete next[group.key];
                          return next;
                        })
                      }
                    />
                    <Label htmlFor={`bulk-${group.key}`}>
                      {group.label}{" "}
                      <span className="text-xs font-normal text-muted-foreground">
                        ({group.domain})
                      </span>
                    </Label>
                  </div>
                  {group.options.length > 1 ? (
                    <div>
                      <Label htmlFor={`source-${group.key}`}>Resolve source values</Label>
                      <select
                        id={`source-${group.key}`}
                        className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                        value={choices[group.key] || ""}
                        disabled={busy}
                        onChange={(event) => {
                          const id = event.target.value;
                          setChoices((current) => ({ ...current, [group.key]: id }));
                          setSelected((current) => {
                            const next = { ...current };
                            if (id) next[group.key] = id;
                            else delete next[group.key];
                            return next;
                          });
                        }}
                      >
                        <option value="">Choose a source value or keep the current field</option>
                        {group.options.map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {candidate.proposals.map((item) => item.documentTitle).join(" / ")}:{" "}
                            {displayFieldValue(candidate.proposals[0]!.proposed_value).slice(
                              0,
                              180,
                            )}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                  <div className="grid gap-2 text-sm sm:grid-cols-2">
                    <div>
                      <p className="text-xs font-medium">Current saved value</p>
                      <p className="whitespace-pre-wrap break-words">
                        {displayFieldValue(group.currentValue) || "Not set"}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-medium">Value to apply</p>
                      <p className="whitespace-pre-wrap break-words">
                        {proposal
                          ? displayFieldValue(proposal.proposed_value)
                          : "Choose a source above"}
                      </p>
                    </div>
                  </div>
                  {replacement ? (
                    <p className="text-sm text-amber-700">
                      Replaces an existing value. Check whether this source is older than the saved
                      record.
                    </p>
                  ) : null}
                  {proposal ? (
                    <details>
                      <summary className="cursor-pointer text-xs">
                        Source evidence ({option!.proposals.length} decision
                        {option!.proposals.length === 1 ? "" : "s"})
                      </summary>
                      {option!.proposals.map((item) => (
                        <blockquote key={item.id} className="mt-2 border-l-2 pl-2 text-xs">
                          <p className="font-medium">
                            {item.documentTitle}
                            {item.page_number ? ` - page ${item.page_number}` : ""}
                          </p>
                          <p className="whitespace-pre-wrap">{item.source_quote}</p>
                        </blockquote>
                      ))}
                    </details>
                  ) : null}
                  {checked && proposal && periodRequired(proposal) ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div>
                        <Label htmlFor={`period-start-${group.key}`}>Evidence period starts</Label>
                        <Input
                          id={`period-start-${group.key}`}
                          type="date"
                          value={proposal.period_start || periods[group.key]?.start || ""}
                          readOnly={!!proposal.period_start}
                          disabled={busy}
                          onChange={(event) =>
                            setPeriods((current) => ({
                              ...current,
                              [group.key]: {
                                start: event.target.value,
                                end: current[group.key]?.end || "",
                              },
                            }))
                          }
                        />
                      </div>
                      <div>
                        <Label htmlFor={`period-end-${group.key}`}>Evidence period ends</Label>
                        <Input
                          id={`period-end-${group.key}`}
                          type="date"
                          value={proposal.period_end || periods[group.key]?.end || ""}
                          readOnly={!!proposal.period_end}
                          disabled={busy}
                          onChange={(event) =>
                            setPeriods((current) => ({
                              ...current,
                              [group.key]: {
                                start: current[group.key]?.start || "",
                                end: event.target.value,
                              },
                            }))
                          }
                        />
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })}
            <div className="space-y-1">
              <Label htmlFor="bulk-approval-reason">
                Manager approval note
                {requiresReason
                  ? " (required for replacements and calendar decisions)"
                  : " (optional)"}
              </Label>
              <Textarea
                id="bulk-approval-reason"
                value={reason}
                disabled={busy}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            {missingPeriod ? (
              <p role="alert" className="text-sm text-destructive">
                Confirm the evidence period for each selected report-specific field.
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                No changes were saved. {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={
                busy || !chosen.length || missingPeriod || (requiresReason && !reason.trim())
              }
              onClick={() => void apply()}
            >
              {busy ? "Saving decisions..." : `Confirm approval & apply ${chosen.length} fields`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
