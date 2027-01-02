import { toast } from 'sonner';
import api, { TIMEOUT_EXPORT } from './api';
import { extractApiErrorMessage } from './error-handler';

export async function fetchExcelBlob(url: string): Promise<Blob> {
  const response = await api.get(url, { responseType: 'blob', timeout: TIMEOUT_EXPORT });
  return response.data as Blob;
}

export function downloadExcelBlob(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(href);
}

/** Baixa a planilha; se não der, mostra o motivo que o servidor informou. */
export async function downloadExcel(url: string, filename: string): Promise<void> {
  try {
    downloadExcelBlob(await fetchExcelBlob(url), filename);
  } catch (error) {
    toast.error(
      await extractApiErrorMessage(error, 'Não foi possível baixar a planilha.'),
    );
  }
}
