import type { AuditPdfAccessResponse } from "@/services/auditsService";

type AuditPdfAccess = Pick<
  AuditPdfAccessResponse,
  "hasFinalPdf" | "availability" | "url" | "message"
>;

export type AuditPdfAccessResolution =
  | { kind: "stored"; url: string }
  | { kind: "unavailable"; message: string }
  | { kind: "not_emitted" };

type AuditPdfAccessWithoutPreview = Exclude<
  AuditPdfAccessResolution,
  { kind: "not_emitted" }
>;

export function resolveAuditPdfAccess(
  access: AuditPdfAccess,
  hasStoredFileKey: boolean,
  allowDraftPreview?: false,
): AuditPdfAccessWithoutPreview;
export function resolveAuditPdfAccess(
  access: AuditPdfAccess,
  hasStoredFileKey: boolean,
  allowDraftPreview: true,
): AuditPdfAccessResolution;
export function resolveAuditPdfAccess(
  access: AuditPdfAccess,
  hasStoredFileKey: boolean,
  allowDraftPreview: boolean,
): AuditPdfAccessResolution;
export function resolveAuditPdfAccess(
  access: AuditPdfAccess,
  hasStoredFileKey: boolean,
  allowDraftPreview = false,
): AuditPdfAccessResolution {
  if (access.hasFinalPdf || hasStoredFileKey) {
    if (
      access.hasFinalPdf &&
      access.availability === "ready" &&
      access.url
    ) {
      return { kind: "stored", url: access.url };
    }

    return {
      kind: "unavailable",
      message:
        access.message ||
        "O PDF final governado está indisponível; nenhuma cópia local foi gerada.",
    };
  }

  if (allowDraftPreview && access.availability === "not_emitted") {
    return { kind: "not_emitted" };
  }

  return {
    kind: "unavailable",
    message:
      access.message ||
      "Esta auditoria não possui um PDF final governado disponível.",
  };
}

export function canIssueAuditFinalPdf(
  access: AuditPdfAccess,
  hasStoredFileKey: boolean,
): boolean {
  return (
    !hasStoredFileKey &&
    !access.hasFinalPdf &&
    access.availability === "not_emitted"
  );
}

export function canSendAuditEmail(access: AuditPdfAccess): boolean {
  return access.hasFinalPdf;
}
