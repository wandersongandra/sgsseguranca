import api from "../api";

export type PdfValidationContext = {
  documentCode: string | null;
  token: string | null;
};

const EMPTY: PdfValidationContext = { documentCode: null, token: null };

/**
 * Busca o contexto de validação pública (código documental + token de grant)
 * do backend antes de gerar o PDF. O código retornado é o canônico (o mesmo
 * gravado no document_registry na emissão), e o token permite que o QR do
 * documento valide no portal público (/public/documents/validate).
 *
 * Rascunhos nunca solicitam token ao backend (item 2.7): o QR de verificação
 * só é gerado na emissão oficial.
 */
export async function resolveValidationContext(
  modulePath: string,
  id: string | undefined | null,
  options?: { isDraft?: boolean },
): Promise<PdfValidationContext> {
  if (!id || options?.isDraft) return EMPTY;

  try {
    const { data } = await api.get<{
      documentCode?: string | null;
      token?: string | null;
    }>(`/${modulePath}/${id}/validation-context`);

    return {
      documentCode:
        typeof data?.documentCode === "string" && data.documentCode
          ? data.documentCode
          : null,
      token: typeof data?.token === "string" && data.token ? data.token : null,
    };
  } catch {
    return EMPTY;
  }
}
