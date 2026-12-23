import { useEffect } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useAuth, ROLE_LABELS } from "@/lib/auth";
import { usePvQuery } from "@/lib/data-source";
import { linelist } from "@/services/api/linelist";
import { demoLineListJobs } from "@/services/demo/dataset";
import { Button } from "@/components/ui/button";
import { QueryBoundary, Section, SourceTag, StatusPill } from "./primitives";
import { ClusterFlagsCard } from "./linelist-cross-file-panels";
import { ObservedExpectedCard } from "./observed-expected-card";

export function LineListDashboard({ onReady }: { onReady?: () => void }) {
  const { user } = useAuth();
  const jobs = usePvQuery(
    ["linelist", "jobs"],
    () => linelist.jobs(),
    () => demoLineListJobs,
  );
  useEffect(() => {
    if (jobs.data) onReady?.();
  }, [jobs.data, onReady]);
  return (
    <div className="optical-dashboard">
      <header className="optical-hero">
        <div className="optical-hero-copy">
          <p className="optical-eyebrow">{user ? ROLE_LABELS[user.role] : "Administrator"}</p>
          <h1>Line-list workspace</h1>
          <p className="optical-description">
            Review uploaded files, resolve findings and prepare cases for E2B(R3).
          </p>
          <div className="optical-hero-actions">
            <Button asChild>
              <Link to="/line-list">
                Open line-list processing <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </Button>
            {jobs.data && (
              <p className="optical-pending">
                <strong>{jobs.data.data.length}</strong> uploaded files{" "}
                <SourceTag source={jobs.data.source} />
              </p>
            )}
          </div>
        </div>
      </header>
      <div className="optical-content">
        <QueryBoundary query={jobs} loadingLabel="Loading line-list overview">
          {(items) => (
            <>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  {
                    label: "Awaiting validation",
                    value: items.filter(
                      (j) =>
                        j.stage === "UPLOADED" || j.stage === "MAPPED" || j.stage === "NORMALISED",
                    ).length,
                    to: "/line-list",
                  },
                  {
                    label: "Validated files",
                    value: items.filter((j) => j.stage === "VALIDATED").length,
                    to: "/line-list",
                  },
                  {
                    label: "XML generated",
                    value: items.filter((j) => j.stage === "E2B_GENERATED").length,
                    to: "/e2b",
                  },
                  {
                    label: "Failed uploads",
                    value: items.filter((j) => j.stage === "FAILED").length,
                    to: "/line-list",
                  },
                ].map((metric) => (
                  <Link
                    key={metric.label}
                    to={metric.to}
                    className="panel block px-4 py-4 hover:border-primary/40"
                  >
                    <p className="label-caps">{metric.label}</p>
                    <p className="mono-num mt-2 text-2xl font-semibold">{metric.value}</p>
                  </Link>
                ))}
              </div>
              <Section
                title="Recent line lists"
                description="Validation status is separate from E2B export readiness. Open a file to review its remaining findings."
              >
                {items.length === 0 ? (
                  <p>
                    No line lists uploaded yet. Open line-list processing to add your first file.
                  </p>
                ) : (
                  <div className="divide-y divide-border">
                    {items.slice(0, 6).map((job) => (
                      <Link
                        key={job.id}
                        to="/line-list"
                        search={{ job: job.id }}
                        className="flex flex-wrap items-center justify-between gap-3 py-4 font-semibold hover:underline"
                      >
                        <span className="min-w-0 break-words">
                          {job.filename}
                          <span className="mt-1 block text-sm font-medium text-muted-foreground">
                            {job.rows} rows | {job.uploadedAt.slice(0, 10)}
                          </span>
                        </span>
                        <StatusPill tone={job.stage === "FAILED" ? "critical" : "info"}>
                          {job.stage.replaceAll("_", " ").toLowerCase()}
                        </StatusPill>
                      </Link>
                    ))}
                  </div>
                )}
              </Section>
            </>
          )}
        </QueryBoundary>
        {user?.role === "EVALUATOR" && (
          <div className="optical-tools">
            <ClusterFlagsCard />
            <ObservedExpectedCard />
          </div>
        )}
        <Section title="Continue your review">
          <Button asChild variant="outline">
            <Link to="/e2b">Open E2B(R3) preparation</Link>
          </Button>
        </Section>
      </div>
    </div>
  );
}
