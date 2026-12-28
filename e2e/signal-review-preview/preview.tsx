import React from "react";
import { createRoot } from "react-dom/client";
import {
  createRouter,
  createRootRoute,
  createRoute,
  RouterProvider,
  Outlet,
} from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/lib/auth";
import { AppShell } from "@/components/pv/app-shell";
import { DataSourceProvider } from "@/lib/data-source";
import { Route as SignalRoute } from "@/routes/_app/signals";
import { Toaster } from "@/components/ui/sonner";
import "@/styles.css";
import "@/components/pv/manager-dashboard.css";
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const root = createRootRoute({
  component: () => (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <DataSourceProvider>
          <div className="pv-manager-shell">
            <Outlet />
          </div>
          <Toaster />
        </DataSourceProvider>
      </AuthProvider>
    </QueryClientProvider>
  ),
});
const app = createRoute({
  getParentRoute: () => root,
  id: "_app",
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
});
const signals = SignalRoute.update({
  id: "/signals",
  path: "/signals",
  getParentRoute: () => app,
} as any);
const router = createRouter({ routeTree: root.addChildren([app.addChildren([signals])]) });
createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />);
