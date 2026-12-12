import { Link } from "@tanstack/react-router";

import { useAuth } from "@/lib/auth";
import { usePvQuery } from "@/lib/data-source";
import { linelist } from "@/services/api/linelist";
import { demoLineListJobs } from "@/services/demo/dataset";
import { Button } from "@/components/ui/button";
import { PageHeader, QueryBoundary, Section, StatusPill } from "./primitives";
import { ClusterFlagsCard } from "./linelist-cross-file-panels";
import { ObservedExpectedCard } from "./observed-expected-card";

export function LineListDashboard() {
  const { user } = useAuth();
  const jobs = usePvQuery(
    ["linelist", "jobs"],
    () => linelist.jobs(),
    () => demoLineListJobs,
  );
  return (
    <div>
      <PageHeader
        title="Line-list dashboard"
        description="Uploaded files, validation status and E2B(R3) preparation."
        actions={
          <Button asChild>
            <Link to="/line-list">Open line-list processing</Link>
          </Button>
        }
      />
      <div className="space-y-4 p-6">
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
                    className="panel block px-4 py-3 hover:border-primary/40"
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
          <div className="grid gap-4 xl:grid-cols-2">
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
