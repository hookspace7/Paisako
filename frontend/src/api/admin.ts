import { apiClient } from "./client";
import type { ApprovalStatus } from "./auth";

export interface AdminAccount {
  admin_id: string;
  username: string;
}

export interface ApprovalUser {
  user_id: string;
  full_name: string;
  email: string;
  mobile_number: string | null;
  country: string | null;
  role: "host" | "subscriber";
  trading_experience: string | null;
  status: ApprovalStatus;
  created_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  review_note: string | null;
}

export type ApprovalCounts = Record<ApprovalStatus, number>;

export const getAdminSession = async () => {
  const res = await apiClient.get<{ authenticated: boolean; admin?: AdminAccount }>("/api/admin/me");
  return res.data;
};

export const adminLogin = async (username: string, password: string) => {
  const res = await apiClient.post<{ authenticated: true; admin: AdminAccount }>("/api/admin/login", { username, password });
  return res.data;
};

export const adminLogout = async () => {
  await apiClient.post("/api/admin/logout");
};

export const listApprovalUsers = async (status: ApprovalStatus) => {
  const res = await apiClient.get<{ users: ApprovalUser[]; counts: ApprovalCounts }>("/api/admin/users", { params: { status } });
  return res.data;
};

export const reviewUser = async (userId: string, decision: "approve" | "reject", note?: string) => {
  const res = await apiClient.post<{ status: ApprovalStatus; counts: ApprovalCounts }>(
    `/api/admin/users/${encodeURIComponent(userId)}/${decision}`,
    { note: note || null },
  );
  return res.data;
};
