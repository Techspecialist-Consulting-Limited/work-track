import type { ReactNode } from "react";
import { DM_Sans } from "next/font/google";
import { BrandMark } from "./BrandMark";
import "./auth.css";

// The app face, loaded here as a variable font so the sign-in screens can use
// its display weights and optical sizes without changing any other screen.
const authType = DM_Sans({
  subsets: ["latin"],
  axes: ["opsz"],
  variable: "--font-auth",
  display: "swap",
});

/**
 * Frame for the home page and the signed-out screens: logo top-left, content centred,
 * and the daybreak horizon behind it. The background is decorative and CSS-only.
 * `account` sits in the top-right corner when somebody is signed in.
 */
export function AuthShell({ children, account }: { children: ReactNode; account?: ReactNode }) {
  return (
    <div className={`wt-auth ${authType.variable}`}>
      <div className="wt-auth__sky" aria-hidden="true">
        <div className="wt-auth__aurora wt-auth__aurora--violet" />
        <div className="wt-auth__aurora wt-auth__aurora--blue" />
        <div className="wt-auth__day">
          <div className="wt-auth__sun" />
          <div className="wt-auth__horizon" />
        </div>
      </div>
      <header className="wt-auth__header">
        <BrandMark />
        <span>WorkTrack</span>
        {account ? <div className="wt-auth__account">{account}</div> : null}
      </header>
      <main className="wt-auth__stage">{children}</main>
    </div>
  );
}

/** A titled sign-in state: waiting, blocked, failed, or a choice to make. */
export function AuthStatus({
  title,
  body,
  children,
}: {
  title: string;
  body?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <AuthShell>
      <div className="wt-rise wt-auth__status">
        <h1 className="wt-auth__title">{title}</h1>
        {body ? <p className="wt-auth__body">{body}</p> : null}
        {children}
      </div>
    </AuthShell>
  );
}

/** Waiting state, announced to screen readers. */
export function AuthPending({ label }: { label: string }) {
  return (
    <AuthShell>
      <p className="wt-auth__pending" role="status">
        <span className="wt-spinner" aria-hidden="true" />
        {label}
      </p>
    </AuthShell>
  );
}
