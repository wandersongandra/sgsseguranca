import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { toast } from "sonner";
import { extractApiErrorMessage, handleApiError } from "./error-handler";

jest.mock("sonner", () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}));

function conflictError(data: unknown) {
  const error = new AxiosError("conflict");
  error.response = {
    status: 409,
    statusText: "Conflict",
    headers: {},
    config: {} as InternalAxiosRequestConfig,
    data,
  };
  return error;
}

describe("handleApiError — conflito (409)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("mostra a mensagem do backend em vez do erro genérico", () => {
    handleApiError(
      conflictError({
        message:
          "O checklist foi alterado por outra requisição enquanto você editava. Recarregue e tente novamente.",
      }),
      "Checklist",
    );

    expect(toast.error).toHaveBeenCalledWith(
      "O checklist foi alterado por outra requisição enquanto você editava. Recarregue e tente novamente.",
    );
  });

  it("usa uma mensagem de conflito quando o backend não envia texto", () => {
    handleApiError(conflictError({}), "Checklist");

    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Recarregue e tente novamente"),
    );
  });
});

describe("extractApiErrorMessage", () => {
  it("normalizes validation messages from JSON payloads", async () => {
    const error = new AxiosError("bad request");
    error.response = {
      status: 400,
      statusText: "Bad Request",
      headers: {},
      config: {} as InternalAxiosRequestConfig,
      data: {
        details: [
          {
            field: "company_id",
            errors: ["Selecione uma empresa"],
          },
        ],
      },
    };

    await expect(
      extractApiErrorMessage(error, "Fallback"),
    ).resolves.toBe("company_id: Selecione uma empresa");
  });

  it("extracts backend messages from blob responses", async () => {
    const error = new AxiosError("service unavailable");
    error.response = {
      status: 503,
      statusText: "Service Unavailable",
      headers: {
        "content-type": "application/json",
      },
      config: {} as InternalAxiosRequestConfig,
      data: {
        text: async () =>
          JSON.stringify({
            message:
              "Storage governado indisponível no momento. Tente novamente em breve.",
          }),
      },
    };

    await expect(
      extractApiErrorMessage(error, "Fallback"),
    ).resolves.toBe(
      "Storage governado indisponível no momento. Tente novamente em breve.",
    );
  });

  it("uses the original error message for non-axios failures", async () => {
    await expect(
      extractApiErrorMessage(new Error("Falha local de renderização"), "Fallback"),
    ).resolves.toBe("Falha local de renderização");
  });
});
