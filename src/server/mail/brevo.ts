import "server-only";

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

export interface MailSender {
  send(message: MailMessage): Promise<void>;
}

export class BrevoConfigurationError extends Error {
  constructor(missing: string[]) {
    super(`Brevo email configuration is missing: ${missing.join(", ")}.`);
    this.name = "BrevoConfigurationError";
  }
}

export class BrevoDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrevoDeliveryError";
  }
}

export class FakeMailSender implements MailSender {
  readonly messages: MailMessage[] = [];

  async send(message: MailMessage): Promise<void> {
    this.messages.push({ ...message });
  }

  clear(): void {
    this.messages.length = 0;
  }
}

export class BrevoMailSender implements MailSender {
  async send({ to, subject, text, html }: MailMessage): Promise<void> {
    const apiKey = process.env.BREVO_API_KEY?.trim();
    const senderEmail = process.env.BREVO_SENDER_EMAIL?.trim();
    const senderName = process.env.BREVO_SENDER_NAME?.trim();
    const missing = [
      !apiKey ? "BREVO_API_KEY" : null,
      !senderEmail ? "BREVO_SENDER_EMAIL" : null,
      !senderName ? "BREVO_SENDER_NAME" : null,
    ].filter((value): value is string => value !== null);

    if (!apiKey || !senderEmail || !senderName) {
      throw new BrevoConfigurationError(missing);
    }

    let response: Response;
    try {
      response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          accept: "application/json",
          "api-key": apiKey,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          sender: { email: senderEmail, name: senderName },
          to: [{ email: to }],
          subject,
          textContent: text,
          htmlContent: html,
        }),
      });
    } catch {
      throw new BrevoDeliveryError("Brevo email delivery failed.");
    }

    if (!response.ok) {
      throw new BrevoDeliveryError(
        `Brevo email delivery failed with HTTP ${response.status}.`,
      );
    }
  }
}

export const fakeMailSender = new FakeMailSender();

function chooseMailSender(): MailSender {
  const isTestRun =
    process.env.NODE_ENV === "test" || process.env.VITEST === "true";

  if (!isTestRun && process.env.BREVO_API_KEY) {
    return new BrevoMailSender();
  }

  return fakeMailSender;
}

export const mailSender = chooseMailSender();
