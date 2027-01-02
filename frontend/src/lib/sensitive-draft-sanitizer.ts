/**
 * Compara palavra por palavra do nome do campo (`imageDataUrl` é image, data e
 * url). Procurar o trecho solto apagava `pergunta`, `carga_horaria`,
 * `contato_emergencia` e `reason`, que só contêm "rg" ou "aso".
 */
const SENSITIVE_DRAFT_KEY_PATTERN =
  /(?:^|_)(?:authorization|headers?|cookies?|csrf|cpf|rg|e?mails?|telefones?|phones?|documentos?|documents?|assinaturas?|signatures?|photos?|fotos?|images?|imagem|imagens|attachments?|anexos?|arquivos?|files?|filename|filekey|base64|dataurl|saude|medical|exames?|asos?|tokens?|passwords?|senhas?|pdfs?|urls?|private|presigned)(?:_|$)/;

/**
 * "Evidência observada" é texto que a pessoa escreveu e fica. O arquivo de
 * evidência, com foto, local e hash, não.
 */
const EVIDENCE_KEY_PATTERN = /(?:^|_)(?:evidences?|evidencias?)(?:_|$)/;

const isSensitiveDraftField = (key: string, value: unknown) => {
  // Sim ou não não identifica ninguém: `exige_foto_quando_nc` fica.
  if (typeof value === "boolean") return false;
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  return (
    SENSITIVE_DRAFT_KEY_PATTERN.test(words) ||
    (EVIDENCE_KEY_PATTERN.test(words) && typeof value !== "string")
  );
};

const CPF_PATTERN = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/;
const DATA_URL_PATTERN = /^data:/i;
const SIGNED_OR_PRIVATE_URL_PATTERN =
  /(X-Amz-Signature|X-Amz-Credential|Signature=|Expires=|r2\.cloudflarestorage\.com|storage\.local|\/storage\/download\/)/i;

export const SENSITIVE_LOCAL_DRAFT_TTL_MS = 6 * 60 * 60 * 1000;

function toTimestamp(value?: number | string | null): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

export function getSensitiveDraftExpiresAt(savedAt?: number | string | null) {
  return (toTimestamp(savedAt) ?? Date.now()) + SENSITIVE_LOCAL_DRAFT_TTL_MS;
}

export function isSensitiveDraftExpired(params: {
  savedAt?: number | string | null;
  expiresAt?: number | string | null;
  now?: number;
}) {
  const now = params.now ?? Date.now();
  const expiresAt = toTimestamp(params.expiresAt);
  if (expiresAt !== null) {
    return expiresAt <= now;
  }

  const savedAt = toTimestamp(params.savedAt);
  return savedAt !== null && now - savedAt > SENSITIVE_LOCAL_DRAFT_TTL_MS;
}

export function sanitizeSensitiveDraftValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeSensitiveDraftValue(item));
  }

  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).reduce<
      Record<string, unknown>
    >((acc, [key, item]) => {
      if (isSensitiveDraftField(key, item)) return acc;
      acc[key] = sanitizeSensitiveDraftValue(item);
      return acc;
    }, {});
  }

  if (
    typeof value === "string" &&
    (DATA_URL_PATTERN.test(value) ||
      CPF_PATTERN.test(value) ||
      SIGNED_OR_PRIVATE_URL_PATTERN.test(value))
  ) {
    return "";
  }

  return value;
}
