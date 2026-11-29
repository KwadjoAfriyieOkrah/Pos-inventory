import { describe, expect, it } from "vitest";
import {
  formatPesewas,
  formatSignedPesewas,
} from "../../src/features/sales/format";

describe("formatSignedPesewas", () => {
  it("formats positive amounts the same as formatPesewas", () => {
    expect(formatSignedPesewas(1850)).toBe(formatPesewas(1850));
  });

  it("formats zero the same as formatPesewas", () => {
    expect(formatSignedPesewas(0)).toBe(formatPesewas(0));
  });

  it("prefixes negative amounts with a hyphen-minus", () => {
    expect(formatSignedPesewas(-1850)).toBe(`-${formatPesewas(1850)}`);
  });

  it("rejects non-integer amounts", () => {
    expect(() => formatSignedPesewas(1.5)).toThrow(RangeError);
  });

  it("formatPesewas still rejects negative amounts", () => {
    expect(() => formatPesewas(-1)).toThrow(RangeError);
  });
});
