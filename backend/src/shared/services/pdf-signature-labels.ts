/**
 * Rótulos unificados de tipo de assinatura no servidor (espelho exato de
 * `frontend/src/lib/pdf-system/signaturePresentation.ts` — item 2.4).
 * A paridade entre navegador e servidor é validada por
 * `signature-labels.parity.spec.ts`.
 */
export const SERVER_SIGNATURE_TYPE_LABELS: Record<string, string> = {
  hmac: 'Assinatura eletrônica por PIN',
  drawn: 'Assinatura desenhada',
  draw: 'Assinatura desenhada',
  upload: 'Assinatura anexada',
  acknowledgement: 'Aceite eletrônico',
  simple: 'Aceite eletrônico',
  facial: 'Registro facial',
  digital: 'Assinatura eletrônica',
  cpf_pin: 'Assinatura eletrônica',
};

const DEFAULT_SERVER_SIGNATURE_TYPE_LABEL = 'Assinatura eletrônica';

export function resolveServerSignatureTypeLabel(type?: string | null): string {
  const key = String(type || '')
    .trim()
    .toLowerCase();
  return (
    SERVER_SIGNATURE_TYPE_LABELS[key] ?? DEFAULT_SERVER_SIGNATURE_TYPE_LABEL
  );
}

export function isLgpdErasedPersonName(value?: string | null): boolean {
  const normalized = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  return (
    normalized.includes('titular excluido (lgpd)') ||
    normalized.includes('[lgpd')
  );
}

const INLINE_IMAGE_DATA_URI_PATTERN =
  /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=\s]+$/i;

export function extractSafeInlineSignatureImageDataUri(
  value?: string | null,
): string | null {
  const trimmed = String(value ?? '').trim();
  if (!trimmed || !INLINE_IMAGE_DATA_URI_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}
