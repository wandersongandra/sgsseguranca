import type { RdoPdfAccessResponse } from "@/services/rdosService";

type RdoPdfAccessState = Pick<
  RdoPdfAccessResponse,
  "availability" | "fileKey" | "hasFinalPdf" | "url"
>;

export function hasStoredRdoFinalPdf(access: RdoPdfAccessState): boolean {
  return access.hasFinalPdf && Boolean(access.fileKey);
}

export function canIssueInitialRdoFinalPdf(
  status: string,
  entityFileKey: string | null | undefined,
  access: RdoPdfAccessState,
): boolean {
  return (
    status === "aprovado" &&
    !entityFileKey &&
    !access.hasFinalPdf &&
    access.availability === "not_emitted" &&
    !access.fileKey &&
    !access.url
  );
}

export function resolveRdoPrintDisposition(
  status: string,
  entityFileKey: string | null | undefined,
  access: RdoPdfAccessState,
): "stored-final" | "watermarked-preview" | "blocked" {
  if (hasStoredRdoFinalPdf(access)) return "stored-final";
  if (
    status === "aprovado" ||
    entityFileKey ||
    access.hasFinalPdf ||
    access.availability !== "not_emitted" ||
    access.fileKey ||
    access.url
  ) {
    return "blocked";
  }
  return status === "rascunho" || status === "enviado"
    ? "watermarked-preview"
    : "blocked";
}
