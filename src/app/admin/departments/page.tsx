import type { Metadata } from "next";
import { AdminRoute } from "@/components/admin/AdminRoute";

export const metadata: Metadata = { title: "Departments" };

export default function AdminPage() {
  return <AdminRoute section="departments" />;
}
