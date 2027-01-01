jest.mock("@/lib/api", () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

import api from "@/lib/api";
import { rdosService } from "./rdosService";

const mockedApi = api as unknown as {
  get: jest.Mock;
  post: jest.Mock;
};

describe("rdosService — emissão oficial no servidor", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("baixa o PDF oficial do RDO via rota governada", async () => {
    mockedApi.get.mockResolvedValueOnce({
      data: new Blob(["pdf"], { type: "application/pdf" }),
    });

    const result = await rdosService.downloadPdf("rdo-1");

    expect(mockedApi.get).toHaveBeenCalledWith("/rdos/rdo-1/pdf/download", {
      responseType: "blob",
    });
    expect(result).toBeInstanceOf(Blob);
  });

  it("chama POST /rdos/:id/generate-final-pdf", async () => {
    const responsePayload = {
      entityId: "rdo-1",
      hasFinalPdf: true,
      availability: "ready",
      generated: true,
      fileKey: "companies/c1/rdos/rdo-1/final.pdf",
      folderPath: "companies/c1/rdos/rdo-1",
      originalName: "final.pdf",
      url: "https://storage.test/final.pdf",
      message: null,
    };
    mockedApi.post.mockResolvedValueOnce({ data: responsePayload });

    const result = await rdosService.generateFinalPdf("rdo-1");

    expect(mockedApi.post).toHaveBeenCalledWith(
      "/rdos/rdo-1/generate-final-pdf",
    );
    expect(result).toEqual(responsePayload);
  });

  it("baixa prévia em rascunho em GET /rdos/:id/draft-pdf como blob", async () => {
    const blob = new Blob(["%PDF-draft"], { type: "application/pdf" });
    mockedApi.get.mockResolvedValueOnce({ data: blob });

    const result = await rdosService.downloadDraftPdf("rdo-1");

    expect(mockedApi.get).toHaveBeenCalledWith("/rdos/rdo-1/draft-pdf", {
      responseType: "blob",
    });
    expect(result).toBe(blob);
  });

  it("não expõe mais attachFile (upload legado em 410)", () => {
    expect("attachFile" in rdosService).toBe(false);
  });
});
