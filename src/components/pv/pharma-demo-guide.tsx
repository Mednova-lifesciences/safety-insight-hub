import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useAuth } from "@/lib/auth";

const steps = [
  {
    to: "/icsr/new",
    label: "1. Capture a report",
    detail: "Enter a medicine, reaction and minimum case information.",
  },
  {
    to: "/cases",
    label: "2. Process the case",
    detail: "Triage, assess seriousness, code terms and prepare the narrative.",
  },
  {
    to: "/quality-control",
    label: "3. Check quality",
    detail: "Sample client reports and independently re-read journal issues.",
  },
  {
    to: "/literature",
    label: "4. Screen literature",
    detail: "Review flagged publications and raise a potential safety signal.",
  },
  {
    to: "/reports",
    label: "5. Review safety activity",
    detail: "Explore reporting trends and download the monthly report.",
  },
  {
    to: "/psur-calendar",
    label: "6. Prepare a periodic report",
    detail: "Check the product schedule and start a working PSUR draft.",
  },
] as const;

export function PharmaDemoGuide() {
  const { user } = useAuth();
  if (user?.organizationSlug !== "pharma-demo") return null;
  return (
    <section className="panel space-y-3 p-4" aria-label="Presentation walkthrough">
      <div>
        <h2 className="text-sm font-semibold">Explore the pharma safety workflow</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          This Oxus Pharma Ltd workspace uses the verified NAFDAC product portfolio for training,
          workflow testing and demonstration. Use the field-associate account to capture reports,
          the coordinator account to process them, and the manager account for oversight.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {steps.map((step) => (
          <Link
            key={step.to}
            to={step.to}
            className="rounded-md border border-border p-3 transition-colors hover:border-primary hover:bg-accent"
          >
            <p className="flex items-center justify-between gap-2 text-sm font-medium">
              {step.label}
              <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{step.detail}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}
