"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { DM_Sans } from "next/font/google";
import { BarChart3, BookOpen, Users } from "lucide-react";
import { BrandLink } from "@/components/auth/BrandMark";
import { ProfileMenu } from "@/components/worklog/ProfileMenu";
import type { ReportViewer } from "@/lib/reporting/types";
import { InviteChairman } from "./InviteChairman";
import "./executive.css";
import "./report-views.css";
import "./executive-density.css";

const executiveType = DM_Sans({ subsets: ["latin"], axes: ["opsz"], variable: "--font-executive", display: "swap" });

const PAGES = [
  { id: "board", href: "/executive", label: "Team Board", icon: Users },
  { id: "reports", href: "/executive/reports", label: "Analytics & Reports", icon: BarChart3 },
] as const;

interface Props {
  viewer: ReportViewer | null;
  current: "board" | "reports";
  onProfileSaved: () => void;
  heading?: { title: ReactNode; period: string };
  reportMode?: "reports" | "analytics" | "summary";
  /** The page's export controls, beside its title. */
  tools?: ReactNode;
  navigation?: ReactNode;
  children: ReactNode;
}

/** The frame both management pages share. */
export function ExecutiveShell({ viewer, current, onProfileSaved, heading, tools, navigation, reportMode, children }: Props) {
  const links = PAGES.map(({ id, href, label, icon: Icon }) => (
    <Link key={id} href={href} aria-current={id === current ? "page" : undefined}>
      <Icon size={17} aria-hidden="true" />
      {id === "reports" && reportMode === "reports" ? "Reports" : label}
    </Link>
  ));
  return (
    <div className={`ex ex--${current} ${executiveType.variable}`} data-report-mode={reportMode}>
      <header className="ex-bar">
        <BrandLink className="ex-brand" size={40} />
        <nav className="ex-nav" aria-label="Management">{links}</nav>
        <div className="ex-bar__actions">
          {viewer?.employeeId && viewer.role !== "chairman" ? <Link href="/" className="ex-button ex-button--bar"><BookOpen size={17} aria-hidden="true" /> My Work Log</Link> : null}
          {viewer && viewer.role !== "chairman" ? <InviteChairman isAdministrator={viewer.isAdministrator} className="ex-button ex-button--bar" /> : null}
          {viewer ? (
            <ProfileMenu
              name={viewer.name}
              role={viewer.jobTitle}
              avatarUrl={viewer.avatarUrl ?? undefined}
              jobTitle={viewer.jobTitle}
              editable={Boolean(viewer.employeeId) && viewer.role !== "chairman"}
              isAdministrator={viewer.isAdministrator}
              onSaved={onProfileSaved}
            />
          ) : null}
        </div>
      </header>
      <main className="ex-main">
        {heading ? (
          <div className="ex-head">
            <div>
              <h1>{heading.title}</h1>
              <p>{heading.period}</p>
            </div>
            {navigation}
            {tools ? <div className="ex-tools">{tools}</div> : null}
          </div>
        ) : null}
        {children}
      </main>
      <nav className="ex-dock" aria-label="Management, bottom">{links}</nav>
    </div>
  );
}

export function Avatar({ name, avatarUrl, size = 36 }: { name: string; avatarUrl: string | null; size?: number }) {
  const initials = name.startsWith("Former Employee") ? "FE" : name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
  return (
    <span className="ex-avatar" style={{ width: size, height: size }} aria-hidden="true">
      {avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={avatarUrl} alt="" />
      ) : (
        initials || "?"
      )}
    </span>
  );
}

export function Failure({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="ex-alert" role="alert">
      {message} <button type="button" className="ex-button ex-button--small" onClick={onRetry}>Try again</button>
    </div>
  );
}

/** One figure with its name, and a short note saying what it covers. */
export function Figure({ label, value, note, icon, tone }: { label: string; value: string; note?: string; icon?: ReactNode; tone?: "purple" | "gold" | "green" | "blue" }) {
  return (
    <div className="ex-figure" data-tone={tone}>
      {icon && <span className="ex-figure__icon" aria-hidden="true">{icon}</span>}
      <dt>{label}</dt>
      <dd>{value}</dd>
      {note ? <dd className="ex-figure__note">{note}</dd> : null}
    </div>
  );
}
