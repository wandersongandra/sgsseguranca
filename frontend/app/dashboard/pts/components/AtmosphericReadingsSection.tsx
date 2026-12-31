import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFieldArray, useFormContext } from 'react-hook-form';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  ptsService,
  type PtApprovalRules,
  type PtAtmosphericReading,
} from '@/services/ptsService';
import {
  formatBrDecimal,
  formatPetAirLimitsSummary,
  getAtmosphericReadingViolations,
  getPetReadingTypeLabel,
  resolvePetLimits,
  type PetEffectiveLimits,
} from '@/lib/pt-display';
import type { PtFormData } from './pt-schema-and-data';
import { ResponsiveDataList } from '@/components/ui/responsive-data-list';

type AtmosphericReadingsSectionProps = {
  /** PT persistida — habilita o modo append-only pós-aprovação. */
  ptId?: string;
  /** true quando o formulário está em modo somente leitura (status ≠ Pendente). */
  readOnly: boolean;
  /** true quando ainda é possível registrar medições (Pendente/Aprovada, sem PDF final). */
  canAppendReadings: boolean;
  hasPersistedSignatures?: boolean;
  currentUserName?: string;
  approvalRules?: PtApprovalRules | null;
  onReadingAppended?: () => void;
  /** Modo de exibição das medições existentes (padrão 'form' para o formulário da PT). */
  displayMode?: 'form' | 'vigia-readonly';
  /** Data de início da PET para compor dd/mm/aaaa hh:mm quando não há registrado_em. */
  ptStartDate?: string | null;
  /** Aviso exibido quando readOnly é true e canAppendReadings é false. */
  readOnlyNotice?: string;
};

type ReadingColumnKey =
  | 'tipo'
  | 'hora'
  | 'oxigenio'
  | 'inflamaveis_lel'
  | 'co'
  | 'h2s'
  | 'instrumento'
  | 'calibracao_valida_ate'
  | 'responsavel';

const READING_COLUMNS: ReadonlyArray<{
  key: ReadingColumnKey;
  label: string;
  placeholder: string;
  kind: 'select-tipo' | 'date' | 'text' | 'number';
}> = [
  { key: 'tipo', label: 'Tipo', placeholder: 'inicial', kind: 'select-tipo' },
  { key: 'hora', label: 'Hora', placeholder: '08:30', kind: 'text' },
  { key: 'oxigenio', label: 'O2 (%)', placeholder: '20.9', kind: 'number' },
  { key: 'inflamaveis_lel', label: 'LIE (%)', placeholder: '0', kind: 'number' },
  { key: 'co', label: 'CO (ppm)', placeholder: '0', kind: 'number' },
  { key: 'h2s', label: 'H2S (ppm)', placeholder: '0', kind: 'number' },
  { key: 'instrumento', label: 'Instrumento', placeholder: 'Detector XYZ-4', kind: 'text' },
  { key: 'calibracao_valida_ate', label: 'Calibração até', placeholder: 'YYYY-MM-DD', kind: 'date' },
  { key: 'responsavel', label: 'Medido por', placeholder: 'Usuário logado', kind: 'text' },
];

const cellInputClass = (hasError: boolean, locked = false) =>
  cn(
    'block w-full rounded-md border px-2 py-1.5 text-xs motion-safe:transition-all focus:ring-2 focus:ring-[var(--ds-color-focus-ring)] focus:outline-none',
    locked && 'bg-[color:var(--ds-color-surface-muted)] text-[var(--ds-color-text-secondary)]',
    hasError
      ? 'border-[var(--ds-color-danger)] bg-[color:var(--ds-color-danger-subtle)]'
      : 'border-[var(--ds-color-border-default)] focus:border-[var(--ds-color-focus)]',
  );

type EquipmentPrefill = {
  instrumento: string;
  calibracao_valida_ate: string;
};

function getLatestReadingEquipmentPrefill(
  readings: ReadonlyArray<PtAtmosphericReading | undefined>,
): EquipmentPrefill {
  let latest: PtAtmosphericReading | undefined;
  let latestMs = -Infinity;
  for (const reading of readings) {
    if (!reading) continue;
    const ms = reading.registrado_em
      ? new Date(reading.registrado_em).getTime()
      : Number.NaN;
    if (!Number.isNaN(ms) && ms >= latestMs) {
      latestMs = ms;
      latest = reading;
    } else if (latestMs === -Infinity) {
      latest = reading;
    }
  }
  return {
    instrumento: latest?.instrumento?.trim() || '',
    calibracao_valida_ate: latest?.calibracao_valida_ate?.trim() || '',
  };
}

const BRT_READING_DATETIME = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const BRT_DATE_KEY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function formatBrIsoDate(value?: string | null): string {
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  return value.trim();
}

function formatReadonlyReadingDateTime(
  reading: PtAtmosphericReading,
  ptStartDate?: string | null,
): string {
  if (reading.registrado_em) {
    const parsed = new Date(reading.registrado_em);
    if (!Number.isNaN(parsed.getTime())) {
      return BRT_READING_DATETIME.format(parsed).replace(',', '');
    }
  }
  const timeText = reading.hora?.trim() || '';
  if (ptStartDate && timeText) {
    const parsed = new Date(ptStartDate);
    if (!Number.isNaN(parsed.getTime())) {
      const [y, m, d] = BRT_DATE_KEY.format(parsed).split('-');
      return `${d}/${m}/${y} ${timeText}`;
    }
  }
  return timeText || '-';
}

function formatInstrumentAndCalibration(reading: PtAtmosphericReading): string {
  const instrument = reading.instrumento?.trim() || '-';
  const calib = formatBrIsoDate(reading.calibracao_valida_ate);
  return calib ? `${instrument} (Val.: ${calib})` : instrument;
}

const buildEmptyReading = (
  defaultTipo: 'inicial' | 'durante',
  actorName: string,
  prefill?: EquipmentPrefill,
): PtAtmosphericReading => ({
  id:
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `reading-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  tipo: defaultTipo,
  hora: '',
  oxigenio: Number.NaN,
  inflamaveis_lel: Number.NaN,
  co: Number.NaN,
  h2s: Number.NaN,
  instrumento: prefill?.instrumento ?? '',
  calibracao_valida_ate: prefill?.calibracao_valida_ate ?? '',
  responsavel: actorName,
});

function ReadingStatusPill({
  reading,
  limits,
}: {
  reading: {
    oxigenio?: number;
    inflamaveis_lel?: number;
    co?: number;
    h2s?: number;
  };
  limits: PetEffectiveLimits;
}) {
  const hasAllNumbers =
    typeof reading.oxigenio === 'number' &&
    typeof reading.inflamaveis_lel === 'number' &&
    typeof reading.co === 'number' &&
    typeof reading.h2s === 'number' &&
    !Number.isNaN(reading.oxigenio) &&
    !Number.isNaN(reading.inflamaveis_lel) &&
    !Number.isNaN(reading.co) &&
    !Number.isNaN(reading.h2s);
  if (!hasAllNumbers) return null;

  const violations = getAtmosphericReadingViolations(
    {
      oxigenio: reading.oxigenio!,
      inflamaveis_lel: reading.inflamaveis_lel!,
      co: reading.co!,
      h2s: reading.h2s!,
    },
    limits,
  );
  if (violations.length === 0) {
    return (
      <span className="inline-flex rounded-full bg-[color:var(--ds-color-success)]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--ds-color-success)]">
        Conforme
      </span>
    );
  }
  return (
    <span
      title={violations.join('; ')}
      className="inline-flex rounded-full bg-[color:var(--ds-color-danger)]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--ds-color-danger)]"
    >
      Fora dos limites
    </span>
  );
}

function VigiaReadonlyReadingsList({
  fields,
  readings,
  limits,
  ptStartDate,
}: {
  fields: Array<{ id: string }>;
  readings: ReadonlyArray<PtAtmosphericReading | undefined>;
  limits: PetEffectiveLimits;
  ptStartDate?: string | null;
}) {
  return (
    <ResponsiveDataList
      items={fields}
      getKey={(field) => field.id}
      mobileClassName="grid min-w-0 gap-3"
      desktop={() => (
        <div
          className="overflow-x-auto rounded-lg border border-[var(--ds-color-border-default)]"
          aria-label="Medições atmosféricas registradas"
        >
          <table className="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead className="bg-[color:var(--ds-color-surface-muted)]/35 text-[var(--ds-color-text-secondary)]">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold">Tipo</th>
                <th scope="col" className="px-3 py-2 font-semibold">Data/Hora</th>
                <th scope="col" className="px-3 py-2 font-semibold">O₂ (%)</th>
                <th scope="col" className="px-3 py-2 font-semibold">LIE (%)</th>
                <th scope="col" className="px-3 py-2 font-semibold">CO (ppm)</th>
                <th scope="col" className="px-3 py-2 font-semibold">H₂S (ppm)</th>
                <th scope="col" className="px-3 py-2 font-semibold">Instrumento / Calibração</th>
                <th scope="col" className="px-3 py-2 font-semibold">Medido por</th>
                <th scope="col" className="px-3 py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-base)]">
              {fields.map((field, index) => {
                const reading = readings[index] ?? ({} as PtAtmosphericReading);
                return (
                  <tr key={field.id}>
                    <td className="px-3 py-2 font-medium text-[var(--ds-color-text-primary)]">
                      {getPetReadingTypeLabel(reading.tipo)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-[var(--ds-color-text-secondary)]">
                      {formatReadonlyReadingDateTime(reading, ptStartDate)}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {formatBrDecimal(reading.oxigenio)}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {formatBrDecimal(reading.inflamaveis_lel)}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {formatBrDecimal(reading.co)}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {formatBrDecimal(reading.h2s)}
                    </td>
                    <td className="px-3 py-2 text-[var(--ds-color-text-secondary)]">
                      {formatInstrumentAndCalibration(reading)}
                    </td>
                    <td className="px-3 py-2 text-[var(--ds-color-text-primary)]">
                      {reading.responsavel || '-'}
                    </td>
                    <td className="px-3 py-2">
                      <ReadingStatusPill reading={reading} limits={limits} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      mobile={(_field, index) => {
        const reading = readings[index] ?? ({} as PtAtmosphericReading);
        return (
          <article
            className="min-w-0 rounded-lg border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-3 text-xs"
            aria-label={`Medição atmosférica ${index + 1}`}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--ds-color-text-primary)]">
                {getPetReadingTypeLabel(reading.tipo)} ·{' '}
                {formatReadonlyReadingDateTime(reading, ptStartDate)}
              </span>
              <ReadingStatusPill reading={reading} limits={limits} />
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[var(--ds-color-text-secondary)]">
              <div>
                <dt className="text-[10px] uppercase tracking-wide text-[var(--ds-color-text-muted)]">O₂ (%)</dt>
                <dd className="font-medium tabular-nums text-[var(--ds-color-text-primary)]">{formatBrDecimal(reading.oxigenio)}</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-wide text-[var(--ds-color-text-muted)]">LIE (%)</dt>
                <dd className="font-medium tabular-nums text-[var(--ds-color-text-primary)]">{formatBrDecimal(reading.inflamaveis_lel)}</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-wide text-[var(--ds-color-text-muted)]">CO (ppm)</dt>
                <dd className="font-medium tabular-nums text-[var(--ds-color-text-primary)]">{formatBrDecimal(reading.co)}</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-wide text-[var(--ds-color-text-muted)]">H₂S (ppm)</dt>
                <dd className="font-medium tabular-nums text-[var(--ds-color-text-primary)]">{formatBrDecimal(reading.h2s)}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[10px] uppercase tracking-wide text-[var(--ds-color-text-muted)]">Instrumento / Calibração</dt>
                <dd className="font-medium text-[var(--ds-color-text-primary)]">{formatInstrumentAndCalibration(reading)}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[10px] uppercase tracking-wide text-[var(--ds-color-text-muted)]">Medido por</dt>
                <dd className="font-medium text-[var(--ds-color-text-primary)]">{reading.responsavel || '-'}</dd>
              </div>
            </dl>
          </article>
        );
      }}
    />
  );
}

export const AtmosphericReadingsSection = ({
  ptId,
  readOnly,
  canAppendReadings,
  hasPersistedSignatures = false,
  currentUserName = '',
  approvalRules,
  onReadingAppended,
  displayMode = 'form',
  ptStartDate,
  readOnlyNotice = 'As medições desta PT não aceitam mais alterações.',
}: AtmosphericReadingsSectionProps) => {
  const {
    register,
    control,
    watch,
    formState: { errors },
  } = useFormContext<PtFormData>();
  const { fields, append, remove } = useFieldArray({
    control,
    name: 'medicoes_atmosfericas',
  });
  const rawWatchedReadings = watch('medicoes_atmosfericas');
  const watchedReadings = useMemo(
    () => rawWatchedReadings || [],
    [rawWatchedReadings],
  );
  const ptStatus = watch('status');
  const limits = useMemo(() => resolvePetLimits(approvalRules), [approvalRules]);

  const defaultAppendTipo: 'inicial' | 'durante' =
    ptStatus === 'Aprovada' ? 'durante' : 'inicial';
  const latestEquipmentPrefill = useMemo(
    () => getLatestReadingEquipmentPrefill(watchedReadings),
    [watchedReadings],
  );
  const [draft, setDraft] = useState<PtAtmosphericReading>(() =>
    buildEmptyReading(
      defaultAppendTipo,
      currentUserName,
      getLatestReadingEquipmentPrefill(watchedReadings),
    ),
  );
  const [appending, setAppending] = useState(false);
  const appendLockRef = useRef(false);

  useEffect(() => {
    if (
      !latestEquipmentPrefill.instrumento &&
      !latestEquipmentPrefill.calibracao_valida_ate
    ) {
      return;
    }
    setDraft((current) => {
      if (current.instrumento || current.calibracao_valida_ate) {
        return current;
      }
      return {
        ...current,
        instrumento: latestEquipmentPrefill.instrumento,
        calibracao_valida_ate: latestEquipmentPrefill.calibracao_valida_ate,
      };
    });
  }, [latestEquipmentPrefill]);

  const getCellError = (index: number, key: string): string | undefined => {
    const rowErrors = errors.medicoes_atmosfericas;
    if (!Array.isArray(rowErrors)) return undefined;
    const cell = (rowErrors[index] as Record<string, { message?: unknown }>)?.[
      key
    ];
    return typeof cell?.message === 'string' ? cell.message : undefined;
  };

  const submitAppendOnly = async () => {
    if (!ptId || appendLockRef.current) return;
    if (
      !draft.hora ||
      !draft.tipo ||
      !draft.instrumento.trim() ||
      !draft.calibracao_valida_ate?.trim() ||
      [draft.oxigenio, draft.inflamaveis_lel, draft.co, draft.h2s].some((v) =>
        Number.isNaN(v),
      )
    ) {
      toast.error('Preencha todos os campos da medição antes de registrar.');
      return;
    }
    appendLockRef.current = true;
    setAppending(true);
    try {
      await ptsService.appendAtmosphericReading(ptId, {
        id: draft.id,
        tipo: draft.tipo,
        hora: draft.hora,
        oxigenio: draft.oxigenio,
        inflamaveis_lel: draft.inflamaveis_lel,
        co: draft.co,
        h2s: draft.h2s,
        instrumento: draft.instrumento.trim(),
        calibracao_valida_ate: draft.calibracao_valida_ate,
      });
      toast.success('Medição atmosférica registrada.');
      setDraft(
        buildEmptyReading(defaultAppendTipo, currentUserName, {
          instrumento: draft.instrumento.trim(),
          calibracao_valida_ate: draft.calibracao_valida_ate,
        }),
      );
      onReadingAppended?.();
    } catch (error) {
      const message =
        (error as { response?: { data?: { message?: string } } })?.response
          ?.data?.message || 'Erro ao registrar medição.';
      toast.error(message);
    } finally {
      appendLockRef.current = false;
      setAppending(false);
    }
  };

  const renderFormFieldCell = (
    column: (typeof READING_COLUMNS)[number],
    index: number,
    isPersistedRow: boolean,
  ) => {
    const fieldName = `medicoes_atmosfericas.${index}.${column.key}` as const;
    const hasErr = Boolean(getCellError(index, column.key));

    if (column.kind === 'select-tipo') {
      return (
        <select
          {...register(fieldName)}
          disabled={isPersistedRow}
          aria-labelledby={`pt-atmospheric-column-${column.key}`}
          className={cellInputClass(hasErr, isPersistedRow)}
        >
          <option value="inicial">Inicial (antes da entrada)</option>
          <option value="durante">Durante o trabalho</option>
        </select>
      );
    }

    if (column.key === 'responsavel') {
      const savedName = watchedReadings[index]?.responsavel || currentUserName || 'Definido pelo sistema';
      return (
        <input
          type="text"
          readOnly
          disabled
          value={savedName}
          aria-labelledby={`pt-atmospheric-column-${column.key}`}
          className={cellInputClass(false, true)}
        />
      );
    }

    const inputType =
      column.kind === 'number'
        ? 'number'
        : column.kind === 'date'
          ? 'date'
          : 'text';
    return (
      <input
        {...register(
          fieldName,
          column.kind === 'number' ? { valueAsNumber: true } : undefined,
        )}
        type={inputType}
        step={column.kind === 'number' ? 'any' : undefined}
        readOnly={isPersistedRow}
        aria-labelledby={`pt-atmospheric-column-${column.key}`}
        placeholder={column.placeholder}
        className={cellInputClass(hasErr, isPersistedRow)}
      />
    );
  };

  return (
    <div className="ds-form-section">
      <h2 className="mb-2 flex items-center gap-2 text-lg font-semibold text-[var(--ds-color-text-primary)]">
        Medições Atmosféricas (NR-33)
        <span className="h-2 w-2 rounded-full bg-[var(--ds-color-warning)]"></span>
      </h2>
      <p className="mb-2 text-sm text-[var(--ds-color-text-primary)]">
        Registre os valores medidos antes da entrada (pelo supervisor de entrada) e durante o trabalho (por supervisor ou vigia). Leituras registradas não podem ser apagadas nem editadas.
      </p>
      <p className="mb-5 text-xs font-medium text-[var(--ds-color-text-secondary)]">
        Limites aceitos: {formatPetAirLimitsSummary(limits)}
      </p>

      {(!readOnly || fields.length > 0) && (
        <div className="space-y-3">
          {displayMode === 'vigia-readonly' ? (
            <VigiaReadonlyReadingsList
              fields={fields}
              readings={watchedReadings}
              limits={limits}
              ptStartDate={ptStartDate}
            />
          ) : (
            <ResponsiveDataList
            items={fields}
            getKey={(field) => field.id}
            mobileClassName="grid min-w-0 gap-3"
            desktop={() => (
              <div className="overflow-x-auto" aria-label="Medições atmosféricas em tabela">
                <table className="w-full min-w-[920px] text-left text-xs">
                  <thead>
                    <tr className="text-[var(--ds-color-text-secondary)]">
                      {READING_COLUMNS.map((column) => (
                        <th
                          key={column.key}
                          id={`pt-atmospheric-column-${column.key}`}
                          scope="col"
                          className="px-2 py-1.5 font-semibold"
                        >
                          {column.label}
                        </th>
                      ))}
                      <th className="px-2 py-1.5 font-semibold">Status</th>
                      <th className="w-10 px-2 py-1.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {fields.map((field, index) => {
                      const persisted = Boolean(watchedReadings[index]?.registrado_em);
                      const rowLocked = readOnly || persisted || hasPersistedSignatures;
                      const rowReading = watchedReadings[index] ?? {};
                      return (
                        <tr key={field.id}>
                          {READING_COLUMNS.map((column) => (
                            <td key={column.key} className="px-2 py-1.5 align-top">
                              {renderFormFieldCell(column, index, rowLocked)}
                              {getCellError(index, column.key) && (
                                <p className="mt-1 text-[10px] text-[var(--ds-color-danger)]">
                                  {getCellError(index, column.key)}
                                </p>
                              )}
                            </td>
                          ))}
                          <td className="px-2 py-2 align-top">
                            <ReadingStatusPill reading={rowReading} limits={limits} />
                          </td>
                          <td className="px-2 py-1.5 align-top">
                            {!rowLocked ? (
                              <button
                                type="button"
                                onClick={() => remove(index)}
                                aria-label="Remover medição"
                                className="rounded-md px-2 py-1 text-sm text-[var(--ds-color-text-muted)] hover:text-[var(--ds-color-danger)]"
                              >
                                ×
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            mobile={(field, index) => {
              const persisted = Boolean(watchedReadings[index]?.registrado_em);
              const rowLocked = readOnly || persisted || hasPersistedSignatures;
              const rowReading = watchedReadings[index] ?? {};
              return (
                <article
                  className="min-w-0 rounded-lg border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-3"
                  aria-label={`Medição atmosférica ${index + 1}`}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--ds-color-text-secondary)]">
                      Medição #{index + 1}
                    </span>
                    <ReadingStatusPill reading={rowReading} limits={limits} />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    {READING_COLUMNS.map((column) => (
                      <div
                        key={`${field.id}-${column.key}`}
                        className={cn(
                          'min-w-0 text-xs font-semibold text-[var(--ds-color-text-secondary)]',
                          (column.key === 'instrumento' ||
                            column.key === 'responsavel' ||
                            column.key === 'tipo') &&
                            'col-span-2',
                        )}
                      >
                        <span className="mb-1 block">{column.label}</span>
                        {renderFormFieldCell(column, index, rowLocked)}
                        {getCellError(index, column.key) ? (
                          <span className="mt-1 block text-[10px] text-[var(--ds-color-danger)]">
                            {getCellError(index, column.key)}
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                  {!rowLocked ? (
                    <button
                      type="button"
                      onClick={() => remove(index)}
                      className="mt-3 min-h-11 w-full rounded-md border border-[color:var(--ds-color-danger)]/30 px-3 text-sm font-semibold text-[var(--ds-color-danger)]"
                    >
                      Remover medição
                    </button>
                  ) : null}
                </article>
              );
            }}
          />
          )}
          {fields.length === 0 && (
            <p className="text-xs text-[var(--ds-color-text-muted)]">
              Nenhuma medição registrada até o momento.
            </p>
          )}
          {!ptId && !readOnly && !hasPersistedSignatures && (
            <button
              type="button"
              onClick={() =>
                append(
                  buildEmptyReading(
                    'inicial',
                    currentUserName,
                    latestEquipmentPrefill,
                  ),
                )
              }
              className="rounded-lg border border-[var(--ds-color-border-default)] px-4 py-2 text-sm font-semibold text-[var(--ds-color-text-primary)] hover:bg-[color:var(--ds-color-surface-muted)]/40"
            >
              + Adicionar medição
            </button>
          )}
        </div>
      )}

      {canAppendReadings && ptId ? (
        <div className="mt-4 rounded-lg border border-[var(--ds-color-border-default)] bg-[color:var(--ds-color-surface-muted)]/14 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-[var(--ds-color-text-primary)]">
              Registrar nova medição (somente acréscimo)
            </p>
            <ReadingStatusPill reading={draft} limits={limits} />
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {READING_COLUMNS.filter((c) => c.key !== 'responsavel').map((column) => (
              <div key={column.key}>
                <label
                  htmlFor={`pt-draft-${column.key}`}
                  className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-[var(--ds-color-text-secondary)]"
                >
                  {column.label}
                </label>
                {column.kind === 'select-tipo' ? (
                  <select
                    id={`pt-draft-${column.key}`}
                    value={draft.tipo || defaultAppendTipo}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        tipo: event.target.value as 'inicial' | 'durante',
                      }))
                    }
                    className={cellInputClass(false)}
                  >
                    <option value="inicial">Inicial (antes da entrada)</option>
                    <option value="durante">Durante o trabalho</option>
                  </select>
                ) : (
                  <input
                    id={`pt-draft-${column.key}`}
                    type={
                      column.kind === 'number'
                        ? 'number'
                        : column.kind === 'date'
                          ? 'date'
                          : 'text'
                    }
                    step={column.kind === 'number' ? 'any' : undefined}
                    value={
                      typeof draft[column.key] === 'number'
                        ? Number.isNaN(draft[column.key] as number)
                          ? ''
                          : String(draft[column.key])
                        : String(draft[column.key] ?? '')
                    }
                    onChange={(event) => {
                      const raw = event.target.value;
                      setDraft((current) => ({
                        ...current,
                        [column.key]:
                          column.kind === 'number'
                            ? raw === ''
                              ? Number.NaN
                              : Number(raw)
                            : raw,
                      }));
                    }}
                    placeholder={column.placeholder}
                    className={cellInputClass(false)}
                  />
                )}
              </div>
            ))}
            <div>
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-[var(--ds-color-text-secondary)]">
                Medido por
              </span>
              <input
                type="text"
                readOnly
                disabled
                value={currentUserName || 'Usuário autenticado'}
                className={cellInputClass(false, true)}
              />
            </div>
          </div>
          <button
            type="button"
            onClick={() => void submitAppendOnly()}
            disabled={appending}
            className="mt-4 rounded-lg bg-[var(--ds-color-action-primary)] px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {appending ? 'Registrando...' : 'Registrar medição'}
          </button>
        </div>
      ) : readOnly ? (
        <p className="mt-3 text-sm text-[var(--ds-color-text-muted)]">
          {readOnlyNotice}
        </p>
      ) : null}
    </div>
  );
};

export default AtmosphericReadingsSection;
