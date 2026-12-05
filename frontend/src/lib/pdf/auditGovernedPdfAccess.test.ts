import {
  canIssueAuditFinalPdf,
  canSendAuditEmail,
  resolveAuditPdfAccess,
} from "./auditGovernedPdfAccess";

const notEmitted = {
  hasFinalPdf: false,
  availability: "not_emitted" as const,
  url: null,
  message: null,
};

describe("resolveAuditPdfAccess", () => {
  it("returns the stored artifact when the final PDF is available", () => {
    expect(
      resolveAuditPdfAccess(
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

  it("blocks a final PDF without a usable signed URL", () => {
    expect(
      resolveAuditPdfAccess(
        {
          hasFinalPdf: true,
          availability: "registered_without_signed_url",
          url: null,
          message: "A URL segura não está disponível.",
        },
        true,
        true,
      ),
    ).toEqual({
      kind: "unavailable",
      message: "A URL segura não está disponível.",
    });
  });

  it("blocks inconsistent stored-file metadata without local fallback", () => {
    expect(resolveAuditPdfAccess(notEmitted, true, true)).toMatchObject({
      kind: "unavailable",
    });
  });

  it("allows a watermarked preview only when explicitly requested for an unissued PDF", () => {
    expect(resolveAuditPdfAccess(notEmitted, false)).toMatchObject({
      kind: "unavailable",
    });
    expect(resolveAuditPdfAccess(notEmitted, false, true)).toEqual({
      kind: "not_emitted",
    });
  });

  it("does not treat any other unavailable state as a draft preview", () => {
    expect(
      resolveAuditPdfAccess(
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

  it("allows explicit issuance only when no stored or emitted final exists", () => {
    expect(canIssueAuditFinalPdf(notEmitted, false)).toBe(true);
    expect(
      canIssueAuditFinalPdf(
        {
          ...notEmitted,
          hasFinalPdf: true,
          availability: "registered_without_signed_url",
        },
        false,
      ),
    ).toBe(false);
    expect(canIssueAuditFinalPdf(notEmitted, true)).toBe(false);
  });
});

describe("canSendAuditEmail", () => {
  it("allows server-side delivery of a stored final PDF without a signed URL", () => {
    expect(
      canSendAuditEmail(
        {
          hasFinalPdf: true,
          availability: "registered_without_signed_url",
          url: null,
          message: "A URL segura não está disponível.",
        },
      ),
    ).toBe(true);
  });

  it("rejects email when the final PDF has not been emitted", () => {
    expect(canSendAuditEmail(notEmitted)).toBe(false);
  });

  it("rejects email when the access endpoint reports no final PDF", () => {
    expect(
      canSendAuditEmail(
        {
          hasFinalPdf: false,
          availability: "registered_without_signed_url",
          url: null,
          message: null,
        },
      ),
    ).toBe(false);
  });
});
