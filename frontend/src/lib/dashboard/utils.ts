import { parseCivilDate, parseSafeDate } from "@/lib/date/safeFormat";

/**
 * Prazo de um item da fila. Só a PT tem prazo com hora: os outros são datas sem
 * hora, e valem até o fim do dia.
 */
export function parseQueueDueDate(item: {
  module: string;
  dueDate?: string | null;
}): { date: Date; hasTime: boolean } | null {
  const hasTime = item.module === "PT";
  const date = hasTime
    ? parseSafeDate(item.dueDate)
    : parseCivilDate(item.dueDate);
  return date ? { date, hasTime } : null;
}
