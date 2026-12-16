import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { LineListDashboard } from "@/components/pv/linelist-dashboard";
import { useAuth } from "@/lib/auth";

const loadRoleDashboards = () => import("@/components/pv/role-dashboards");
const RoleDashboard = lazy(() =>
  loadRoleDashboards().then((module) => ({ default: module.RoleDashboard })),
);
const preloadRoleDashboards = () => {
  void loadRoleDashboards().catch(() => undefined);
};
const loadingDashboard = (
  <p role="status" className="p-6 text-sm text-muted-foreground">
    Loading dashboard...
  </p>
);

export const Route = createFileRoute("/_app/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard, MedNova PV Assist" },
      {
        name: "description",
        content: "Assigned cases, attention items, follow-ups and recent audited activity.",
      },
      { property: "og:title", content: "Dashboard, MedNova PV Assist" },
      { property: "og:description", content: "Daily pharmacovigilance operations overview." },
    ],
  }),
  component: DashboardPage,
});

function DashboardPage() {
  const { user } = useAuth();
  const [view, setView] = useState("linelist");
  const [lineListReady, setLineListReady] = useState(false);
  const onLineListReady = useCallback(() => setLineListReady(true), []);
  const assessor = user && ["REVIEW_OFFICER", "EVALUATOR", "PEER_REVIEWER"].includes(user.role);

  useEffect(() => {
    if (!assessor || !lineListReady) return;
    // Wait until the initial data is visible; warm the code without mounting
    // another role's dashboard or starting its queries.
    const timer = window.setTimeout(preloadRoleDashboards, 1500);
    return () => window.clearTimeout(timer);
  }, [assessor, lineListReady]);

  if (!assessor)
    return (
      <Suspense fallback={loadingDashboard}>
        <RoleDashboard />
      </Suspense>
    );
  return (
    <Tabs value={view} onValueChange={setView} className="assessor-dashboard">
      <div className="dashboard-switch">
        <TabsList aria-label="Dashboard view">
          <TabsTrigger value="linelist">Line list</TabsTrigger>
          <TabsTrigger
            value="psur"
            onPointerEnter={preloadRoleDashboards}
            onFocus={preloadRoleDashboards}
          >
            PSUR
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="linelist">
        <LineListDashboard onReady={onLineListReady} />
      </TabsContent>
      <TabsContent value="psur">
        <Suspense fallback={loadingDashboard}>
          <RoleDashboard />
        </Suspense>
      </TabsContent>
    </Tabs>
  );
}
