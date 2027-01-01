import { parseQueueDueDate } from "./utils";

describe("parseQueueDueDate", () => {
  const midnightUtc = "2027-01-10T00:00:00.000Z";

  it("a PT tem prazo com hora: 21h em Brasília continua no dia 9", () => {
    const due = parseQueueDueDate({ module: "PT", dueDate: midnightUtc });

    expect(due?.hasTime).toBe(true);
    expect(due?.date.toISOString()).toBe(midnightUtc);
  });

  it.each(["APR", "Checklist", "Treinamento", "ASO"])(
    "%s tem prazo sem hora: vale o dia 10",
    (module) => {
      for (const dueDate of [midnightUtc, "2027-01-10"]) {
        const due = parseQueueDueDate({ module, dueDate });

        expect(due?.hasTime).toBe(false);
        expect(due?.date).toEqual(new Date(2027, 0, 10));
      }
    },
  );

  it("sem prazo, devolve nulo", () => {
    expect(parseQueueDueDate({ module: "PT", dueDate: null })).toBeNull();
    expect(parseQueueDueDate({ module: "APR" })).toBeNull();
  });
});
