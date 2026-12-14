import {
  canIssueCatFinalPdf,
  canPreviewCatPdf,
  resolveCatPdfAccess,
} from "./catGovernedPdfAccess";

const notEmitted = {
  hasFinalPdf: false,
  availability: "not_emitted" as const,
  url: null,
  message: null,
};

describe("resolveCatPdfAccess", () => {
  it("returns only the stored artifact when the final PDF is ready", () => {
    expect(
      resolveCatPdfAccess(
        {
          hasFinalPdf: true,
          availability: "ready",
          url: "/storage/download/one-time-token",
          message: null,
        },
        true,
      ),
    ).toEqual({ kind: "stored", url: "/storage/download/one-time-token" });
  });

  it("fails closed when a final CAT has no artifact or signed URL", () => {
    expect(resolveCatPdfAccess(notEmitted, false)).toEqual({
      kind: "unavailable",
      message: "Esta CAT não possui um PDF final governado disponível.",
    });
  });

  it("fails closed when a stored key has no governed access", () => {
    expect(resolveCatPdfAccess(notEmitted, true)).toMatchObject({
      kind: "unavailable",
    });
  });

  it("allows a draft preview only when no final was emitted", () => {
    expect(resolveCatPdfAccess(notEmitted, false, true)).toEqual({
      kind: "not_emitted",
    });
    expect(canPreviewCatPdf("aberta")).toBe(true);
    expect(canPreviewCatPdf("investigacao")).toBe(true);
    expect(
      resolveCatPdfAccess(
        {
          hasFinalPdf: false,
          availability: "registered_without_signed_url",
          url: null,
          message: null,
        },
        false,
        true,
      ),
    ).toMatchObject({ kind: "unavailable" });
  });

  it("does not allow local preview for a closed CAT", () => {
    expect(canPreviewCatPdf("fechada")).toBe(false);
    expect(
      resolveCatPdfAccess(notEmitted, false, canPreviewCatPdf("fechada")),
    ).toMatchObject({ kind: "unavailable" });
  });

  it("allows final issuance only when no stored or emitted final exists", () => {
    expect(canIssueCatFinalPdf(notEmitted, false)).toBe(true);
    expect(
      canIssueCatFinalPdf(
        {
          hasFinalPdf: true,
          availability: "registered_without_signed_url",
          url: null,
          message: null,
        },
        false,
      ),
    ).toBe(false);
    expect(canIssueCatFinalPdf(notEmitted, true)).toBe(false);
  });
});
