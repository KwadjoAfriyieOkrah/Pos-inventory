import { PERMISSIONS, type Permission } from "@/server/data/permissions";

export type NavigationItem = {
  label: string;
  href: `/${string}`;
  permission?: Permission;
};

export const NAV_ITEMS = [
  { label: "Sales", href: "/sales" },
  { label: "Sales history", href: "/sales/history" },
  { label: "Money-backs", href: "/sales/money-backs", permission: PERMISSIONS.saleCreate },
  { label: "Cash count", href: "/sales/cash-count", permission: PERMISSIONS.saleCreate },
  { label: "Flagged money-backs", href: "/sales/flagged", permission: PERMISSIONS.saleRefund },
  { label: "Refunds", href: "/sales/refunds", permission: PERMISSIONS.saleRefund },
  { label: "Returned stock", href: "/stock/quarantine", permission: PERMISSIONS.saleRefund },
  { label: "Staff", href: "/staff", permission: PERMISSIONS.userManage },
  { label: "Daily report", href: "/sales/daily-report", permission: PERMISSIONS.reportViewBranch },
  { label: "Void approvals", href: "/sales/voids", permission: PERMISSIONS.saleVoid },
  { label: "Stock", href: "/stock" },
  { label: "Dashboard", href: "/dashboard" },
] as const satisfies readonly NavigationItem[];
