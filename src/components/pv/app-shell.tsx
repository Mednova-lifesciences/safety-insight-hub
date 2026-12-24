import "./optical-dashboard.css";
import "./manager-dashboard.css";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  BadgeCheck,
  BarChart3,
  Bell,
  BriefcaseMedical,
  CalendarClock,
  ChevronDown,
  ClipboardCheck,
  ClipboardPlus,
  FilePen,
  FileSpreadsheet,
  FileStack,
  FileText,
  Gauge,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageCircle,
  MessageSquare,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Pill,
  Radar,
  Settings,
  Store,
  ShieldCheck,
  Timer,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { ROLE_LABELS, useAuth, type Permission, type Role } from "@/lib/auth";
import { signInPathForRole } from "@/lib/auth-portal";
import { useDataSource } from "@/lib/data-source";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { StatusPill } from "./primitives";
import { demoNotifications } from "@/services/demo/dataset";
import { notifications as notificationsApi } from "@/services/api/notifications";
import { usePvQuery } from "@/lib/data-source";

interface NavItem {
  to: string;
  label: string;
  icon: typeof Gauge;
  permission?: Permission;
  hiddenForRoles?: Role[];
  /** Per-role label override — same destination, different framing. */
  roleLabels?: Partial<Record<Role, string>>;
}

/**
 * NAFDAC's three assessor roles, for the `hiddenForRoles` entries below.
 *
 * These roles hold none of the staff permissions, so most of those entries
 * are belt-and-braces — the permission check alone would already hide the
 * item. They are kept because one item (Notifications) carries no
 * permission at all, and because a later permission change should not
 * silently put case-handling pages in an assessor's sidebar.
 *
 * Spelled out here rather than imported from auth-portal's ADMIN_ROLES:
 * that list happens to hold the same three today, but it answers a
 * different question (which sign-in door) and the two should be free to
 * diverge.
 */
const ASSESSOR_ROLES: Role[] = ["REVIEW_OFFICER", "EVALUATOR", "PEER_REVIEWER"];

/** The staff roles whose sidebar leaves out the assessors' Processing
 *  workspace (the field associate holds none of its permissions anyway). */
const STAFF_ROLES: Role[] = ["PV_MANAGER", "PV_COORDINATOR", "FIELD_ASSOCIATE"];

interface NavGroup {
  label: string;
  items: NavItem[];
}

/** Exported for app-shell.test.tsx, which pins the rule that nobody
 *  holding a page's permission is ever hidden from that page. */
export const NAV: NavGroup[] = [
  {
    label: "Operations",
    items: [
      { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      {
        to: "/icsr/new",
        label: "New ICSR",
        icon: ClipboardPlus,
        permission: "case.create",
        hiddenForRoles: ["PV_MANAGER"],
      },
      {
        to: "/cases",
        label: "Cases",
        icon: BriefcaseMedical,
        permission: "case.view",
        hiddenForRoles: ASSESSOR_ROLES,
      },
      {
        to: "/intake",
        label: "Inbound intake",
        icon: MessageSquare,
        permission: "intake.manage",
        hiddenForRoles: [...ASSESSOR_ROLES, "PV_MANAGER"],
      },
      {
        to: "/whatsapp-intake",
        label: "WhatsApp intake",
        icon: MessageCircle,
        permission: "intake.manage",
        hiddenForRoles: [...ASSESSOR_ROLES, "PV_MANAGER"],
      },
      {
        to: "/follow-ups",
        label: "Follow-ups",
        icon: Timer,
        permission: "case.view",
        hiddenForRoles: ASSESSOR_ROLES,
      },
      {
        to: "/drugs",
        label: "Drug Catalog",
        icon: Pill,
        permission: "catalog.view",
        hiddenForRoles: ASSESSOR_ROLES,
      },
      {
        to: "/psur-drafts",
        label: "PSUR drafts",
        icon: FilePen,
        permission: "team.view",
        hiddenForRoles: ASSESSOR_ROLES,
      },
      {
        to: "/branches",
        label: "Branches",
        icon: Store,
        permission: "case.view",
        hiddenForRoles: ASSESSOR_ROLES,
      },
      {
        to: "/registrations",
        label: "Registrations",
        icon: BadgeCheck,
        permission: "team.view",
        hiddenForRoles: ASSESSOR_ROLES,
      },
      {
        to: "/psur-calendar",
        label: "PSUR calendar",
        icon: CalendarClock,
        permission: "catalog.view",
        hiddenForRoles: ASSESSOR_ROLES,
      },
    ],
  },
  {
    // The NAFDAC assessors' workspace: line-list processing, E2B
    // preparation, screening and the PSUR scientific review. At the owner's
    // decision (4 Nov 2026) it is not in the staff sidebar — the PV Manager
    // and Coordinator work in Operations and Oversight. Their permissions
    // are unchanged (the PSUR calendar records submissions with
    // psur.review, and the backend checks them), so this is a sidebar
    // choice only. See app-shell.test.tsx.
    label: "Processing",
    items: [
      {
        to: "/line-list",
        label: "Line-list processing",
        icon: FileSpreadsheet,
        permission: "linelist.process",
        hiddenForRoles: STAFF_ROLES,
      },
      {
        to: "/e2b",
        label: "E2B(R3) preparation",
        icon: FileStack,
        permission: "e2b.generate",
        hiddenForRoles: STAFF_ROLES,
      },
      {
        // The Review Officer's own queue. Gated on psur.screen, which only
        // that role holds, so it appears for nobody else.
        to: "/screening",
        label: "Report screening",
        icon: ClipboardCheck,
        permission: "psur.screen",
        hiddenForRoles: STAFF_ROLES,
      },
      {
        to: "/psur",
        label: "PSUR / PBRER scientific review",
        icon: FileText,
        permission: "psur.review",
        hiddenForRoles: STAFF_ROLES,
      },
    ],
  },
  {
    label: "Oversight",
    items: [
      {
        to: "/quality-control",
        label: "Quality control",
        icon: ShieldCheck,
        permission: "case.view",
        hiddenForRoles: [...ASSESSOR_ROLES, "FIELD_ASSOCIATE"],
      },
      {
        to: "/oversight",
        label: "Operational overview",
        icon: Gauge,
        permission: "team.view",
        hiddenForRoles: ASSESSOR_ROLES,
      },
      {
        to: "/literature",
        label: "Literature monitoring",
        icon: Newspaper,
        permission: "signal.view",
        hiddenForRoles: ASSESSOR_ROLES,
      },
      {
        to: "/signals",
        label: "Signal review",
        icon: Radar,
        permission: "signal.view",
        hiddenForRoles: ASSESSOR_ROLES,
      },
      {
        to: "/reports",
        label: "Safety reports",
        icon: BarChart3,
        permission: "team.view",
        hiddenForRoles: ASSESSOR_ROLES,
      },
      {
        to: "/audit",
        label: "Audit trail",
        icon: Activity,
        permission: "audit.view.all",
        hiddenForRoles: ASSESSOR_ROLES,
      },
      {
        to: "/signal-screen",
        label: "Signal screening",
        icon: Radar,
        permission: "signal.screen",
      },
      { to: "/ai-log", label: "AI data log", icon: ShieldCheck, permission: "ai_log.view" },
      { to: "/notifications", label: "Notifications", icon: Bell },
    ],
  },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { user, signOut, can } = useAuth();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { backendConnected, demoData, setDemoData } = useDataSource();
  const [managerCompact, setManagerCompact] = useState(() => {
    try { return window.localStorage.getItem("pv-manager-sidebar-compact") === "true"; }
    catch { return false; }
  });
  const notificationsQuery = usePvQuery(
    ["notifications", user?.role ?? "none"],
    () => notificationsApi.list(user?.role ?? null),
    () => user?.role === "PV_MANAGER" ? [] : demoNotifications,
  );
  const unread = notificationsQuery.data?.data.filter((n) => !n.read).length ?? 0;

  if (!user) return null;
  const manager = user.role === "PV_MANAGER";
  const compact = manager && managerCompact;
  function toggleManagerSidebar() {
    const next = !managerCompact;
    setManagerCompact(next);
    try { window.localStorage.setItem("pv-manager-sidebar-compact", String(next)); }
    catch { /* The sidebar still toggles when storage is unavailable. */ }
  }

  const opticalDashboard =
    (pathname === "/dashboard" || pathname === "/line-list") &&
    (user.role === "REVIEW_OFFICER" || user.role === "EVALUATOR" || user.role === "PEER_REVIEWER");

  return (
    <div className={cn("flex min-h-screen bg-background", opticalDashboard && "optical-workspace", manager && "pv-manager-shell")}>
      <aside
        id={manager ? "manager-navigation" : undefined}
        data-collapsed={manager ? compact : undefined}
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex",
          manager && "manager-sidebar transition-[width] duration-200 ease-out motion-reduce:transition-none",
          compact ? "w-[4.5rem]" : "w-60",
        )}
      >
        <Link
          to="/dashboard"
          aria-label={manager ? "PV Assist dashboard" : undefined}
          className={cn("flex items-center gap-2 border-b border-sidebar-border px-4 py-4", compact && "justify-center px-0")}
        >
          {manager ? (
            <>
              <span className="manager-brand-icon grid size-9 shrink-0 place-items-center rounded-lg"><ShieldCheck className="size-5" /></span>
              {!compact && <span className="text-base font-bold tracking-tight">PV Assist</span>}
            </>
          ) : (
            <>
              <ShieldCheck className="size-5 text-sidebar-primary" />
              <div className="leading-tight">
                <p className="text-sm font-semibold text-sidebar-accent-foreground">MedNova</p>
                <p className="text-[11px] tracking-wide text-sidebar-foreground/70">PV ASSIST</p>
              </div>
            </>
          )}
        </Link>
        {manager && !compact && (
          <p title={user.organisation} className="mx-3 mt-3 truncate rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs font-semibold">{user.organisation}</p>
        )}

        <nav aria-label={manager ? "Workspace navigation" : undefined} className="flex-1 overflow-y-auto px-2 py-3">
          {NAV.map((group) => {
            const items = group.items.filter(
              (i) => (!i.permission || can(i.permission)) && !i.hiddenForRoles?.includes(user.role),
            );
            if (items.length === 0) return null;
            return (
              <div key={group.label} className={cn("mb-4", manager && "manager-nav-group")}>
                <p className={cn("px-2 pb-1 text-[10px] font-semibold tracking-[0.12em] text-sidebar-foreground/50 uppercase", compact && "sr-only")}>
                  {group.label}
                </p>
                <ul className="space-y-0.5">
                  {items.map((item) => {
                    const active = pathname === item.to || pathname.startsWith(`${item.to}/`);
                    return (
                      <li key={item.to}>
                        <Link
                          to={item.to}
                          aria-current={active ? "page" : undefined}
                          title={compact ? item.roleLabels?.[user.role] ?? item.label : undefined}
                          className={cn(
                            "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors",
                            manager && "manager-sidebar-link",
                            active
                              ? "bg-sidebar-accent text-sidebar-accent-foreground"
                              : "text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
                          )}
                        >
                          <item.icon className="size-4 shrink-0" />
                          <span className={compact ? "sr-only" : "truncate"}>
                            {item.roleLabels?.[user.role] ?? item.label}
                          </span>
                          {item.to === "/notifications" && unread > 0 && !compact ? (
                            <span className="mono-num ml-auto rounded bg-sidebar-primary px-1.5 text-[11px] text-sidebar-primary-foreground">
                              {unread}
                            </span>
                          ) : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>

        {!manager && <div className="border-t border-sidebar-border px-3 py-3 text-[11px] text-sidebar-foreground/70">
          <p className="font-medium text-sidebar-accent-foreground">AI assists. Rules validate.</p>
          <p>Humans decide. Every action is audited.</p>
        </div>}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex flex-wrap items-center gap-3 border-b border-border bg-card/95 px-4 py-2.5 backdrop-blur">
          {manager && (
            <Button variant="outline" size="icon" className="hidden lg:inline-flex"
              aria-controls="manager-navigation" aria-expanded={!compact}
              aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
              title={compact ? "Expand sidebar" : "Collapse sidebar"}
              onClick={toggleManagerSidebar}>
              {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
            </Button>
          )}
          {manager && pathname === "/dashboard" && <p className="hidden max-w-64 truncate text-sm text-muted-foreground lg:block">{user.organisation} / Overview</p>}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="lg:hidden" aria-label="Open navigation">
                <Menu className="size-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-[75vh] w-64 overflow-y-auto">
              {NAV.map((group) => {
                const items = group.items.filter(
                  (i) =>
                    (!i.permission || can(i.permission)) && !i.hiddenForRoles?.includes(user.role),
                );
                return items.length ? (
                  <div key={group.label}>
                    <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                    {items.map((item) => (
                      <DropdownMenuItem key={item.to} asChild>
                        <Link to={item.to}>
                          <item.icon className="size-4" />
                          {item.roleLabels?.[user.role] ?? item.label}
                        </Link>
                      </DropdownMenuItem>
                    ))}
                  </div>
                ) : null;
              })}
            </DropdownMenuContent>
          </DropdownMenu>
          <Link to="/dashboard" className="flex items-center gap-2 lg:hidden">
            <ShieldCheck className="size-5 text-primary" />
            <span className="text-sm font-semibold">MedNova PV Assist</span>
          </Link>

          <div className="flex items-center gap-2">
            {user.organizationSlug === "pharma-demo" ? (
              <StatusPill tone="info">Oxus Pharma Ltd · NAFDAC catalog</StatusPill>
            ) : null}
            {!backendConnected ? (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch
                  checked={demoData}
                  onCheckedChange={setDemoData}
                  aria-label="Show demo dataset"
                />
                Demo dataset
              </label>
            ) : null}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" asChild>
              <Link to="/notifications" aria-label="Notifications">
                <Bell className="size-4" />
                {unread > 0 ? <span className="mono-num text-xs">{unread}</span> : null}
              </Link>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="gap-2">
                  <span className="flex size-6 items-center justify-center rounded bg-primary text-[11px] font-semibold text-primary-foreground">
                    {user.initials}
                  </span>
                  <span className="hidden text-left leading-tight sm:block">
                    <span className="block text-xs font-medium">{user.name}</span>
                    <span className="block text-[11px] text-muted-foreground">
                      {ROLE_LABELS[user.role]}
                    </span>
                  </span>
                  <ChevronDown className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel className="space-y-0.5">
                  <p className="text-sm">{user.name}</p>
                  <p className="text-xs font-normal text-muted-foreground">{user.email}</p>
                  <p className="text-xs font-normal text-muted-foreground">{user.organisation}</p>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => navigate({ to: "/settings" })}>
                  <Settings className="size-4" /> Settings
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={async () => {
                    // Read the door BEFORE signing out — afterwards there
                    // is no role to ask. An administrator belongs back at
                    // the administrator page, not the staff one.
                    const back = signInPathForRole(user.role);
                    // Await the full local sign-out before navigating —
                    // /auth bounces authenticated users back to the
                    // dashboard, so navigating mid-signout used to undo it.
                    await signOut();
                    navigate({ to: back, replace: true });
                  }}
                >
                  <LogOut className="size-4" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {opticalDashboard ? (
          <nav aria-label="Workspace navigation" className="optical-mobile-nav lg:hidden">
            {NAV.flatMap((group) => group.items)
              .filter(
                (item) =>
                  (!item.permission || can(item.permission)) &&
                  !item.hiddenForRoles?.includes(user.role),
              )
              .map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={pathname === item.to ? "page" : undefined}
                >
                  <item.icon className="size-4 shrink-0" />
                  {item.roleLabels?.[user.role] ?? item.label}
                </Link>
              ))}
          </nav>
        ) : null}
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
