import api from "../api";
import { selectedTenantStore } from "../selectedTenantStore";
import { sessionStore } from "../sessionStore";
import { resolveActiveCompanyId } from "../tenant-context";
import { fetchImageAsDataUrl } from "./pdfFile";

/**
 * A logo da empresa mora no storage governado (B2) e o bucket não expõe CORS
 * para fetch no navegador. O endpoint /companies/current/logo entrega a logo
 * como data URL pela própria API, pronta para o jsPDF.
 *
 * Cache em memória por sessão: a logo muda raramente e cada emissão de PDF
 * não deve custar uma chamada extra.
 *
 * O cache é chaveado pela empresa ativa da sessão e é descartado quando a
 * empresa ativa muda ou a sessão termina, para que a logo de uma empresa nunca
 * apareça no documento de outra.
 */
const logoCacheByCompanyId = new Map<string, string | null>();

/**
 * Chave usada quando não há empresa ativa identificável. Nesse caso o tenant
 * da requisição também é indefinido, então não há logo de outra empresa a
 * reaproveitar; a entrada é descartada assim que uma empresa passa a existir.
 */
const NO_ACTIVE_COMPANY_KEY = "";

/**
 * Empresa ativa da sessão: a empresa selecionada pelo ADMIN_GERAL ou, na falta
 * dela, a empresa da sessão (mesma resolução de tenant-context.ts).
 */
function resolveLogoCacheKey(): string {
  return resolveActiveCompanyId() || NO_ACTIVE_COMPANY_KEY;
}

export function clearCompanyLogoCache(): void {
  logoCacheByCompanyId.clear();
}

let observedCompanyKey = resolveLogoCacheKey();

function clearCacheWhenActiveCompanyChanges(): void {
  const currentKey = resolveLogoCacheKey();
  if (currentKey !== observedCompanyKey) {
    observedCompanyKey = currentKey;
    clearCompanyLogoCache();
  }
}

// Troca de empresa (seletor de tenant do ADMIN_GERAL e formulários) e limpeza
// do tenant selecionado.
selectedTenantStore.subscribe(clearCacheWhenActiveCompanyChanges);
// Logout, expiração de sessão e login (a sessão é limpa ou regravada).
sessionStore.subscribe(clearCacheWhenActiveCompanyChanges);

export async function resolveCompanyLogoDataUrl(
  company?: { logo_url?: string | null } | null,
): Promise<string | null> {
  // Compatibilidade: se o documento já trouxe uma logo utilizável
  // (data URL legada ou URL http acessível), usa direto.
  if (company?.logo_url) {
    const fromUrl = await fetchImageAsDataUrl(company.logo_url);
    if (fromUrl) return fromUrl;
  }

  // Mudanças de empresa feitas antes deste módulo ser carregado (os geradores
  // de PDF são importados sob demanda) não dispararam os listeners acima.
  clearCacheWhenActiveCompanyChanges();

  const cacheKey = resolveLogoCacheKey();
  if (logoCacheByCompanyId.has(cacheKey)) {
    return logoCacheByCompanyId.get(cacheKey) ?? null;
  }

  try {
    const { data } = await api.get<{ logo_data_url?: string | null }>(
      "/companies/current/logo",
    );
    const value =
      typeof data?.logo_data_url === "string" && data.logo_data_url
        ? data.logo_data_url
        : null;
    // A empresa mudou enquanto a requisição estava em voo: a resposta pertence
    // a outro tenant e não pode ser guardada nem devolvida para o atual.
    if (resolveLogoCacheKey() !== cacheKey) {
      return null;
    }
    logoCacheByCompanyId.set(cacheKey, value);
    return value;
  } catch {
    // Falha de rede/permissão não pode impedir a emissão do PDF —
    // não cacheia para tentar de novo na próxima emissão.
    return null;
  }
}
