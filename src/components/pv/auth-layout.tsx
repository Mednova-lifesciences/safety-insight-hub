import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import "./auth-layout.css";

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="auth-layout">
      <header className="auth-art">
        <div className="auth-brand">
          <ShieldCheck aria-hidden="true" size={36} strokeWidth={1.8} />
          <div>
            <span className="block text-2xl font-semibold tracking-tight">MedNova</span>
            <span className="block text-xs tracking-[0.18em]">PV ASSIST</span>
          </div>
        </div>
      </header>
      <section className="auth-panel">
        <div className="auth-content">{children}</div>
      </section>
    </main>
  );
}
