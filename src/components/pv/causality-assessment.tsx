import { useState } from "react";
import { toast } from "sonner";
import {
  CAUSALITY_LABELS,
  causalityFor,
  causalityPairs,
  cases as casesApi,
  type CausalityPair,
} from "@/services/api/cases";
import { usePermission } from "@/lib/auth";
import { WORKFLOW_STEPS, type CaseDetail, type CausalityCategory } from "@/types/pv";
import { Section, StatusPill } from "./primitives";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** What each WHO-UMC category needs, so the choice follows the published scale. */
const GUIDANCE: Record<CausalityCategory, string> = {
  CERTAIN:
    "Plausible timing, no other explanation, a plausible response to withdrawal, a recognised effect, and rechallenge if necessary.",
  PROBABLE:
    "Reasonable timing, unlikely to be due to disease or other drugs, and a reasonable response to withdrawal.",
  POSSIBLE: "Reasonable timing, but disease or other drugs could also explain it.",
  UNLIKELY: "Timing makes a relationship improbable, and other explanations are plausible.",
  CONDITIONAL: "More data is needed, or is being examined, for a proper assessment.",
  UNASSESSABLE:
    "Information is insufficient or contradictory, and cannot be supplemented or verified.",
};

function AssessmentForm({
  c,
  pair,
  onDone,
  onCancel,
}: {
  c: CaseDetail;
  pair: CausalityPair;
  onDone: () => Promise<unknown>;
  onCancel: () => void;
}) {
  const current = causalityFor(c, pair);
  const [category, setCategory] = useState<CausalityCategory | "">(current?.category ?? "");
  const [rationale, setRationale] = useState(current?.rationale ?? "");
  const [saving, setSaving] = useState(false);
  // The version this judgement was made on, not the latest one fetched.
  const [openedVersion] = useState(c.version);

  async function submit() {
    if (!category) return;
    setSaving(true);
    try {
      await casesApi.assessCausality(c.id, pair, category, rationale.trim(), openedVersion);
      toast.success("Causality assessment recorded.");
      await onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The assessment was not saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="causality-category">WHO-UMC category</Label>
        <select
          id="causality-category"
          className="block h-9 w-full max-w-xs rounded-md border border-border bg-background px-2 text-sm"
          value={category}
          onChange={(e) => setCategory(e.target.value as CausalityCategory | "")}
        >
          <option value="">Choose a category</option>
          {(Object.keys(CAUSALITY_LABELS) as CausalityCategory[]).map((k) => (
            <option key={k} value={k}>
              {CAUSALITY_LABELS[k]}
            </option>
          ))}
        </select>
        {category ? <p className="text-xs text-muted-foreground">{GUIDANCE[category]}</p> : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="causality-rationale">Reason for this category</Label>
        <Textarea
          id="causality-rationale"
          rows={3}
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
          placeholder="Timing, response to stopping the drug, other possible causes, rechallenge"
        />
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={saving || !category || rationale.trim().length < 10}
          onClick={submit}
        >
          Save assessment
        </Button>
        <Button size="sm" variant="ghost" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function CausalityAssessment({
  c,
  onSaved,
}: {
  c: CaseDetail;
  onSaved: () => Promise<unknown>;
}) {
  const mayAssess = usePermission("coding.approve");
  const [open, setOpen] = useState<number | null>(null);
  const step = WORKFLOW_STEPS.indexOf(c.workflowStep);
  const inReview = step >= WORKFLOW_STEPS.indexOf("REVIEW") && c.workflowStep !== "CLOSED";
  const pairs = causalityPairs(c);

  return (
    <Section
      title="Causality assessment"
      description="A reviewer's WHO-UMC judgement for each suspect drug and reaction. Required before QC."
    >
      {!mayAssess ? (
        <p className="mb-3 text-sm text-muted-foreground">
          A PV Coordinator or PV Manager records this assessment.
        </p>
      ) : c.workflowStep !== "CLOSED" && !inReview ? (
        <p className="mb-3 text-sm text-muted-foreground">
          Assessment opens when the case reaches Review.
        </p>
      ) : null}
      {pairs.length === 0 ? (
        <p className="text-sm text-warning">
          This case needs a suspect drug and a reaction before causality can be assessed.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {pairs.map((pair, i) => {
            const done = causalityFor(c, pair);
            return (
              <li key={`${pair.product}\n${pair.reaction}`} className="py-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">
                    {pair.product || "Unnamed drug"} and {pair.reaction || "unnamed reaction"}
                  </span>
                  <StatusPill tone={done ? "info" : "warning"}>
                    {done ? CAUSALITY_LABELS[done.category] : "Not assessed"}
                  </StatusPill>
                  {mayAssess && inReview && open === null ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="ml-auto"
                      onClick={() => setOpen(i)}
                    >
                      {done ? "Change" : "Assess"}
                    </Button>
                  ) : null}
                </div>
                {done && open !== i ? (
                  <div className="mt-1 text-sm">
                    <p>{done.rationale}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {done.assessedBy} · {done.assessedAt.slice(0, 10)}
                    </p>
                  </div>
                ) : null}
                {open === i ? (
                  <AssessmentForm
                    c={c}
                    pair={pair}
                    onCancel={() => setOpen(null)}
                    onDone={async () => {
                      // Wait for the new version before another form can open.
                      await onSaved();
                      setOpen(null);
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
