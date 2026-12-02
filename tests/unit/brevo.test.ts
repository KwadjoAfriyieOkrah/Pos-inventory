import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  BrevoConfigurationError,
  BrevoMailSender,
  fakeMailSender,
  mailSender,
} from "../../src/server/mail/brevo";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("BrevoMailSender", () => {
  it("posts the Brevo request body and headers using a stubbed fetch", async () => {
    const fetchStub = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchStub);
    vi.stubEnv("BREVO_API_KEY", "unit-test-key");
    vi.stubEnv("BREVO_SENDER_EMAIL", "sender@example.invalid");
    vi.stubEnv("BREVO_SENDER_NAME", "Pharmacy POS");

    await new BrevoMailSender().send({
      to: "staff@example.invalid",
      subject: "Invitation",
      text: "Accept this invitation",
      html: "<p>Accept this invitation</p>",
    });

    expect(fetchStub).toHaveBeenCalledWith(
      "https://api.brevo.com/v3/smtp/email",
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "api-key": "unit-test-key",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          sender: {
            email: "sender@example.invalid",
            name: "Pharmacy POS",
          },
          to: [{ email: "staff@example.invalid" }],
          subject: "Invitation",
          textContent: "Accept this invitation",
          htmlContent: "<p>Accept this invitation</p>",
        }),
      },
    );
  });

  it("fails clearly when sender configuration is missing", async () => {
    vi.stubEnv("BREVO_API_KEY", "");
    vi.stubEnv("BREVO_SENDER_EMAIL", "");
    vi.stubEnv("BREVO_SENDER_NAME", "");

    await expect(
      new BrevoMailSender().send({
        to: "staff@example.invalid",
        subject: "Invitation",
        text: "Accept this invitation",
        html: "<p>Accept this invitation</p>",
      }),
    ).rejects.toThrow(BrevoConfigurationError);
  });

  it("selects the in-memory fake sender during tests", () => {
    expect(mailSender).toBe(fakeMailSender);
  });
});
