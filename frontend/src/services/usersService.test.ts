import api from "@/lib/api";
import { clearFetchAllPagesCache, fetchAllPages } from "@/services/pagination";
import {
  usersService,
  UserAccessStatus,
  UserIdentityType,
} from "@/services/usersService";

jest.mock("@/lib/api", () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock("@/services/pagination", () => ({
  fetchAllPages: jest.fn(),
  clearFetchAllPagesCache: jest.fn(),
}));

const mockUser = {
  id: "user-1",
  nome: "Joao Silva",
  email: "joao@example.com",
  cpf: "12345678900",
  role: "TST",
  company_id: "company-1",
  site_id: "site-1",
  profile_id: "profile-1",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

const mockPaginatedResponse = {
  data: [mockUser],
  page: 1,
  limit: 20,
  total: 1,
  lastPage: 1,
};

describe("usersService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("busca usuarios com paginacao padrao", async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: mockPaginatedResponse });

    const result = await usersService.findPaginated();

    expect(api.get).toHaveBeenCalledWith("/users", {
      params: { page: 1, limit: 20 },
      headers: {},
    });
    expect(result).toEqual(mockPaginatedResponse);
  });

  it("exporta os dados do titular enviando o step-up token no header", async () => {
    const payload = { exportedAt: "2026-12-08T00:00:00.000Z", records: [] };
    (api.get as jest.Mock).mockResolvedValue({ data: payload });

    const result = await usersService.exportMyData("step-up-token-1");

    expect(api.get).toHaveBeenCalledWith("/users/me/export", {
      headers: { "x-step-up-token": "step-up-token-1" },
    });
    expect(result).toEqual(payload);
  });

  it("envia companyId no header tenant-scoped e nao como query param", async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: mockPaginatedResponse });

    await usersService.findPaginated({
      page: 2,
      limit: 50,
      search: "Joao",
      companyId: "company-2",
      siteId: "site-2",
    });

    expect(api.get).toHaveBeenCalledWith("/users", {
      params: {
        page: 2,
        limit: 50,
        search: "Joao",
        site_id: "site-2",
      },
      headers: { "x-company-id": "company-2" },
    });
  });

  it("limita paginação ao teto aceito pelo backend", async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: mockPaginatedResponse });

    await usersService.findPaginated({
      page: 1,
      limit: 200,
      companyId: "company-2",
    });

    expect(api.get).toHaveBeenCalledWith("/users", {
      params: {
        page: 1,
        limit: 100,
      },
      headers: { "x-company-id": "company-2" },
    });
  });

  it("carrega usuario com tenant no header quando informado", async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: mockUser });

    await usersService.findOne("user-1", "company-2");

    expect(api.get).toHaveBeenCalledWith("/users/user-1", {
      headers: { "x-company-id": "company-2" },
    });
  });

  it("envia filtros semanticos de identidade e acesso", async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: mockPaginatedResponse });

    await usersService.findPaginated({
      identityType: UserIdentityType.EMPLOYEE_SIGNER,
      accessStatus: UserAccessStatus.NO_LOGIN,
    });

    expect(api.get).toHaveBeenCalledWith("/users", {
      params: {
        page: 1,
        limit: 20,
        identity_type: "employee_signer",
        access_status: "no_login",
      },
      headers: {},
    });
  });

  it("carrega a lista leve inteira, sem mandar tamanho de página", async () => {
    const actual = jest.requireActual<typeof import("@/services/pagination")>(
      "@/services/pagination",
    );
    (fetchAllPages as jest.Mock).mockImplementation(actual.fetchAllPages);
    (api.get as jest.Mock).mockImplementation(
      (_url: string, { params }: { params: { page: number } }) =>
        Promise.resolve({
          data: {
            data: [{ id: `user-${params.page}`, nome: "Ana", company_id: "c" }],
            total: 3000,
            page: params.page,
            limit: 1000,
            lastPage: 3,
          },
        }),
    );

    const result = await usersService.listOptions("company-1", "site-1");

    expect(result.map((person) => person.id)).toEqual([
      "user-1",
      "user-2",
      "user-3",
    ]);
    expect(api.get).toHaveBeenCalledTimes(3);
    expect(api.get).toHaveBeenNthCalledWith(1, "/users/options", {
      params: { page: 1, site_id: "site-1" },
      headers: { "x-company-id": "company-1" },
    });
  });

  it("descarta as listas guardadas quando alguém é cadastrado", async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: mockUser });

    await usersService.create({ nome: "Bruno", company_id: "company-1" });

    expect(clearFetchAllPagesCache).toHaveBeenCalledTimes(1);
  });

  it("cria usuario com tenant no header e sem company_id no payload", async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: mockUser });

    await usersService.create({
      nome: "Bruno",
      cpf: "09878058433",
      company_id: "company-1",
      site_id: "site-1",
      profile_id: "profile-1",
    });

    expect(api.post).toHaveBeenCalledWith(
      "/users",
      {
        nome: "Bruno",
        cpf: "09878058433",
        site_id: "site-1",
        profile_id: "profile-1",
      },
      { headers: { "x-company-id": "company-1" } },
    );
  });

  it("atualiza usuario com tenant no header e sem company_id no payload", async () => {
    (api.patch as jest.Mock).mockResolvedValue({ data: mockUser });

    await usersService.update("user-1", {
      nome: "Bruno Goncalves Soares",
      cpf: "09878058433",
      company_id: "company-1",
      site_id: "site-2",
    });

    expect(api.patch).toHaveBeenCalledWith(
      "/users/user-1",
      {
        nome: "Bruno Goncalves Soares",
        cpf: "09878058433",
        site_id: "site-2",
      },
      { headers: { "x-company-id": "company-1" } },
    );
  });

  it("carrega catálogo de módulos liberáveis", async () => {
    (api.get as jest.Mock).mockResolvedValue({
      data: {
        modules: [
          {
            key: "trainings",
            label: "Treinamentos",
            description: "Libera treinamentos.",
            permissions: ["can_view_trainings", "can_manage_trainings"],
          },
        ],
      },
    });

    const result = await usersService.getModuleAccessOptions();

    expect(api.get).toHaveBeenCalledWith("/users/module-access-options");
    expect(result.modules).toHaveLength(1);
  });

  it("atualiza módulos do usuário com step-up token", async () => {
    (api.patch as jest.Mock).mockResolvedValue({ data: mockUser });

    await usersService.updateModuleAccess(
      "user-1",
      ["trainings", "medical-exams"],
      "step-up-token-abc",
      "company-1",
    );

    expect(api.patch).toHaveBeenCalledWith(
      "/users/user-1/module-access",
      { module_keys: ["trainings", "medical-exams"] },
      {
        headers: {
          "x-step-up-token": "step-up-token-abc",
          "x-company-id": "company-1",
        },
      },
    );
  });

  it("busca pessoas removidas ainda não anonimizadas em /users/removed", async () => {
    const removedPayload = {
      data: [
        {
          id: "rem-1",
          nome: "Ex Colaborador",
          funcao: "Operador",
          site_id: "site-1",
          site: { id: "site-1", nome: "Obra Alfa" },
          deleted_at: "2026-04-01T10:00:00.000Z",
        },
      ],
      page: 1,
      limit: 20,
      total: 1,
      lastPage: 1,
    };
    (api.get as jest.Mock).mockResolvedValue({ data: removedPayload });

    const result = await usersService.findRemovedPaginated({
      page: 1,
      limit: 20,
      search: "Ex",
      companyId: "company-1",
    });

    expect(api.get).toHaveBeenCalledWith("/users/removed", {
      params: { page: 1, limit: 20, search: "Ex" },
      headers: { "x-company-id": "company-1" },
      signal: undefined,
    });
    expect(result).toEqual(removedPayload);
  });
});
