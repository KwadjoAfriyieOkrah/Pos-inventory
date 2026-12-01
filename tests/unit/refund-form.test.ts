import { describe, expect, it } from "vitest";
import { parseRefundForm } from "../../src/features/sales/refund-form";

const saleId = "307f5c2c-bc99-4c1c-bd82-33521acff521";
const branchId = "76e69a9d-c862-4e78-8e08-fd9c520c99a3";

function formData(reason: string, confirmedAtCounter?: string): FormData {
  const form = new FormData();
  form.set("saleId", saleId);
  form.set("branchId", branchId);
  form.set("reason", reason);
  if (confirmedAtCounter !== undefined) {
    form.set("confirmedAtCounter", confirmedAtCounter);
  }
  return form;
}

describe("parseRefundForm", () => {
  it("sets confirmedAtCounter to false when the checkbox is absent", () => {
    expect(parseRefundForm(formData("returned at counter"))).toEqual({
      ok: true,
      saleId,
      branchId,
      reason: "returned at counter",
      confirmedAtCounter: false,
    });
  });

  it("rejects a four-character reason", () => {
    expect(parseRefundForm(formData("four"))).toEqual({
      ok: false,
      message: "Give a reason of at least 5 characters.",
    });
  });

  it("rejects a 201-character reason", () => {
    expect(parseRefundForm(formData("x".repeat(201)))).toEqual({
      ok: false,
      message: "Keep the reason under 200 characters.",
    });
  });

  it("parses valid refund form fields", () => {
    expect(parseRefundForm(formData("returned at counter", "on"))).toEqual({
      ok: true,
      saleId,
      branchId,
      reason: "returned at counter",
      confirmedAtCounter: true,
    });
  });
});
