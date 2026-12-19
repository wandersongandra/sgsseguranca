import api from "../api";
import { clearAuthenticatedSession } from "../auth-session-state";
import { selectedTenantStore } from "../selectedTenantStore";
import { sessionStore } from "../sessionStore";
import {
  clearCompanyLogoCache,
  resolveCompanyLogoDataUrl,
} from "./companyLogo";

jest.mock("../api", () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

jest.mock("../browser-sensitive-storage", () => ({
  clearSensitiveBrowserStorage: jest.fn(async () => undefined),
}));

const apiGetMock = api.get as jest.Mock;

// Logos sintéticas (1x1) — nenhum dado real.
const LOGO_A = "data:image/png;base64,TE9HTy1FTVBSRVNB";
const LOGO_B = "data:image/png;base64,TE9HTy1FTVBSRVNC";

const COMPANY_A = { companyId: "company-a", companyName: "Empresa A" };
const COMPANY_B = { companyId: "company-b", companyName: "Empresa B" };

function logoResponse(value: string | null) {
  return { data: { logo_data_url: value } };
}

async function selectCompany(company: { companyId: string; companyName: string }) {
  await selectedTenantStore.set(company);
}

describe("companyLogo — isolamento do cache por empresa", () => {
  beforeEach(async () => {
    clearCompanyLogoCache();
    sessionStore.clear();
    selectedTenantStore.clear();
    sessionStorage.clear();
    apiGetMock.mockReset();
  });

  it("troca empresa A -> B: devolve a logo da empresa B, nunca a da A", async () => {
    await selectCompany(COMPANY_A);
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_A));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_A);

    await selectCompany(COMPANY_B);
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_B));
    const logoForB = await resolveCompanyLogoDataUrl();

    expect(logoForB).not.toBe(LOGO_A);
    expect(logoForB).toBe(LOGO_B);
    expect(apiGetMock).toHaveBeenCalledTimes(2);
    expect(apiGetMock).toHaveBeenCalledWith("/companies/current/logo");
  });

  it("usuário de empresa única: logout e login em outra empresa não reaproveita a logo anterior", async () => {
    sessionStore.set({ userId: "user-a", companyId: COMPANY_A.companyId });
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_A));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_A);

    await clearAuthenticatedSession();

    sessionStore.set({ userId: "user-b", companyId: COMPANY_B.companyId });
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_B));
    const logoForB = await resolveCompanyLogoDataUrl();

    expect(logoForB).not.toBe(LOGO_A);
    expect(logoForB).toBe(LOGO_B);
  });

  it("chamadas repetidas para a mesma empresa usam o cache (sem nova chamada de rede)", async () => {
    await selectCompany(COMPANY_A);
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_A));

    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_A);
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_A);
    await expect(resolveCompanyLogoDataUrl(null)).resolves.toBe(LOGO_A);

    expect(apiGetMock).toHaveBeenCalledTimes(1);
  });

  it("limpa o cache na troca de empresa: voltar para A busca a logo de A novamente", async () => {
    await selectCompany(COMPANY_A);
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_A));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_A);

    await selectCompany(COMPANY_B);
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_B));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_B);

    await selectCompany(COMPANY_A);
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_A));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_A);

    expect(apiGetMock).toHaveBeenCalledTimes(3);
  });

  it("limpa o cache no logout: a mesma empresa após novo login busca a logo novamente", async () => {
    await selectCompany(COMPANY_A);
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_A));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_A);

    await clearAuthenticatedSession();

    await selectCompany(COMPANY_A);
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_A));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_A);

    expect(apiGetMock).toHaveBeenCalledTimes(2);
  });

  it("clearCompanyLogoCache() explícito descarta todas as logos em cache", async () => {
    await selectCompany(COMPANY_A);
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_A));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_A);

    clearCompanyLogoCache();

    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_A));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_A);
    expect(apiGetMock).toHaveBeenCalledTimes(2);
  });

  it("empresa B sem logo não herda a logo da empresa A", async () => {
    await selectCompany(COMPANY_A);
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_A));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_A);

    await selectCompany(COMPANY_B);
    apiGetMock.mockResolvedValueOnce(logoResponse(null));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBeNull();
    // Ausência de logo também fica em cache para a própria empresa B.
    await expect(resolveCompanyLogoDataUrl()).resolves.toBeNull();
    expect(apiGetMock).toHaveBeenCalledTimes(2);
  });

  it("falha ao buscar a logo da empresa B não devolve a logo da empresa A nem fica em cache", async () => {
    await selectCompany(COMPANY_A);
    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_A));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_A);

    await selectCompany(COMPANY_B);
    apiGetMock.mockRejectedValueOnce(new Error("network"));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBeNull();

    apiGetMock.mockResolvedValueOnce(logoResponse(LOGO_B));
    await expect(resolveCompanyLogoDataUrl()).resolves.toBe(LOGO_B);
  });

  it("logo legada do próprio documento continua tendo precedência", async () => {
    await selectCompany(COMPANY_B);
    await expect(
      resolveCompanyLogoDataUrl({ logo_url: LOGO_B }),
    ).resolves.toBe(LOGO_B);
    expect(apiGetMock).not.toHaveBeenCalled();
  });
});
