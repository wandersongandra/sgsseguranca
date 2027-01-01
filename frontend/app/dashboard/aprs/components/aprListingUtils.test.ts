import { formatAprDate, getAprDeadlineMeta } from "./aprListingUtils";

type Apr = Parameters<typeof getAprDeadlineMeta>[0];
const dueOn10th = { data_fim: "2027-01-10" } as Apr;

describe("prazo da APR no horário de Brasília", () => {
  it("mostra o dia gravado", () => {
    expect(formatAprDate("2027-01-10")).toBe("10/01/2027");
    expect(getAprDeadlineMeta(dueOn10th).absoluteLabel).toBe("10/01/2027");
  });

  it.each([
    ["8h do dia 9", "2027-01-09T11:00:00.000Z", "Vence em 1 dia"],
    ["8h do dia 10", "2027-01-10T11:00:00.000Z", "Vence hoje"],
    ["22h30 do dia 10", "2027-01-11T01:30:00.000Z", "Vence hoje"],
    ["8h do dia 11", "2027-01-11T11:00:00.000Z", "Atrasada 1 dia"],
  ])("às %s", (_label, now, expected) => {
    expect(getAprDeadlineMeta(dueOn10th, new Date(now)).relativeLabel).toBe(
      expected,
    );
  });
});
