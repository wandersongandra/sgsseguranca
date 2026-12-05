import { classifyApiRequestTarget } from './api-request-target';
import { safeExternalArtifactUrl } from './safe-external-url';

export async function fetchStorageArtifact(
  rawUrl: string,
): Promise<{ blob: Blob; contentDisposition: string | null }> {
  const url = safeExternalArtifactUrl(rawUrl);
  if (!url || classifyApiRequestTarget(url, process.env.NEXT_PUBLIC_API_URL || '') !== 'storage') {
    throw new Error('Destino de armazenamento não permitido.');
  }

  const response = await fetch(url, {
    method: 'GET',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
  });
  if (!response.ok) {
    throw new Error(`Falha ao baixar arquivo do armazenamento (${response.status}).`);
  }

  return {
    blob: await response.blob(),
    contentDisposition: response.headers.get('content-disposition'),
  };
}
