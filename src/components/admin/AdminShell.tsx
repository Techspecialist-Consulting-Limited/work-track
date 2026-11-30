import type { ReactNode } from "react";
import Link from "next/link";
import { DM_Sans } from "next/font/google";
import { BookOpen, Building2, LifeBuoy, Network, Users } from "lucide-react";
import { BrandLink } from "@/components/auth/BrandMark";
import { SupportCount } from "@/components/support/SupportCount";
import { ProfileMenu } from "@/components/worklog/ProfileMenu";
import type { WorkTrackMembership } from "@/lib/auth/authorize";
import "./admin.css";

const adminType = DM_Sans({ subsets: ["latin"], axes: ["opsz"], variable: "--font-admin", display: "swap" });

export type AdminSection = "organisations" | "departments" | "users" | "support";

const SECTIONS = [
  { id: "organisations", label: "Organisations", href: "/admin/organisations", icon: Building2 },
  { id: "departments", label: "Departments", href: "/admin/departments", icon: Network },
  { id: "users", label: "Users", href: "/admin/users", icon: Users },
  { id: "support", label: "Help & Support", href: "/admin/support", icon: LifeBuoy },
] as const;

/** Frame for every administration screen: the same top bar as the rest of WorkTrack. */
export function AdminShell({ section, membership, children }: { section: AdminSection; membership: WorkTrackMembership; children: ReactNode }) {
  const staff = membership.role === "staff";
  const name = membership.employee?.fullName ?? membership.user.name ?? "Administrator";
  const jobTitle = membership.employee?.jobTitle ?? "";
  const links = SECTIONS.map(({ id, label, href, icon: Icon }) => (
    <li key={id}>
      <Link href={href} aria-current={id === section ? "page" : undefined}>
        <Icon size={17} aria-hidden="true" />
        <span>{label}</span>
        {id === "support" ? <SupportCount /> : null}
      </Link>
    </li>
  ));

  return (
    <div className={`wa wa--${section} ${adminType.variable}`}>
      <header className="wa-bar">
        <BrandLink className="wa-brand" size={32} />
        <nav className="wa-nav" aria-label="Administration">
          <ul>{links}</ul>
        </nav>
        <div className="wa-bar__actions">
          <Link href={staff ? "/" : "/executive"} className="wa-button wa-button--small">
            {staff ? <BookOpen size={16} aria-hidden="true" /> : <Users size={16} aria-hidden="true" />}
            {staff ? "My Work Log" : "Team Board"}
          </Link>
          <ProfileMenu
            name={name}
            role={jobTitle}
            avatarUrl={membership.employee?.avatarUrl ?? undefined}
            jobTitle={jobTitle}
            editable={Boolean(membership.employeeId) && membership.role !== "chairman"}
            isAdministrator={membership.isConfigAdmin}
          />
        </div>
      </header>
      <main className="wa-main">{children}</main>
      <nav className="wa-dock" aria-label="Administration, bottom">
        <ul>{links}</ul>
      </nav>
    </div>
  );
}
