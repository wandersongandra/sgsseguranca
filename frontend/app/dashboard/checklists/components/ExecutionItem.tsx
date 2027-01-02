import React from "react";
import Image from "next/image";
import { Camera, Plus, Trash2 } from "lucide-react";
import {
  UseFormRegister,
  UseFormRegisterReturn,
  UseFormWatch,
  UseFormSetValue,
} from "react-hook-form";
import {
  ChecklistFormData,
  ChecklistItemForm,
  ChecklistSubitemForm,
} from "../types";
import {
  deriveChecklistAggregateStatusFromSubitems,
  getChecklistStatusLabel,
  getDefaultChecklistStatusForResponseType,
  normalizeChecklistStatusForResponseType,
} from "../checklist-status";
import {
  createChecklistSubitemId,
  toAlphabeticalLabel,
} from "../hierarchy";
import { CHECKLIST_GOVERNED_PHOTO_REF_PREFIX } from "@/services/checklistsService";
import {
  blobToBoundedDataUrl,
  processMobileImages,
} from "@/lib/images/process-mobile-image";

type GovernedPhotoAccessState = "loading" | "ready" | "error";

type EditableTextProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  text: string | undefined;
  canEdit: boolean;
  fallback: string;
  textClassName: string;
  registration: UseFormRegisterReturn;
};

/** O texto do modelo só é lido; o que foi acrescentado aqui precisa ser escrito. */
function EditableText({
  text,
  canEdit,
  fallback,
  textClassName,
  registration,
  ...field
}: EditableTextProps) {
  const [editable] = React.useState(canEdit || !text?.trim());
  if (editable) return <textarea rows={2} {...field} {...registration} />;
  return (
    <>
      <input type="hidden" {...registration} />
      <div className={textClassName}>{text?.trim() || fallback}</div>
    </>
  );
}

interface ExecutionItemProps {
  item: ChecklistItemForm;
  index: number;
  /** Checklist criado do zero: os textos são de quem preenche. */
  canEditText?: boolean;
  register: UseFormRegister<ChecklistFormData>;
  watch: UseFormWatch<ChecklistFormData>;
  setValue?: UseFormSetValue<ChecklistFormData>;
  getPhotoValues?: (index: number) => string[];
  onUploadPhotos?: (index: number, files: File[]) => Promise<string[]>;
  resolvePhotoSrc?: (
    photo: string,
    itemIndex: number,
    photoIndex: number,
  ) => string;
  photoAccessStates?: Record<string, GovernedPhotoAccessState>;
  onRetryGovernedPhotoAccess?: (index: number, photoIndex: number) => void;
  onOpenGovernedPhoto?: (index: number, photoIndex: number) => void;
  onRemove?: (index: number) => void;
}

export const ExecutionItem = React.memo(
  ({
    item,
    index,
    canEditText = false,
    register,
    watch,
    setValue,
    getPhotoValues,
    onUploadPhotos,
    resolvePhotoSrc,
    photoAccessStates,
    onRetryGovernedPhotoAccess,
    onOpenGovernedPhoto,
    onRemove,
  }: ExecutionItemProps) => {
    const statusValue = watch(`itens.${index}.status`);
    const observacaoValue = watch(`itens.${index}.observacao`);
    const photoValues = watch(`itens.${index}.fotos`) || [];
    const watchedSubitems = watch(`itens.${index}.subitens`);
    const subitems = React.useMemo(
      () => watchedSubitems || [],
      [watchedSubitems],
    );
    const supportsSubitemStatus =
      item.tipo_resposta === "sim_nao" ||
      item.tipo_resposta === "sim_nao_na" ||
      item.tipo_resposta === "conforme";
    const hasAnswerableSubitems = supportsSubitemStatus && subitems.length > 0;
    const fileInputRef = React.useRef<HTMLInputElement | null>(null);
    const [photoProcessing, setPhotoProcessing] = React.useState(false);
    const [photoError, setPhotoError] = React.useState<string | null>(null);
    const choiceBaseClassName =
      "flex cursor-pointer items-center gap-1 rounded-[var(--ds-radius-sm)] border px-3 py-1.5 text-sm font-semibold motion-safe:transition-colors";
    const fieldClassName =
      "w-full rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] px-3 py-2 text-sm text-[var(--ds-color-text-primary)] focus:border-[var(--ds-color-focus)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-color-focus-ring)]";
    const derivedItemStatus = React.useMemo(
      () =>
        hasAnswerableSubitems
          ? deriveChecklistAggregateStatusFromSubitems(subitems, item.tipo_resposta)
          : normalizeChecklistStatusForResponseType(statusValue, item.tipo_resposta),
      [hasAnswerableSubitems, item.tipo_resposta, statusValue, subitems],
    );
    const isNegativeAssessment =
      derivedItemStatus === "nok" || derivedItemStatus === "nao";
    const requiresObservation =
      isNegativeAssessment && Boolean(item.exige_observacao_quando_nc);
    const requiresPhoto =
      isNegativeAssessment && Boolean(item.exige_foto_quando_nc);

    React.useEffect(() => {
      if (!setValue || !hasAnswerableSubitems || statusValue === derivedItemStatus) {
        return;
      }

      setValue(`itens.${index}.status`, derivedItemStatus, {
        shouldDirty: true,
      });
    }, [
      derivedItemStatus,
      hasAnswerableSubitems,
      index,
      setValue,
      statusValue,
    ]);

    const addSubitem = () => {
      if (!setValue) return;
      const next: ChecklistSubitemForm[] = [
        ...subitems,
        {
          id: createChecklistSubitemId(),
          texto: "",
          ordem: subitems.length + 1,
          status: supportsSubitemStatus
            ? getDefaultChecklistStatusForResponseType(item.tipo_resposta)
            : undefined,
          resposta: "",
          observacao: "",
        },
      ];
      setValue(`itens.${index}.subitens`, next, {
        shouldDirty: true,
        shouldTouch: true,
      });
    };

    const removeSubitem = (subitemIndex: number) => {
      if (!setValue) return;
      const next = subitems
        .filter((_, currentIndex) => currentIndex !== subitemIndex)
        .map((subitem, currentIndex) => ({
          ...subitem,
          ordem: currentIndex + 1,
        }));
      setValue(`itens.${index}.subitens`, next, {
        shouldDirty: true,
        shouldTouch: true,
      });
    };

    const handleAddPhotos = async (
      event: React.ChangeEvent<HTMLInputElement>,
    ) => {
      if (!setValue || photoProcessing) return;

      const files = Array.from(event.target.files || []);
      if (!files.length) return;

      try {
        setPhotoProcessing(true);
        setPhotoError(null);
        const encodedPhotos = onUploadPhotos
          ? await onUploadPhotos(index, files)
          : await processMobileImages(files, {
              maxFiles: Math.max(0, 6 - (getPhotoValues?.(index) ?? photoValues).length),
            }).then(async ({ processed }) => {
              const encoded: string[] = [];
              for (const entry of processed) {
                encoded.push(await blobToBoundedDataUrl(entry.file));
              }
              return encoded;
            });

        // Merge no instante da conclusão, sem sobrescrever remoções/adições
        // ocorridas enquanto a câmera e o upload estavam ativos.
        const nextPhotos = [...(getPhotoValues?.(index) ?? photoValues)];
        encodedPhotos.forEach((photo) => {
          if (!nextPhotos.includes(photo)) nextPhotos.push(photo);
        });
        setValue(`itens.${index}.fotos`, nextPhotos, {
          shouldDirty: true,
          shouldTouch: true,
        });
      } catch (error) {
        setPhotoError(
          error instanceof Error
            ? error.message
            : "Não foi possível adicionar as fotos.",
        );
      } finally {
        setPhotoProcessing(false);
        event.target.value = "";
      }
    };

    const handleRemovePhoto = (photoIndex: number) => {
      if (!setValue) {
        return;
      }

      setValue(
        `itens.${index}.fotos`,
        (getPhotoValues?.(index) ?? photoValues).filter(
          (_, currentIndex) => currentIndex !== photoIndex,
        ),
        {
          shouldDirty: true,
          shouldTouch: true,
        },
      );
    };

    const choiceBtn = (
      name: Parameters<typeof register>[0],
      selectedValue: string | undefined,
      value: string,
      label: string,
      activeClass: string,
    ) => (
      <label
        key={value}
        className={`${choiceBaseClassName} has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-[var(--ds-color-action-primary)] ${
          selectedValue === value
            ? activeClass
            : "border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] text-[var(--ds-color-text-secondary)] hover:bg-[var(--ds-color-surface-muted)]/40"
        }`}
      >
        <input
          type="radio"
          value={value}
          {...register(name)}
          className="sr-only"
        />
        {label}
      </label>
    );

    const renderChoiceGroup = (
      name: Parameters<typeof register>[0],
      selectedValue: string | undefined,
      tipoResposta: ChecklistItemForm["tipo_resposta"],
    ) => {
      if (tipoResposta === "sim_nao_na" || !tipoResposta) {
        return (
          <div className="flex flex-wrap gap-2">
            {choiceBtn(
              name,
              selectedValue,
              "sim",
              "Sim",
              "border-transparent bg-[var(--ds-color-success-subtle)] text-[var(--ds-color-success)] ring-2 ring-[color:var(--ds-color-success)]/35",
            )}
            {choiceBtn(
              name,
              selectedValue,
              "nao",
              "Não",
              "border-transparent bg-[var(--ds-color-danger-subtle)] text-[var(--ds-color-danger)] ring-2 ring-[color:var(--ds-color-danger)]/35",
            )}
            {choiceBtn(
              name,
              selectedValue,
              "na",
              "N/A",
              "border-transparent bg-[var(--ds-color-surface-muted)] text-[var(--ds-color-text-secondary)] ring-2 ring-[var(--ds-color-border-default)]",
            )}
          </div>
        );
      }

      if (tipoResposta === "sim_nao") {
        return (
          <div className="flex flex-wrap gap-2">
            {choiceBtn(
              name,
              selectedValue,
              "sim",
              "Sim",
              "border-transparent bg-[var(--ds-color-success-subtle)] text-[var(--ds-color-success)] ring-2 ring-[color:var(--ds-color-success)]/35",
            )}
            {choiceBtn(
              name,
              selectedValue,
              "nao",
              "Não",
              "border-transparent bg-[var(--ds-color-danger-subtle)] text-[var(--ds-color-danger)] ring-2 ring-[color:var(--ds-color-danger)]/35",
            )}
          </div>
        );
      }

      if (tipoResposta === "conforme") {
        return (
          <div className="flex flex-wrap gap-2">
            {choiceBtn(
              name,
              selectedValue,
              "ok",
              "Conforme",
              "border-transparent bg-[var(--ds-color-success-subtle)] text-[var(--ds-color-success)] ring-2 ring-[color:var(--ds-color-success)]/35",
            )}
            {choiceBtn(
              name,
              selectedValue,
              "nok",
              "NC",
              "border-transparent bg-[var(--ds-color-danger-subtle)] text-[var(--ds-color-danger)] ring-2 ring-[color:var(--ds-color-danger)]/35",
            )}
            {choiceBtn(
              name,
              selectedValue,
              "na",
              "N/A",
              "border-transparent bg-[var(--ds-color-surface-muted)] text-[var(--ds-color-text-secondary)] ring-2 ring-[var(--ds-color-border-default)]",
            )}
          </div>
        );
      }

      return null;
    };

    return (
      <div className="rounded-[var(--ds-radius-lg)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-muted)]/22 p-4 hover:border-[var(--ds-color-warning-border)]">
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex-1 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <label className="text-xs font-semibold uppercase tracking-wide text-[var(--ds-color-text-muted)]">
                Item de verificação
              </label>
              <button
                type="button"
                onClick={() => onRemove?.(index)}
                className="rounded-[var(--ds-radius-sm)] p-1 text-[var(--ds-color-danger)] motion-safe:transition-colors hover:bg-[var(--ds-color-danger-subtle)]"
                title="Remover item"
                aria-label={`Remover item ${index + 1}: ${item.item?.trim() || "sem descrição"}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <EditableText
              text={item.item}
              canEdit={canEditText}
              fallback="Item sem descrição"
              textClassName="rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] px-3 py-3 text-sm leading-relaxed text-[var(--ds-color-text-primary)] whitespace-pre-wrap break-words"
              registration={register(`itens.${index}.item`)}
              className={fieldClassName}
              aria-label={`Texto do item ${index + 1}`}
              placeholder="Ex: A área possui condições adequadas?"
            />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[var(--ds-color-text-muted)]">
                Tipo: {item.tipo_resposta?.replaceAll("_", "/") || "sim/nao/na"}
              </span>
              {item.peso > 1 && (
                <span className="inline-block rounded-[var(--ds-radius-sm)] bg-[var(--ds-color-warning-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ds-color-warning)]">
                  Peso: {item.peso}
                </span>
              )}
              {item.obrigatorio && (
                <span className="inline-block rounded-[var(--ds-radius-sm)] bg-[var(--ds-color-danger-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ds-color-danger)]">
                  Obrigatório
                </span>
              )}
              {item.criticidade ? (
                <span className="inline-block rounded-[var(--ds-radius-sm)] bg-[var(--ds-color-primary-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ds-color-action-primary)]">
                  Criticidade: {item.criticidade}
                </span>
              ) : null}
              {item.bloqueia_operacao_quando_nc ? (
                <span className="inline-block rounded-[var(--ds-radius-sm)] bg-[var(--ds-color-danger-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ds-color-danger)]">
                  Bloqueia operação quando NC
                </span>
              ) : null}
            </div>
          </div>

          <div className="sm:ml-2">
            {hasAnswerableSubitems ? (
              <div className="rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-base)] px-3 py-2 text-right">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--ds-color-text-muted)]">
                  Status calculado pelos subitens
                </p>
                <p className="text-sm font-semibold text-[var(--ds-color-text-primary)]">
                  {getChecklistStatusLabel(derivedItemStatus, item.tipo_resposta)}
                </p>
              </div>
            ) : (
              renderChoiceGroup(
                `itens.${index}.status`,
                typeof statusValue === "string" ? statusValue : undefined,
                item.tipo_resposta,
              )
            )}
          </div>
        </div>

        <div className="mb-3 rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-base)] p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ds-color-text-secondary)]">
              Subitens / alternativas
            </p>
            <button
              type="button"
              onClick={addSubitem}
              className="inline-flex shrink-0 items-center gap-1 rounded-[var(--ds-radius-sm)] border border-[var(--ds-color-border-default)] px-2 py-1 text-xs font-medium text-[var(--ds-color-text-secondary)] motion-safe:transition-colors hover:bg-[var(--ds-color-surface-muted)]"
            >
              <Plus className="h-3.5 w-3.5" />
              Adicionar
            </button>
          </div>
          <div className="space-y-2">
            {subitems.map((subitem, subitemIndex) => {
              const subitemStatus =
                typeof subitem?.status === "string" ? subitem.status : undefined;
              const subitemObservation = subitem?.observacao || "";
              const showSubitemObservation =
                subitemStatus === "nok" ||
                subitemStatus === "nao" ||
                Boolean(subitemObservation);

              return (
              <div
                key={subitem?.id ?? `subitem-${index}-${subitemIndex}`}
                className="rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-muted)]/16 p-3"
              >
                <div className="grid grid-cols-[auto,1fr,auto] items-center gap-2">
                  <span className="text-xs font-semibold text-[var(--ds-color-text-muted)]">
                    {toAlphabeticalLabel(subitemIndex)}
                  </span>
                  <EditableText
                    text={subitem?.texto}
                    canEdit={canEditText}
                    fallback="Subitem sem descrição"
                    textClassName="rounded-[var(--ds-radius-sm)] border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] px-3 py-2 text-sm leading-relaxed text-[var(--ds-color-text-primary)] whitespace-pre-wrap break-words"
                    registration={register(
                      `itens.${index}.subitens.${subitemIndex}.texto` as Parameters<
                        typeof register
                      >[0],
                    )}
                    className={fieldClassName}
                    aria-label={`Texto do subitem ${toAlphabeticalLabel(subitemIndex)} do item ${index + 1}`}
                    placeholder="Ex: Cobertura adequada"
                  />
                  <button
                    type="button"
                    onClick={() => removeSubitem(subitemIndex)}
                    className="rounded-[var(--ds-radius-sm)] p-1 text-[var(--ds-color-danger)] motion-safe:transition-colors hover:bg-[var(--ds-color-danger-subtle)]"
                    aria-label={`Remover subitem ${toAlphabeticalLabel(subitemIndex)} do item ${index + 1}: ${subitem?.texto?.trim() || "sem descrição"}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                {supportsSubitemStatus ? (
                  <div className="ml-6 mt-3 space-y-2">
                    {renderChoiceGroup(
                      `itens.${index}.subitens.${subitemIndex}.status` as Parameters<
                        typeof register
                      >[0],
                      subitemStatus,
                      item.tipo_resposta,
                    )}
                    {showSubitemObservation ? (
                      <input
                        {...register(
                          `itens.${index}.subitens.${subitemIndex}.observacao` as Parameters<
                            typeof register
                          >[0],
                        )}
                        placeholder="Observação do subitem..."
                        className={fieldClassName}
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
              );
            })}
            {!subitems.length ? (
              <p className="text-xs text-[var(--ds-color-text-muted)]">
                Sem subitens cadastrados para este item.
              </p>
            ) : null}
          </div>
        </div>

        {item.tipo_resposta === "texto" && (
          <textarea
            {...register(
              `itens.${index}.resposta` as Parameters<typeof register>[0],
            )}
            rows={3}
            placeholder="Resposta em texto livre..."
            className="mb-2 w-full rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] px-3 py-2 text-sm focus:border-[var(--ds-color-focus)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-color-focus-ring)]"
          />
        )}

        <div className="mt-2">
          <input
            {...register(`itens.${index}.observacao`)}
            placeholder={
              requiresObservation || statusValue === "nok" || statusValue === "nao"
                ? "Observação obrigatória para Não Conformidade..."
                : "Observações..."
            }
            className={`w-full rounded-[var(--ds-radius-md)] border px-3 py-2 text-sm text-[var(--ds-color-text-primary)] focus:outline-none ${
              (requiresObservation ||
                statusValue === "nok" ||
                statusValue === "nao") &&
              !observacaoValue
                ? "border-[var(--ds-color-danger-border)] bg-[var(--ds-color-danger-subtle)] placeholder:text-[var(--ds-color-danger)] focus:border-[var(--ds-color-danger)] focus:ring-2 focus:ring-[color:var(--ds-color-danger)]/25"
                : "border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] focus:border-[var(--ds-color-focus)] focus:ring-2 focus:ring-[var(--ds-color-focus-ring)]"
            }`}
          />
        </div>

        {item.acao_corretiva_imediata ? (
          <div className="mt-2 rounded-[var(--ds-radius-md)] border border-[var(--ds-color-warning-border)] bg-[var(--ds-color-warning-subtle)] px-3 py-2 text-xs text-[var(--ds-color-warning)]">
            <strong>Ação imediata:</strong> {item.acao_corretiva_imediata}
          </div>
        ) : null}

        <div className="mt-2 flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            multiple
            className="hidden"
            onChange={(event) => void handleAddPhotos(event)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={photoProcessing}
            className="flex items-center gap-1 text-xs text-[var(--ds-color-action-primary)] motion-safe:transition-colors hover:text-[var(--ds-color-action-primary-hover)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Camera className="h-3 w-3" />
            {photoProcessing
              ? "Processando fotos…"
              : photoValues.length
                ? `Adicionar Foto (${photoValues.length})`
                : "Adicionar Foto"}
          </button>
          {requiresPhoto && photoValues.length === 0 ? (
            <span className="text-xs font-semibold text-[var(--ds-color-danger)]">
              Foto obrigatória quando houver NC
            </span>
          ) : null}
        </div>

        {photoError ? (
          <p
            role="alert"
            className="mt-2 text-xs font-semibold text-[var(--ds-color-danger)]"
          >
            {photoError}
          </p>
        ) : null}

        {photoValues.length ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {photoValues.map((photo, photoIndex) => (
              <div
                key={`${index}-${photoIndex}`}
                className="relative h-16 w-16 overflow-hidden rounded-[var(--ds-radius-sm)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-base)]"
              >
                <Image
                  src={
                    resolvePhotoSrc?.(photo, index, photoIndex) ||
                    "/placeholder-image.png"
                  }
                  alt={`Foto ${photoIndex + 1} do item ${index + 1}`}
                  fill
                  className="object-cover"
                  sizes="64px"
                  unoptimized
                />
                <button
                  type="button"
                  onClick={() => handleRemovePhoto(photoIndex)}
                  className="absolute right-1 top-1 rounded-full bg-[color:var(--component-overlay)] px-1 text-[10px] font-semibold text-[var(--ds-color-text-inverse)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-color-focus)]"
                  aria-label={`Remover foto ${photoIndex + 1}`}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {photoValues.map((photo, photoIndex) => {
          const cacheKey = `item-${index}-${photoIndex}`;
          const photoUrl = resolvePhotoSrc?.(photo, index, photoIndex) || "";
          const accessState = photoAccessStates?.[cacheKey];
          const isGovernedPhoto =
            typeof photo === "string" &&
            photo.startsWith(CHECKLIST_GOVERNED_PHOTO_REF_PREFIX);

          if (!isGovernedPhoto) {
            return null;
          }

          return (
            <div
              key={`${index}-${photoIndex}-state`}
              className="mt-2 flex flex-wrap items-center gap-2 text-xs"
            >
              <span
                className={`font-medium ${
                  accessState === "error"
                    ? "text-[var(--ds-color-danger)]"
                    : accessState === "loading"
                      ? "text-[var(--ds-color-warning)]"
                      : "text-[var(--ds-color-text-muted)]"
                }`}
              >
                {accessState === "loading"
                  ? "Carregando acesso governado..."
                  : accessState === "error"
                    ? "Acesso governado indisponível."
                    : "Foto governada."}
              </span>
              {accessState === "ready" && photoUrl ? (
                <button
                  type="button"
                  onClick={() => onOpenGovernedPhoto?.(index, photoIndex)}
                  disabled={!onOpenGovernedPhoto}
                  className="rounded-[var(--ds-radius-sm)] border border-[var(--ds-color-border-default)] px-2 py-1 font-semibold text-[var(--ds-color-text-secondary)] motion-safe:transition-colors hover:bg-[var(--ds-color-surface-muted)]/24"
                >
                  Abrir foto
                </button>
              ) : null}
              {accessState === "error" ? (
                <button
                  type="button"
                  onClick={() =>
                    onRetryGovernedPhotoAccess?.(index, photoIndex)
                  }
                  className="rounded-[var(--ds-radius-sm)] border border-[var(--ds-color-warning-border)] px-2 py-1 font-semibold text-[var(--ds-color-warning)] motion-safe:transition-colors hover:bg-[var(--ds-color-warning-subtle)]/36"
                >
                  Recarregar
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  },
);

ExecutionItem.displayName = "ExecutionItem";
