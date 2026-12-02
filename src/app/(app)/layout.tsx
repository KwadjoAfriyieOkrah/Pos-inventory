import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { AppShell } from "@/features/shell/AppShell";
import { SignOutButton } from "@/features/shell/SignOutButton";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import {
  requireActiveTerminalSession,
  TerminalSessionRevokedError,
} from "@/server/auth/terminal";

async function SignedInShell({ children }: { children: ReactNode }) {
  await connection();

  const session = await auth();

  if (!session?.user) {
    redirect("/login");
  }

  if (typeof session.user.email !== "string") {
    throw new Error("Authenticated session is missing the user's email.");
  }

  try {
    await requireActiveTerminalSession(session.user.terminalId);
  } catch (error) {
    if (error instanceof TerminalSessionRevokedError) {
      redirect("/login?reason=terminal_revoked");
    }
    throw error;
  }

  const scope = await loadScope(
    session.user.id,
    session.user.organizationId,
  );
  const permissions = [
    ...new Set([...scope.branches.values()].flatMap((branch) => [...branch])),
  ];

  return (
    <AppShell
      email={session.user.email}
      permissions={permissions}
      signOutButton={<SignOutButton />}
    >
      {children}
    </AppShell>
  );
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#f6f6f1]" aria-label="Loading session" />
      }
    >
      <SignedInShell>{children}</SignedInShell>
    </Suspense>
  );
}
