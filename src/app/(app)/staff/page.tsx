import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { InviteStaffForm } from "@/features/staff/InviteStaffForm";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import { PERMISSIONS } from "@/server/data/permissions";
import { can, requireBranch } from "@/server/data/scope";

async function SignedInStaff() {
  await connection();

  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const scope = await loadScope(
    session.user.id,
    session.user.organizationId,
  );
  const branchId = [...scope.branches.keys()].find((id) =>
    can(scope, id, PERMISSIONS.userManage),
  );

  if (!branchId) {
    return (
      <p className="text-sm text-stone-600">
        Only the owner can manage staff.
      </p>
    );
  }

  await requireBranch(scope, branchId, PERMISSIONS.userManage);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Staff</h1>
        <p className="text-sm text-stone-600">
          Invite a cashier or another owner to this branch, or send a fresh
          link to a staff member who needs to set or reset their password.
        </p>
      </div>
      <InviteStaffForm branchId={branchId} />
    </div>
  );
}

export default function StaffPage() {
  return (
    <main className="w-full">
      <Suspense fallback={<p>Loading staff…</p>}>
        <SignedInStaff />
      </Suspense>
    </main>
  );
}
