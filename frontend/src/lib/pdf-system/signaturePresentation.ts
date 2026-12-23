import type { Signature } from "@/services/signaturesService";
import { sanitize } from "./core/format";

/**
 * Rótulos unificados de tipo de assinatura (navegador e servidor — item 2.4).
 * Nunca retorna o tipo cru e nunca usa "Assinatura digital" (reservado a ICP-Brasil).
 */
export const SIGNATURE_TYPE_LABELS: Record<string, string> = {
  hmac: "Assinatura eletrônica por PIN",
  drawn: "Assinatura desenhada",
  draw: "Assinatura desenhada",
  upload: "Assinatura anexada",
  acknowledgement: "Aceite eletrônico",
  simple: "Aceite eletrônico",
  facial: "Registro facial",
  digital: "Assinatura eletrônica",
  cpf_pin: "Assinatura eletrônica",
};

const DEFAULT_SIGNATURE_TYPE_LABEL = "Assinatura eletrônica";

export function resolveSignatureTypeLabel(type?: string | null): string {
  const key = String(type || "")
    .trim()
    .toLowerCase();
  return SIGNATURE_TYPE_LABELS[key] ?? DEFAULT_SIGNATURE_TYPE_LABEL;
}

export function resolveSignatureSignerName(signature: Signature): string {
  return sanitize(signature.user?.nome || "Signatário");
}

export function resolveSignatureSignerRole(signature: Signature): string {
  const role = String(signature.user?.funcao || "").trim();
  return role ? sanitize(role) : "";
}
