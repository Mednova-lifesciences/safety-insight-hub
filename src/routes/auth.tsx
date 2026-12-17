import { AuthLayout } from "@/components/pv/auth-layout";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Lock } from "lucide-react";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, useAuth, type Role } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { isApiConfigured } from "@/services/api/client";
import {
  ADMIN_SIGN_IN_PATH,
  DEMO_CREDENTIALS,
  STAFF_ROLES,
  isRoleAllowedOnPortal,
  wrongPortalMessage,
} from "@/lib/auth-portal";

type AuthSearch = { role?: Role };

export const Route = createFileRoute("/auth")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): AuthSearch => {
    // A whitelist, not a blocklist: only the three staff roles are
    // accepted, so the assessor roles (REVIEW_OFFICER / EVALUATOR /
    // PEER_REVIEWER) are refused here without having to be named. A
    // ?role=ADMIN link used to preselect an administrator card that no
    // longer exists on this page.
    const role = search["role"];
    return role === "FIELD_ASSOCIATE" || role === "PV_COORDINATOR" || role === "PV_MANAGER"
      ? { role }
      : {};
  },
  head: () => ({
    meta: [
      { title: "Sign in — MedNova PV Assist" },
      {
        name: "description",
        content:
          "Secure, role-based sign-in to MedNova PV Assist for field associates, coordinators and managers.",
      },
      { property: "og:title", content: "Sign in — MedNova PV Assist" },
      {
        property: "og:description",
        content:
          "Role-based access to ICSR triage, coding assistance, line-list processing and signal review.",
      },
      { name: "robots", content: "index, follow" },
    ],
  }),
  component: AuthPage,
});

/** Staff only. Administrators have their own page — see auth-portal.ts. */
const SIGN_IN_ROLES: Role[] = STAFF_ROLES;

function AuthPage() {
  const { role: requestedRole } = Route.useSearch();
  const { signIn, signOut, signInWithGoogle, sendPasswordResetEmail } = useAuth();
  const [sendingReset, setSendingReset] = useState(false);
  const navigate = useNavigate();
  const initialRole: Role =
    requestedRole && SIGN_IN_ROLES.includes(requestedRole) ? requestedRole : "PV_COORDINATOR";
  const [email, setEmail] = useState(DEMO_CREDENTIALS[initialRole].email);
  const [password, setPassword] = useState(DEMO_CREDENTIALS[initialRole].password);
  const [role, setRole] = useState<Role>(initialRole);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Deliberately no "already authenticated → /dashboard" redirect here:
  // staff must be able to open this page while signed in (e.g. switching
  // accounts) without being bounced back. Sign-in navigates on success.

  return (
    <AuthLayout>
      <h1>Sign in</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Every role signs in with a real account. New to an organization? Get an invite code from
        your PV manager and sign up below.
      </p>

      <form
        className="mt-6 space-y-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          setSubmitting(true);
          try {
            let signedIn;
            if (isApiConfigured()) {
              // Real authentication with backend
              signedIn = await signIn(email.trim(), password);
            } else {
              // Mock authentication (dev mode)
              // In mock mode, still require a non-empty password field
              if (!password) {
                setError("Enter a password (any value works in demo mode)");
                setSubmitting(false);
                return;
              }
              // Use the selected role in mock mode
              signedIn = await signIn(email.trim(), password, role);
            }
            // An administrator account reaching the staff page is sent
            // to its own door rather than half-admitted here. The
            // session is dropped first: leaving someone authenticated
            // on a page telling them they are on the wrong one is the
            // confusing state this split exists to remove.
            if (!isRoleAllowedOnPortal(signedIn.role, "staff")) {
              await signOut();
              setError(wrongPortalMessage(signedIn.role));
              setSubmitting(false);
              return;
            }
            navigate({ to: "/dashboard", replace: true });
          } catch (err) {
            setError(err instanceof Error ? err.message : "Sign in failed");
            setSubmitting(false);
          }
        }}
      >
        <fieldset className="space-y-2">
          <legend className="label-caps mb-1">Staff role</legend>
          <p className="mb-2 text-xs text-muted-foreground">
            Choose a role to prefill demo credentials. Connected accounts use their assigned role.
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            {SIGN_IN_ROLES.map((r) => (
              <label
                key={r}
                className={cn(
                  "flex cursor-pointer items-center justify-center gap-1.5 rounded-md border px-1.5 py-2.5 text-center transition-colors",
                  role === r ? "border-primary bg-accent" : "border-border hover:bg-muted",
                )}
              >
                <input
                  type="radio"
                  name="role"
                  className="shrink-0 accent-[var(--primary)]"
                  checked={role === r}
                  onChange={() => {
                    setRole(r);
                    setEmail(DEMO_CREDENTIALS[r].email);
                    setPassword(DEMO_CREDENTIALS[r].password);
                  }}
                />
                <span className="text-xs font-medium">{ROLE_LABELS[r]}</span>
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[role]}</p>
        </fieldset>

        <div className="space-y-1.5">
          <Label htmlFor="email">Work email</Label>
          <Input
            id="email"
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button
            type="button"
            disabled={sendingReset || !isApiConfigured()}
            className="text-xs text-primary underline disabled:cursor-not-allowed disabled:opacity-50"
            onClick={async () => {
              if (!email.trim()) {
                setError('Enter your email above first, then click "Forgot password?"');
                return;
              }
              setSendingReset(true);
              try {
                await sendPasswordResetEmail(email.trim());
                toast.success("If an account exists for that email, a reset link has been sent.");
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not send the reset email.");
              } finally {
                setSendingReset(false);
              }
            }}
          >
            Forgot password?
          </button>
          {!isApiConfigured() && (
            <p className="text-xs text-muted-foreground">
              Demo login:{" "}
              <span className="font-medium text-foreground">{DEMO_CREDENTIALS[role].email}</span> /{" "}
              {DEMO_CREDENTIALS[role].password}
            </p>
          )}
        </div>

        {error && (
          <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>
        )}

        <Button type="submit" className="w-full" disabled={submitting}>
          <Lock className="size-4" /> Sign in
        </Button>
      </form>

      <div className="my-4 flex items-center gap-3">
        <span className="h-px flex-1 bg-border" />
        <span className="text-xs tracking-wide text-muted-foreground">OR</span>
        <span className="h-px flex-1 bg-border" />
      </div>

      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={async () => {
          try {
            await signInWithGoogle();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Google sign-in isn't set up yet.");
          }
        }}
      >
        <img src="/google-g.png" alt="" width={20} height={20} /> Continue with Google
      </Button>

      <p className="mt-4 text-xs text-muted-foreground">
        New organization?{" "}
        <Link to="/signup" className="underline">
          Sign up
        </Link>
        .
      </p>

      <p className="mt-2 text-xs text-muted-foreground">
        Administrator?{" "}
        <Link to={ADMIN_SIGN_IN_PATH} className="underline">
          Sign in here
        </Link>
        .
      </p>

      <p className="mt-6 text-xs text-muted-foreground">
        {isApiConfigured()
          ? "Backend connected."
          : "Backend not connected — screens will show pending-integration states or the seeded demo dataset."}
      </p>
    </AuthLayout>
  );
}
