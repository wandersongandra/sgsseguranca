import { Suspense } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ValidarPage from "./page";

let currentToken = "tok-123";

jest.mock("next/image", () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={String(props.alt ?? "")} src={String(props.src ?? "")} />
  ),
}));

jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  useSearchParams: () => ({
    get: (key: string) => (key === "token" ? currentToken : null),
  }),
}));

jest.mock("@/lib/api", () => ({
  buildApiUrl: jest.fn((path: string) => `https://api.example.test${path}`),
}));

async function renderValidar(code: string, token = "tok-123") {
  currentToken = token;
  const params = Promise.resolve({ code });
  await act(async () => {
    render(
      <Suspense fallback={<div>Carregando</div>}>
        <ValidarPage params={params} />
      </Suspense>,
    );
    await params;
  });
}

function makeDocument(overrides: Record<string, unknown> = {}) {
  return {
    type_label: "Permissão de Trabalho (PT)",
    title: "PT Trabalho em Altura",
    code: "PT-2026-014",
    company_name: "Empresa Teste Ltda",
    site_name: "Obra Norte",
    document_date: "2026-04-10T12:00:00.000Z",
    emitted_at: "2026-04-10T13:00:00.000Z",
    valid_until: "2099-12-31T18:00:00.000Z",
    status_label: "Aprovada",
    superseded_by: null,
    cancelled: false,
    file_hash: "a".repeat(64),
    details: [{ label: "Responsável", value: "Maria Técnica" }],
    approvals: [
      {
        title: "Aprovação SST",
        name: "Carlos Silva",
        at: "2026-04-10T12:45:00.000Z",
      },
    ],
    ...overrides,
  };
}

describe("ValidarPage (/validar/[code])", () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    currentToken = "tok-123";
  });

  it("faz exatamente uma requisição GET em /public/documents/validate e exibe documento autêntico", async () => {
    fetchMock.mockResolvedValue({
      status: 200,
      json: async () => ({
        valid: true,
        document: makeDocument(),
      }),
    });

    await renderValidar("PT-2026-014", "tok-abc");

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/public/documents/validate?code=PT-2026-014&token=tok-abc",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(await screen.findByText("Documento autêntico")).toBeInTheDocument();
    expect(screen.getByText("PT Trabalho em Altura")).toBeInTheDocument();
    expect(screen.getByText("Empresa Teste Ltda")).toBeInTheDocument();
    expect(screen.getByText("Conferir o arquivo PDF")).toBeInTheDocument();
  });

  it("aplica prioridade de status: cancelado > versão antiga > vencido", async () => {
    fetchMock.mockResolvedValueOnce({
      status: 200,
      json: async () => ({
        valid: true,
        document: makeDocument({
          cancelled: true,
          superseded_by: "APR-2026-014, versão 2",
          valid_until: "2020-01-01T10:00:00.000Z",
        }),
      }),
    });

    await renderValidar("APR-2026-014");
    expect(await screen.findByText("Documento cancelado")).toBeInTheDocument();

    fetchMock.mockResolvedValueOnce({
      status: 200,
      json: async () => ({
        valid: true,
        document: makeDocument({
          cancelled: false,
          superseded_by: "APR-2026-014, versão 2",
          valid_until: "2020-01-01T10:00:00.000Z",
        }),
      }),
    });

    await renderValidar("APR-2026-014");
    expect(await screen.findByText("Versão antiga")).toBeInTheDocument();
    expect(
      screen.getByText(/APR-2026-014, versão 2/),
    ).toBeInTheDocument();

    fetchMock.mockResolvedValueOnce({
      status: 200,
      json: async () => ({
        valid: true,
        document: makeDocument({
          cancelled: false,
          superseded_by: null,
          valid_until: "2020-01-01T12:00:00.000Z",
        }),
      }),
    });

    await renderValidar("PT-2026-014");
    expect(await screen.findByText("Documento vencido")).toBeInTheDocument();
  });

  it("mostra link incompleto sem fazer fetch quando falta token", async () => {
    await renderValidar("PT-2026-014", "");

    expect(await screen.findByText("Link incompleto")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("permite tentar de novo quando recebe 429 ou erro de rede", async () => {
    fetchMock
      .mockResolvedValueOnce({ status: 429, json: async () => ({}) })
      .mockResolvedValueOnce({
        status: 200,
        json: async () => ({ valid: true, document: makeDocument() }),
      });

    await renderValidar("PT-2026-014");
    expect(
      await screen.findByText("Muitas consultas seguidas"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Documento autêntico")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("mostra mensagem de erro de rede com botão tentar de novo quando falha ou 500", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));

    await renderValidar("PT-2026-014");
    expect(
      await screen.findByText("Não foi possível consultar agora"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
  });
});
