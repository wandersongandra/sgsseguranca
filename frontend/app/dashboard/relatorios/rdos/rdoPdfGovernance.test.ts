import {
  canIssueInitialRdoFinalPdf,
  hasStoredRdoFinalPdf,
  resolveRdoPrintDisposition,
} from "./rdoPdfGovernance";

const notEmitted = {
  availability: "not_emitted",
  fileKey: null,
  hasFinalPdf: false,
  url: null,
} as const;

const storedFinalWithoutUrl = {
  availability: "registered_without_signed_url",
  fileKey: "companies/company-a/rdos/rdo-a/final.pdf",
  hasFinalPdf: true,
  url: null,
} as const;

describe("RDO governed PDF policy", () => {
  it("allows first final issuance only for an approved RDO with an explicit not-emitted response", () => {
    expect(
      canIssueInitialRdoFinalPdf("aprovado", null, notEmitted),
    ).toBe(true);
    expect(
      canIssueInitialRdoFinalPdf("enviado", null, notEmitted),
    ).toBe(false);
    expect(
      canIssueInitialRdoFinalPdf("aprovado", "entity-key", notEmitted),
    ).toBe(false);
    expect(
      canIssueInitialRdoFinalPdf("aprovado", null, {
        ...notEmitted,
        fileKey: "unexpected-key",
      }),
    ).toBe(false);
  });

  it("uses a stored final artifact even when its signed URL is unavailable", () => {
    expect(hasStoredRdoFinalPdf(storedFinalWithoutUrl)).toBe(true);
    expect(
      resolveRdoPrintDisposition("aprovado", null, storedFinalWithoutUrl),
    ).toBe("stored-final");
  });

  it("blocks printing an approved RDO whose final artifact is missing", () => {
    expect(
      resolveRdoPrintDisposition("aprovado", null, notEmitted),
    ).toBe("blocked");
  });

  it("blocks local PDF rendering for a canceled RDO", () => {
    expect(
      resolveRdoPrintDisposition("cancelado", null, notEmitted),
    ).toBe("blocked");
  });

  it("allows only a watermarked local preview when a non-approved RDO has no final artifact", () => {
    expect(
      resolveRdoPrintDisposition("enviado", null, notEmitted),
    ).toBe("watermarked-preview");
  });

  it("blocks inconsistent final metadata instead of rendering a replacement", () => {
    expect(
      resolveRdoPrintDisposition("enviado", null, {
        ...storedFinalWithoutUrl,
        fileKey: null,
      }),
    ).toBe("blocked");
  });
});
