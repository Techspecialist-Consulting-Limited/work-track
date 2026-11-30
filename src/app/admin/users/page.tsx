import type { Metadata } from "next";
import { AdminRoute } from "@/components/admin/AdminRoute";

export const metadata: Metadata = { title: "Users" };

export default function AdminPage() {
  return <AdminRoute section="users" />;
}
