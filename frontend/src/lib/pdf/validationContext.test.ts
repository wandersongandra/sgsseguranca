import api from "../api";
import { resolveValidationContext } from "./validationContext";

jest.mock("../api", () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
  },
}));

describe("resolveValidationContext", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("não chama a API quando o documento está em modo rascunho (item 2.7)", async () => {
    const result = await resolveValidationContext("rdos", "rdo-123", {
      isDraft: true,
    });

    expect(result).toEqual({ documentCode: null, token: null });
    expect(api.get).not.toHaveBeenCalled();
  });

  it("busca código e token quando não é rascunho", async () => {
    (api.get as jest.Mock).mockResolvedValueOnce({
      data: { documentCode: "RDO-2026-001", token: "A".repeat(43) },
    });

    const result = await resolveValidationContext("rdos", "rdo-123");

    expect(api.get).toHaveBeenCalledWith("/rdos/rdo-123/validation-context");
    expect(result).toEqual({
      documentCode: "RDO-2026-001",
      token: "A".repeat(43),
    });
  });
});
