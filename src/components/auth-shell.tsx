"use client";
import type { ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { Brand } from "./ui";
import { BRAND_MARK } from "@/lib/brand";

/** One responsive layout for sign-in, recovery, setup and session-loading states. */
export default function AuthShell({
  children,
  artwork = false,
  variant = "account",
}: {
  children: ReactNode;
  artwork?: boolean;
  variant?: "login" | "account" | "setup" | "loading";
}) {
  return (
    <main className={`auth-screen auth-layout auth-${variant}`}>
      <div className={`auth-frame ${artwork ? "auth-frame-split" : ""}`}>
        <section className="auth-card" aria-label="حساب ASOOM WORLDS">
          <header className="auth-brand">
            <Brand />
          </header>
          {children}
          <footer className="auth-signature" dir="ltr">
            ASOOM WORLDS <span aria-hidden="true">✧</span> INFINITE WORLDS
          </footer>
        </section>
        {artwork && (
          <aside className="auth-art" aria-label="عالمك في مكان واحد">
            <div className="auth-art-caption">
              <Sparkles size={16} aria-hidden="true" />
              <span>تفاصيل صغيرة. عوالم لا تنتهي.</span>
            </div>
            <div className="auth-art-medallion">
              <img
                className="auth-brand-art"
                src={BRAND_MARK}
                alt=""
                width={260}
                height={290}
              />
            </div>
            <div className="auth-art-copy">
              <span dir="ltr">A WORLD THAT FEELS LIKE YOU</span>
              <h2>
                شغفك يكبر،
                <br />
                وكل التفاصيل معك.
              </h2>
              <p>مساحة هادئة لترتيب يومك، ومتابعة تجارتك.</p>
            </div>
            <div className="auth-art-tags" aria-hidden="true">
              <span>طلباتك</span>
              <i />
              <span>عملاؤك</span>
              <i />
              <span>حساباتك</span>
            </div>
          </aside>
        )}
      </div>
    </main>
  );
}
