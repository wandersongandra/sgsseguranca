import { AxiosHeaders, type InternalAxiosRequestConfig } from "axios";
import {
  attachSubmissionKey,
  IDEMPOTENCY_HEADER_NAME,
  settleSubmission,
} from "./submission-key";

type Sent = InternalAxiosRequestConfig & { submission?: string };

function submit(
  data: unknown,
  { path = "/dds", method = "post", company = "empresa-1" } = {},
) {
  const config = { method, data, headers: new AxiosHeaders() } as Sent;
  attachSubmissionKey(config, path, company);
  return { config, key: config.headers.get(IDEMPOTENCY_HEADER_NAME) };
}

describe("chave de uma criação", () => {
  it.each([
    ["sem resposta", undefined, undefined],
    ["com o servidor fora", 504, undefined],
    ["com a sessão vencida", 401, undefined],
    ["com o primeiro envio em curso", 409, "IDEMPOTENCY_IN_PROGRESS"],
  ])("salvar de novo %s repete a chave", (_case, status, code) => {
    const dds = { tema: `Calor ${_case}` };
    const first = submit(dds);
    settleSubmission(first.config, status, code);

    expect(first.key).toBeTruthy();
    expect(submit(dds).key).toBe(first.key);
  });

  it.each([201, 400, 409])(
    "depois da resposta %i, o mesmo conteúdo é um registro novo",
    (status) => {
      const dds = { tema: `Ruído ${status}` };
      const first = submit(dds);
      settleSubmission(first.config, status);

      expect(submit(dds).key).not.toBe(first.key);
    },
  );

  it("conteúdo, endereço ou empresa diferente é outro registro", () => {
    const dds = { tema: "Poeira" };
    const keys = [
      submit(dds),
      submit({ tema: "Poeira 2" }),
      submit(dds, { path: "/rdos" }),
      submit(dds, { company: "empresa-2" }),
    ].map(({ key }) => key);

    expect(new Set(keys).size).toBe(4);
  });

  it.each([
    "/pts/11111111-1111-4111-8111-111111111111/acessos",
    "/expenses/reports",
    "/nonconformities",
    "/epi-assignments",
  ])("protege %s", (path) => {
    expect(submit({}, { path }).key).toBeTruthy();
  });

  it.each([
    ["/auth/login", "post"],
    ["/signatures", "post"],
    ["/pts/1/approve", "post"],
    ["/dds", "patch"],
  ])("não mexe em %s (%s)", (path, method) => {
    expect(submit({}, { path, method }).key).toBeUndefined();
  });

  it("não mexe em arquivo nem em quem já escolheu a chave", () => {
    expect(submit(new FormData()).key).toBeUndefined();

    const headers = new AxiosHeaders({ [IDEMPOTENCY_HEADER_NAME]: "minha" });
    const config = { method: "post", data: {}, headers } as Sent;
    attachSubmissionKey(config, "/pts", "empresa-1");
    expect(headers.get(IDEMPOTENCY_HEADER_NAME)).toBe("minha");
  });
});
