import type { GovernedPdfAccessResponse } from "@/lib/api/generated/governed-contracts.client";
import type { CatStatus } from "@/services/catsService";

type CatPdfAccess = Pick<
  GovernedPdfAccessResponse,
  "hasFinalPdf" | "availability" | "url" | "message"
>;

export type CatPdfAccessResolution =
  | { kind: "stored"; url: string }
  | { kind: "unavailable"; message: string }
  | { kind: "not_emitted" };

type CatPdfAccessWithoutPreview = Exclude<
  CatPdfAccessResolution,
  { kind: "not_emitted" }
>;

export function resolveCatPdfAccess(
  access: CatPdfAccess,
  hasStoredFileKey: boolean,
  allowDraftPreview?: false,
): CatPdfAccessWithoutPreview;
export function resolveCatPdfAccess(
  access: CatPdfAccess,
  hasStoredFileKey: boolean,
  allowDraftPreview: true,
): CatPdfAccessResolution;
export function resolveCatPdfAccess(
  access: CatPdfAccess,
  hasStoredFileKey: boolean,
  allowDraftPreview: boolean,
): CatPdfAccessResolution;
export function resolveCatPdfAccess(
  access: CatPdfAccess,
  hasStoredFileKey: boolean,
  allowDraftPreview = false,
): CatPdfAccessResolution {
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
      "Esta CAT não possui um PDF final governado disponível.",
  };
}

export function canPreviewCatPdf(status: CatStatus): boolean {
  return status === "aberta" || status === "investigacao";
}

export function canIssueCatFinalPdf(
  access: CatPdfAccess,
  hasStoredFileKey: boolean,
): boolean {
  return (
    !hasStoredFileKey &&
    !access.hasFinalPdf &&
    access.availability === "not_emitted"
  );
}
