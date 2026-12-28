import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import PublicHashVerifyPage from "./page";

const replaceMock = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock, push: jest.fn() }),
}));

jest.mock("@/lib/api", () => ({
  buildApiUrl: jest.fn((path: string) => `https://api.example.test${path}`),
}));

describe("PublicHashVerifyPage", () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    replaceMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    window.history.pushState({}, "", "/verify");
  });

  it("usa rótulos simples na busca pública de evidência APR", async () => {
    fetchMock.mockResolvedValue({
      json: async () => ({
        verified: true,
        matchedIn: "original",
        evidence: {
          apr_numero: "APR-1",
          apr_versao: 2,
          risk_item_ordem: 0,
          uploaded_at: "2026-04-01T12:00:00.000Z",
        },
      }),
    });

    render(<PublicHashVerifyPage />);

    expect(
      screen.getByText(/QR Code do documento/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Evidência APR" }));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "a".repeat(64) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Validar" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.example.test/public/evidence/verify?hash=".concat(
          "a".repeat(64),
        ),
        expect.objectContaining({ method: "GET", cache: "no-store" }),
      );
    });

    expect(await screen.findByText(/APR: APR-1/)).toBeInTheDocument();
    expect(screen.getByText(/Arquivo original/)).toBeInTheDocument();
  });

  it("usa rótulos simples na validação de assinatura sem expor ID interno", async () => {
    fetchMock.mockResolvedValue({
      json: async () => ({
        valid: true,
        signature: {
          hash: "b".repeat(64),
          document_type: "PT",
          document_id: "uuid-interno-nao-exibir",
          type: "hmac",
          verification_mode: "operational_ack",
          proof_scope: "governed_final_document",
          legal_assurance: "not_legal_strong",
        },
      }),
    });

    render(<PublicHashVerifyPage />);

    fireEvent.click(screen.getByRole("button", { name: "Assinatura PDF" }));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "b".repeat(64) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Validar" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.example.test/public/signature/verify?hash=".concat(
          "b".repeat(64),
        ),
        expect.objectContaining({ method: "GET", cache: "no-store" }),
      );
    });

    expect(
      await screen.findByText(/Documento: PT/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/uuid-interno-nao-exibir/)).toBeNull();
    expect(screen.queryByText(/ID do documento/i)).toBeNull();
  });

  it("redireciona /verify?code=&token= para /validar/<code>?token=...", async () => {
    window.history.pushState(
      {},
      "",
      "/verify?code=APR-AB12CD34&token=apr-token-123",
    );

    render(<PublicHashVerifyPage />);

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith(
        "/validar/APR-AB12CD34?token=apr-token-123",
      );
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("redireciona /verify?code= sem token para /validar/<code>", async () => {
    window.history.pushState(
      {},
      "",
      "/verify?type=code&code=CHK-2026-22D77ACC",
    );

    render(<PublicHashVerifyPage />);

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/validar/CHK-2026-22D77ACC");
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("executa busca automática de assinatura para deep link ?type=signature&hash=", async () => {
    fetchMock.mockResolvedValue({
      json: async () => ({
        valid: true,
        signature: { hash: "c".repeat(64), document_type: "APR" },
      }),
    });
    window.history.pushState(
      {},
      "",
      `/verify?type=signature&hash=${"c".repeat(64)}`,
    );

    render(<PublicHashVerifyPage />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.example.test/public/signature/verify?hash=".concat(
          "c".repeat(64),
        ),
        expect.objectContaining({ method: "GET", cache: "no-store" }),
      );
    });

    expect(await screen.findByText(/Documento: APR/)).toBeInTheDocument();
  });

  it("mantém evidência APR como modo padrão para deep link ?hash=", async () => {
    fetchMock.mockResolvedValue({
      json: async () => ({
        verified: true,
        matchedIn: "watermarked",
        evidence: { apr_numero: "APR-2" },
      }),
    });
    window.history.pushState({}, "", `/verify?hash=${"d".repeat(64)}`);

    render(<PublicHashVerifyPage />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.example.test/public/evidence/verify?hash=".concat(
          "d".repeat(64),
        ),
        expect.objectContaining({ method: "GET", cache: "no-store" }),
      );
    });

    expect(await screen.findByText(/APR: APR-2/)).toBeInTheDocument();
  });
});
