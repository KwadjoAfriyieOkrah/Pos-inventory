import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { parseInviteOwnerArgs } = await import("../../scripts/invite-owner");

const branchId = "1c2c0f0e-6a1e-4c3a-9f6a-8b5f9d2f6a10";

describe("invite:owner arguments", () => {
  it("normalizes the email and trims the name", () => {
    const parsed = parseInviteOwnerArgs([
      "--branch-id",
      branchId,
      "--email",
      "  Owner@Example.COM ",
      "--name",
      "  Ama Owner  ",
    ]);

    expect(parsed).toEqual({
      branchId,
      email: "owner@example.com",
      fullName: "Ama Owner",
    });
  });

  it("refuses missing or invalid arguments", () => {
    expect(() => parseInviteOwnerArgs([])).toThrow(/Usage: npm run invite:owner/);
    expect(() =>
      parseInviteOwnerArgs([
        "--branch-id",
        "not-a-uuid",
        "--email",
        "owner@example.com",
        "--name",
        "Ama Owner",
      ]),
    ).toThrow(/Usage: npm run invite:owner/);
    expect(() =>
      parseInviteOwnerArgs([
        "--branch-id",
        branchId,
        "--email",
        "not-an-email",
        "--name",
        "Ama Owner",
      ]),
    ).toThrow(/Usage: npm run invite:owner/);
  });
});
