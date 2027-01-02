import {
  getSensitiveDraftExpiresAt,
  isSensitiveDraftExpired,
  sanitizeSensitiveDraftValue,
} from "./sensitive-draft-sanitizer";

describe("sanitizeSensitiveDraftValue", () => {
  it("remove PII, anexos, URLs assinadas e data URLs de rascunhos locais", () => {
    const sanitized = sanitizeSensitiveDraftValue({
      titulo: "APR",
      trabalhador: {
        nome: "Operador",
        cpf: "12345678900",
      },
      assinatura: "base64",
      evidencia: {
        descricao: "Queda de material",
        imageDataUrl: "data:image/png;base64,abc",
      },
      itens: [
        {
          atividade: "Corte",
          presignedUrl: "https://storage.local/private",
          observacao: "Usar bloqueio",
        },
      ],
    });

    expect(sanitized).toEqual({
      titulo: "APR",
      trabalhador: {
        nome: "Operador",
      },
      itens: [
        {
          atividade: "Corte",
          observacao: "Usar bloqueio",
        },
      ],
    });
  });

  it("mantem campos que so contem um trecho parecido com o nome sensivel", () => {
    const draft = {
      contato_emergencia: "Brigada, ramal 190",
      carga_horaria: 8,
      profile_id: "perfil-1",
      reason: "Chuva forte",
      itens: [
        { pergunta: "Linha de vida instalada?", exige_foto_quando_nc: true },
      ],
    };

    expect(sanitizeSensitiveDraftValue(draft)).toEqual(draft);
  });

  it("guarda o texto da evidência que a pessoa escreveu, e não o arquivo", () => {
    expect(
      sanitizeSensitiveDraftValue({
        evidencia_observada: "Guarda-corpo solto no 2º pavimento",
        verificacao_evidencias: "Peça trocada",
        evidencias: [{ nome: "foto.jpg", hash: "abc" }],
        evidenceLatitude: -19.9,
      }),
    ).toEqual({
      evidencia_observada: "Guarda-corpo solto no 2º pavimento",
      verificacao_evidencias: "Peça trocada",
    });
  });

  it.each(["imageDataUrl", "trabalhador_cpf", "rg", "fotos", "presignedUrl", "emailContato"])(
    "remove %s",
    (key) => {
      expect(sanitizeSensitiveDraftValue({ [key]: "valor" })).toEqual({});
    },
  );

  it("expira rascunhos locais sensiveis apos a janela definida", () => {
    const savedAt = new Date("2026-05-12T10:00:00.000Z").getTime();
    const expiresAt = getSensitiveDraftExpiresAt(savedAt);

    expect(
      isSensitiveDraftExpired({
        savedAt,
        expiresAt,
        now: new Date("2026-05-12T15:59:59.000Z").getTime(),
      }),
    ).toBe(false);
    expect(
      isSensitiveDraftExpired({
        savedAt,
        expiresAt,
        now: new Date("2026-05-12T16:00:00.000Z").getTime(),
      }),
    ).toBe(true);
  });
});
