import React, { useMemo, useRef, useState } from 'react';
import { type Path, useFieldArray, useFormContext, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { safeExternalArtifactUrl } from '@/lib/security/safe-external-url';
import {
  PT_CHECKLIST_CATALOG,
  classifyPtChecklistItem,
  findPtQuestionDefinition,
  isPtQuestionRequired,
  normalizePtAnswerText,
  type PtChecklistFieldName,
  type PtChecklistItemLike,
  type PtQuestionDefinition,
} from '@/lib/pt-checklist-rules';
import type { PtFormData } from './pt-schema-and-data';
import { StatusPill } from '@/components/ui/status-pill';
import { ptsService, type PtChecklistAttachmentField } from '@/services/ptsService';
import { showApiError } from '@/lib/error-handler';

type ChecklistResponse = 'Sim' | 'Não' | 'Não aplicável' | 'Ciente';
type SectionChecklistFieldName = Exclude<PtChecklistFieldName, 'analise_risco_rapida_checklist'>;
type AttachableChecklistFieldName = Exclude<
  SectionChecklistFieldName,
  'recomendacoes_gerais_checklist'
>;

interface ChecklistItem {
  id: string;
  pergunta: string;
  resposta?: 'Sim' | 'Não' | 'Não aplicável' | 'Ciente';
  justificativa?: string;
  anexo_nome?: string;
  anexo_ref?: string;
  allowNA?: boolean;
  optional?: boolean;
  section?: string;
}

interface ChecklistSectionProps {
  name: SectionChecklistFieldName;
  title: string;
  description: string;
  questions: ChecklistItem[];
  baseResponses: ChecklistResponse[];
  showJustificationOn?: ('Não' | 'Não aplicável')[];
  highlightedQuestionIds?: readonly string[];
  ptId?: string;
}

type JustificationFieldConfig = {
  visible: boolean;
  required: boolean;
  label: string;
  placeholder: string;
};

function resolveJustificationFieldConfig(
  def: PtQuestionDefinition | undefined,
  answer: string | undefined,
  parentIsNA: boolean,
  naBlockedByParent: boolean,
  showJustificationOn: readonly ('Não' | 'Não aplicável')[],
): JustificationFieldConfig {
  const normalized = normalizePtAnswerText(answer);
  if (!normalized || def?.kind === 'informative') {
    return { visible: false, required: false, label: '', placeholder: '' };
  }
  if (def?.kind === 'hazard' && !def.controlViaNextQuestionId && normalized === 'sim') {
    return {
      visible: true,
      required: true,
      label: def.controlMeasureLabel || 'Medida de controle',
      placeholder: 'Descreva a medida de controle adotada.',
    };
  }
  if (normalized === 'nao aplicavel' && !parentIsNA && !naBlockedByParent) {
    return {
      visible: true,
      required: true,
      label: 'Motivo (Não aplicável)',
      placeholder: 'Explique por que este item não se aplica.',
    };
  }
  if (
    normalized === 'nao' &&
    !def?.requiresCategoryOnYes &&
    def?.kind !== 'hazard' &&
    showJustificationOn.includes('Não')
  ) {
    return {
      visible: true,
      required: false,
      label: 'Justificativa (opcional)',
      placeholder: 'Registre o motivo da pendência (não desbloqueia a aprovação).',
    };
  }
  return { visible: false, required: false, label: '', placeholder: '' };
}

function ChecklistJustificationField({
  index,
  config,
  value,
  error,
  onChange,
}: {
  index: number;
  config: JustificationFieldConfig;
  value: string;
  error: string | null;
  onChange: (value: string) => void;
}) {
  if (!config.visible) return null;
  return (
    <div className="mt-3">
      <label
        htmlFor={`pt-checklist-just-${index}`}
        className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]"
      >
        {config.label}
        {config.required ? <span className="text-[var(--color-danger)]"> *</span> : null}
      </label>
      <textarea
        id={`pt-checklist-just-${index}`}
        aria-required={config.required}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `pt-checklist-just-error-${index}` : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        maxLength={2000}
        className={cn(
          'block w-full rounded-[var(--ds-radius-md)] border bg-[var(--ds-color-surface-base)] px-3 py-2 text-xs text-[var(--ds-color-text-primary)] motion-safe:transition-all focus:border-[var(--ds-color-focus)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-color-focus-ring)]',
          error
            ? 'border-[color:var(--ds-color-danger-border)] bg-[color:var(--ds-color-danger-subtle)]/40'
            : 'border-[var(--ds-color-border-default)]',
        )}
        placeholder={config.placeholder}
      />
      {error && (
        <p
          id={`pt-checklist-just-error-${index}`}
          role="alert"
          className="mt-2 text-xs text-[var(--color-danger)]"
        >
          {error}
        </p>
      )}
    </div>
  );
}

function ChecklistAttachmentControl({
  index,
  ptId,
  uploading,
  anexoNome,
  anexoRef,
  onUpload,
  onOpen,
}: {
  index: number;
  ptId?: string;
  uploading: boolean;
  anexoNome?: string;
  anexoRef?: string;
  onUpload: (file: File) => void;
  onOpen: () => void;
}) {
  const statusText = !ptId
    ? 'Anexos disponíveis após salvar a PT.'
    : uploading
      ? 'Enviando anexo...'
      : anexoNome
        ? `Arquivo: ${anexoNome}`
        : 'Nenhum arquivo — PDF, JPG, PNG ou WebP até 10 MB';

  return (
    <div className="mt-3">
      <label
        htmlFor={`pt-checklist-anexo-${index}`}
        className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]"
      >
        Anexo (opcional)
      </label>
      <input
        id={`pt-checklist-anexo-${index}`}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,.webp"
        disabled={!ptId || uploading}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onUpload(file);
        }}
        className="block w-full rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] px-3 py-2 text-xs text-[var(--ds-color-text-primary)] disabled:cursor-not-allowed disabled:opacity-60"
      />
      <p className="mt-1 text-[11px] text-[var(--color-text-muted)]">
        {statusText}
        {ptId && anexoRef && !uploading ? (
          <>
            {' '}
            <button
              type="button"
              onClick={onOpen}
              className="font-semibold text-[var(--ds-color-info)] hover:underline"
            >
              Ver anexo
            </button>
          </>
        ) : null}
      </p>
    </div>
  );
}

function resolveChecklistItemUiState(
  name: SectionChecklistFieldName,
  field: ChecklistItem,
  questions: ChecklistItem[],
  itemsById: Map<string, PtChecklistItemLike>,
  workConfined: boolean,
  showJustificationOn: readonly ('Não' | 'Não aplicável')[],
) {
  const questionInfo = questions.find((q) => q.id === field.id);
  const def = findPtQuestionDefinition(name, field.id);
  const prompt = questionInfo?.pergunta ?? field.pergunta;
  const isRequired = isPtQuestionRequired(name, def, itemsById);
  const parentAnswer = def?.dependsOn
    ? normalizePtAnswerText(itemsById.get(def.dependsOn.questionId)?.resposta)
    : '';
  const parentIsNA = Boolean(
    def?.dependsOn && parentAnswer === normalizePtAnswerText(def.dependsOn.notApplicableWhenAnswer),
  );
  const naBlockedByParent = Boolean(
    def?.dependsOn && parentAnswer === normalizePtAnswerText(def.dependsOn.requiredWhenAnswer),
  );
  const classification = classifyPtChecklistItem(name, field, {
    pt: { espaco_confinado: workConfined },
    itemsById,
    allowUnknownAsControl: true,
  });
  const justificationConfig = resolveJustificationFieldConfig(
    def,
    field.resposta,
    parentIsNA,
    naBlockedByParent,
    showJustificationOn,
  );
  const showControlBlockedHint =
    field.resposta === 'Não' &&
    (def?.kind === 'control' || def?.kind === 'conditional') &&
    !def?.requiresCategoryOnYes;
  const showHotWorkConfinedAlert =
    Boolean(def?.requiresCategoryOnYes) && field.resposta === 'Sim' && !workConfined;
  const showDependencyNaAlert = Boolean(
    naBlockedByParent &&
    normalizePtAnswerText(field.resposta) === 'nao aplicavel' &&
    classification.blockerReason,
  );

  return {
    prompt,
    isRequired,
    classification,
    justificationConfig,
    showControlBlockedHint,
    showHotWorkConfinedAlert,
    showDependencyNaAlert,
  };
}

const ChecklistSection: React.FC<ChecklistSectionProps> = ({
  name,
  title,
  description,
  questions,
  baseResponses,
  showJustificationOn = ['Não aplicável'],
  highlightedQuestionIds,
  ptId,
}) => {
  const {
    control,
    formState: { errors },
    getValues,
    setValue,
  } = useFormContext<PtFormData>();
  const [uploadingIndex, setUploadingIndex] = useState<number | null>(null);
  const uploadLockRef = useRef(false);
  const { fields } = useFieldArray({ control, name });
  const watchedItems = useWatch({ control, name }) as ChecklistItem[] | undefined;
  const workConfined = useWatch({ control, name: 'espaco_confinado' });
  const currentItems = useMemo(
    () => watchedItems ?? (getValues(name) as ChecklistItem[] | undefined) ?? [],
    [getValues, name, watchedItems],
  );

  const itemsById = useMemo(() => {
    const map = new Map<string, PtChecklistItemLike>();
    currentItems.forEach((entry) => {
      if (entry?.id) map.set(entry.id, entry);
    });
    return map;
  }, [currentItems]);

  const highlightedSet = useMemo(
    () => new Set(highlightedQuestionIds ?? []),
    [highlightedQuestionIds],
  );

  const answeredCount = currentItems.filter((item) => item?.resposta).length;
  const totalCount = currentItems.length || fields.length;

  type ChecklistItemError = {
    resposta?: { message?: unknown };
    justificativa?: { message?: unknown };
  };

  const getError = (index: number, fieldName: 'resposta' | 'justificativa') => {
    const sectionErrors = errors[name] as unknown;
    if (!Array.isArray(sectionErrors)) return null;
    const itemError = sectionErrors[index];
    if (!itemError || typeof itemError !== 'object') return null;
    const message = (itemError as ChecklistItemError)[fieldName]?.message;
    return typeof message === 'string' ? message : null;
  };

  const hasAttachmentField = (
    fieldName: SectionChecklistFieldName,
  ): fieldName is AttachableChecklistFieldName => fieldName.startsWith('trabalho_');

  const handleAttachmentUpload = async (index: number, file: File) => {
    if (!ptId || !hasAttachmentField(name)) return;
    if (uploadLockRef.current) return;
    const MAX_SIZE_MB = 10;
    if (file.size > MAX_SIZE_MB * 1024 * 1024) {
      toast.error(`O arquivo deve ter no máximo ${MAX_SIZE_MB}MB.`);
      return;
    }
    uploadLockRef.current = true;
    setUploadingIndex(index);
    try {
      const result = await ptsService.attachChecklistItemFile(
        ptId,
        name as PtChecklistAttachmentField,
        index,
        file,
      );
      setValue(`${name}.${index}.anexo_nome` as Path<PtFormData>, result.anexoNome, {
        shouldValidate: true,
      });
      setValue(`${name}.${index}.anexo_ref` as Path<PtFormData>, result.anexoReference, {
        shouldValidate: true,
      });
      toast.success('Anexo enviado.');
    } catch (error) {
      const message =
        (error as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        'Erro ao enviar o anexo.';
      toast.error(message);
    } finally {
      uploadLockRef.current = false;
      setUploadingIndex(null);
    }
  };

  const handleOpenAttachment = async (index: number) => {
    if (!ptId || !hasAttachmentField(name)) return;
    try {
      const access = await ptsService.getChecklistItemAttachmentAccess(
        ptId,
        name as PtChecklistAttachmentField,
        index,
      );
      if (access.url) {
        const safeUrl = safeExternalArtifactUrl(access.url);
        if (!safeUrl) {
          toast.error('Anexo bloqueado pela política de segurança.');
          return;
        }
        window.open(safeUrl, '_blank', 'noopener,noreferrer');
      } else {
        toast.error('Anexo registrado, mas indisponível no momento.');
      }
    } catch (error) {
      showApiError(error, 'Não foi possível abrir o anexo.');
    }
  };

  const handleResponseSelect = (
    index: number,
    itemId: string,
    responseValue: ChecklistResponse,
  ) => {
    setValue(`${name}.${index}.resposta` as Path<PtFormData>, responseValue as never, {
      shouldValidate: true,
    });
    const dependentDef = PT_CHECKLIST_CATALOG[name].find(
      (candidate) => candidate.dependsOn?.questionId === itemId,
    );
    if (!dependentDef?.dependsOn) return;
    const domainItems = (getValues(name) as ChecklistItem[] | undefined) ?? [];
    const depIndex = domainItems.findIndex((entry) => entry?.id === dependentDef.id);
    if (depIndex < 0) return;

    if (responseValue === dependentDef.dependsOn.notApplicableWhenAnswer) {
      setValue(`${name}.${depIndex}.resposta` as Path<PtFormData>, 'Não aplicável' as never, {
        shouldValidate: true,
      });
      return;
    }

    const depItem = domainItems[depIndex];
    if (
      responseValue === dependentDef.dependsOn.requiredWhenAnswer &&
      depItem?.resposta === 'Não aplicável'
    ) {
      setValue(`${name}.${depIndex}.resposta` as Path<PtFormData>, undefined as never, {
        shouldValidate: true,
      });
    }
  };

  const sectionOf = (index: number): string | undefined => {
    const item = currentItems[index];
    if (!item) return undefined;
    const questionInfo = questions.find((q) => q.id === item.id);
    return questionInfo?.section ?? item.section;
  };

  const hasSections = fields.some((_, index) => Boolean(sectionOf(index)));
  const sectionOrder: string[] = [];
  const indicesBySection = new Map<string, number[]>();
  fields.forEach((_, index) => {
    const section = sectionOf(index) ?? '';
    if (!indicesBySection.has(section)) {
      indicesBySection.set(section, []);
      sectionOrder.push(section);
    }
    indicesBySection.get(section)!.push(index);
  });

  const renderItem = (index: number) => {
    const baseField = fields[index];
    const field = currentItems[index];
    if (!baseField || !field) return null;
    const {
      prompt,
      isRequired,
      classification,
      justificationConfig,
      showControlBlockedHint,
      showHotWorkConfinedAlert,
      showDependencyNaAlert,
    } = resolveChecklistItemUiState(
      name,
      field,
      questions,
      itemsById,
      Boolean(workConfined),
      showJustificationOn,
    );
    const responseError = getError(index, 'resposta');
    const justificationError = getError(index, 'justificativa');

    return (
      <div
        key={baseField.id}
        className="rounded-[var(--ds-radius-lg)] border border-[var(--ds-color-border-default)] bg-[color:var(--ds-color-surface-muted)]/14 p-4"
      >
        <fieldset
          className="min-w-0"
          aria-required={isRequired}
          aria-describedby={responseError ? `pt-checklist-error-${index}` : undefined}
        >
          <legend className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[var(--ds-color-text-primary)]">
            <span>
              {prompt}
              {isRequired && (
                <span className="text-[var(--color-danger)]" aria-hidden="true">
                  {' '}
                  *
                </span>
              )}
            </span>
            {highlightedSet.has(field.id) ? (
              <StatusPill tone="warning">Ponto crítico</StatusPill>
            ) : null}
          </legend>

          <div className="mt-3 flex flex-wrap gap-4">
            {baseResponses.map((responseValue) => (
              <label
                key={responseValue}
                className="flex items-center gap-2 text-sm text-[var(--ds-color-text-primary)]"
              >
                <input
                  type="radio"
                  name={`${name}-${index}`}
                  checked={field.resposta === responseValue}
                  required={isRequired}
                  aria-describedby={responseError ? `pt-checklist-error-${index}` : undefined}
                  onChange={() => handleResponseSelect(index, field.id, responseValue)}
                  className="h-4 w-4 text-[var(--color-primary)] focus:ring-[var(--color-primary)]"
                />
                <span>{responseValue}</span>
              </label>
            ))}
          </div>

          {responseError && (
            <p
              id={`pt-checklist-error-${index}`}
              role="alert"
              className="mt-2 text-xs text-[var(--color-danger)]"
            >
              {responseError}
            </p>
          )}

          {classification.isLegacy && (
            <p className="mt-2 text-xs font-medium text-[var(--ds-color-warning)]">
              Item do modelo anterior. Emita uma nova PT antes da aprovação.
            </p>
          )}

          {showHotWorkConfinedAlert && (
            <p role="alert" className="mt-2 text-xs font-medium text-[var(--color-danger)]">
              {classification.blockerReason}
            </p>
          )}

          {showDependencyNaAlert && (
            <p role="alert" className="mt-2 text-xs font-medium text-[var(--color-danger)]">
              {classification.blockerReason}
            </p>
          )}

          {showControlBlockedHint && (
            <p className="mt-2 text-xs text-[var(--color-danger)]">
              A resposta &quot;Não&quot; bloqueia a aprovação da PT. Se este item não se aplicar,
              marque &quot;Não aplicável&quot; e informe o motivo.
            </p>
          )}

          <ChecklistJustificationField
            index={index}
            config={justificationConfig}
            value={field.justificativa || ''}
            error={justificationError}
            onChange={(value) =>
              setValue(`${name}.${index}.justificativa` as Path<PtFormData>, value as never, {
                shouldValidate: true,
              })
            }
          />

          {hasAttachmentField(name) && (
            <ChecklistAttachmentControl
              index={index}
              ptId={ptId}
              uploading={uploadingIndex === index}
              anexoNome={field.anexo_nome}
              anexoRef={field.anexo_ref}
              onUpload={(file) => void handleAttachmentUpload(index, file)}
              onOpen={() => void handleOpenAttachment(index)}
            />
          )}
        </fieldset>
      </div>
    );
  };

  return (
    <div className="ds-form-section">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-[var(--ds-color-text-primary)]">{title}</h2>
        <StatusPill tone={answeredCount === totalCount ? 'success' : 'warning'}>
          {answeredCount}/{totalCount}
        </StatusPill>
      </div>
      <p className="mb-6 text-sm text-[var(--ds-color-text-primary)]">{description}</p>
      {hasSections ? (
        <div className="space-y-6">
          {sectionOrder.map((section) => (
            <div key={section || '__sem_secao__'} className="space-y-3">
              {section && (
                <h3 className="text-sm font-bold uppercase tracking-wide text-[var(--ds-color-text-primary)]">
                  {section}
                </h3>
              )}
              <div className="space-y-4">
                {indicesBySection.get(section)!.map((index) => renderItem(index))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4">{fields.map((_, index) => renderItem(index))}</div>
      )}
    </div>
  );
};

export default React.memo(ChecklistSection);
