import {
  resolveSignatureSignerName,
  resolveSignatureSignerRole,
  resolveSignatureTypeLabel,
} from "./signaturePresentation";

describe("signaturePresentation — rótulos unificados de assinatura (item 2.4 e 2.5)", () => {
  it("mapeia todos os tipos conhecidos para os rótulos oficiais e nunca imprime tipo cru nem 'Assinatura digital'", () => {
    expect(resolveSignatureTypeLabel("hmac")).toBe(
      "Assinatura eletrônica por PIN",
    );
    expect(resolveSignatureTypeLabel("drawn")).toBe("Assinatura desenhada");
    expect(resolveSignatureTypeLabel("draw")).toBe("Assinatura desenhada");
    expect(resolveSignatureTypeLabel("upload")).toBe("Assinatura anexada");
    expect(resolveSignatureTypeLabel("acknowledgement")).toBe(
      "Aceite eletrônico",
    );
    expect(resolveSignatureTypeLabel("simple")).toBe("Aceite eletrônico");
    expect(resolveSignatureTypeLabel("facial")).toBe("Registro facial");
    expect(resolveSignatureTypeLabel("digital")).toBe("Assinatura eletrônica");
    expect(resolveSignatureTypeLabel("cpf_pin")).toBe("Assinatura eletrônica");
    expect(resolveSignatureTypeLabel("Responsavel tecnico")).toBe(
      "Assinatura eletrônica",
    );
    expect(resolveSignatureTypeLabel("tipo_desconhecido_xyz")).toBe(
      "Assinatura eletrônica",
    );
    expect(resolveSignatureTypeLabel(undefined)).toBe("Assinatura eletrônica");

    for (const raw of [
      "hmac",
      "drawn",
      "draw",
      "upload",
      "acknowledgement",
      "simple",
      "facial",
      "digital",
      "cpf_pin",
      "unknown",
    ]) {
      expect(resolveSignatureTypeLabel(raw).toLowerCase()).not.toContain(
        "assinatura digital",
      );
    }
  });

  it("nunca usa o tipo cru como nome ou função do signatário", () => {
    const signatureWithoutRole = {
      id: "sig-1",
      user_id: "usr-1",
      document_id: "doc-1",
      document_type: "DDS",
      type: "drawn",
      signature_data: null,
      user: { nome: "Maria Sintética", funcao: null },
    };

    expect(resolveSignatureSignerName(signatureWithoutRole as never)).toBe(
      "Maria Sintética",
    );
    expect(resolveSignatureSignerRole(signatureWithoutRole as never)).toBe("");

    const signatureWithoutUser = {
      ...signatureWithoutRole,
      user: undefined,
    };
    expect(resolveSignatureSignerName(signatureWithoutUser as never)).not.toBe(
      "drawn",
    );
  });
});
