import type {
  GovernedPdfAccessAvailability,
  GovernedPdfAccessResponse,
} from '@/lib/api/generated/governed-contracts.client';

/** @deprecated Use GovernedPdfAccessAvailability do cliente gerado. */
export type GovernedPdfAvailability = GovernedPdfAccessAvailability;

/**
 * Subset mínimo de GovernedPdfAccessResponse usado pelo helper de
 * consumo. Derivado do schema gerado para evitar drift.
 */
export type GovernedPdfAccessLike = Pick<
  GovernedPdfAccessResponse,
  'hasFinalPdf' | 'availability' | 'url' | 'message'
>;

export type GovernedPdfConsumptionAction = 'download' | 'print';

export type GovernedPdfConsumptionResolution =
  | {
      mode: 'governed_url';
      url: string;
    }
  | {
      mode: 'blocked';
      message: string;
    }
  | {
      mode: 'draft_preview';
      message: string;
    };

function getActionLabel(action: GovernedPdfConsumptionAction): string {
  return action === 'print' ? 'impressão' : 'download';
}

export function resolveGovernedPdfConsumption(
  access: GovernedPdfAccessLike,
  options: {
    action: GovernedPdfConsumptionAction;
    documentLabel: string;
  },
): GovernedPdfConsumptionResolution {
  if (access.hasFinalPdf) {
    if (access.availability === 'ready' && access.url) {
      return {
        mode: 'governed_url',
        url: access.url,
      };
    }

    return {
      mode: 'blocked',
      message:
        access.message ||
        `PDF final da ${options.documentLabel} indisponível para ${getActionLabel(options.action)}. A cópia oficial não será recriada localmente.`,
    };
  }

  if (access.availability !== 'not_emitted' || access.url) {
    return {
      mode: 'blocked',
      message:
        access.message ||
        `O acesso ao PDF da ${options.documentLabel} está inconsistente; nenhuma cópia local será gerada.`,
    };
  }

  return {
    mode: 'draft_preview',
    message:
      access.message ||
      `PDF final da ${options.documentLabel} ainda não foi emitido. Gerando prévia local com marca d’água para ${getActionLabel(options.action)}.`,
  };
}
