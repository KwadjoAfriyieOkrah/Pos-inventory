import { Suspense } from "react";
import { connection } from "next/server";
import { AcceptInvitationForm } from "@/features/staff/AcceptInvitationForm";
import { getStaffInvitation } from "@/server/auth/staff-invitations";

const invitationMessages = {
  not_found: "This invitation link is invalid.",
  expired:
    "This invitation has expired. Ask the owner to send another invitation.",
  used: "This invitation has already been used.",
} as const;

async function AcceptInvitationContent({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  await connection();
  const { token } = await params;
  const invitation = await getStaffInvitation(token);

  return (
    <>
      <h1 className="text-2xl font-semibold">Accept staff invitation</h1>
      {invitation.status !== "valid" ? (
        <p className="text-sm text-rose-700" role="alert">
          {invitationMessages[invitation.status]}
        </p>
      ) : (
        <>
          <p className="text-sm text-stone-600">
            Set a password for {invitation.email}.
          </p>
          <AcceptInvitationForm token={token} />
        </>
      )}
    </>
  );
}

export default function AcceptInvitationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-12">
      <section className="w-full max-w-md space-y-6">
        <Suspense fallback={<p>Loading invitation…</p>}>
          <AcceptInvitationContent params={params} />
        </Suspense>
      </section>
    </main>
  );
}
