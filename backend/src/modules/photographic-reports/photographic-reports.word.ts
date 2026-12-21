import JSZip from 'jszip';
import type {
  PhotographicReportDayResponse,
  PhotographicReportImageResponse,
  PhotographicReportResponse,
} from './photographic-reports.types';
import {
  PhotographicReportAreaStatus,
  PhotographicReportShift,
} from './entities/photographic-report.entity';
import {
  extractCompanyCnpj,
  resolveCompanyNameWithoutCnpj,
  resolveSafeDisplayName,
} from '../../shared/services/pdf-standard-jspdf';
import { PHOTOGRAPHIC_REPORT_AI_NOTICE } from './photographic-reports.renderer';

export type PhotographicReportWordImage = PhotographicReportImageResponse & {
  data_url: string | null;
  activity_date_label: string;
};

type BuildPhotographicReportWordBufferOptions = {
  /**
   * Empresa EMITENTE (o tenant). Antes chegava aqui preenchido com
   * `report.client_name`, atribuindo a emissão ao cliente.
   */
  companyIdentity: {
    razaoSocial: string | null;
    cnpj: string | null;
  };
  /** Empresa CLIENTE, para quem o serviço foi prestado. */
  clientName: string;
  /**
   * Mesmo identificador do PDF e do Document Registry, vindo de
   * `buildPhotographicReportCode`. Ver photographic-reports.document-code.ts.
   */
  documentCode: string;
  generatedAt?: string;
  renderableImages: PhotographicReportWordImage[];
};

type ImageBinary = {
  buffer: Buffer;
  contentType: string;
  extension: string;
  width: number;
  height: number;
};

const EMU_PER_PIXEL = 9525;
const MAX_IMAGE_WIDTH = 580;
// Keeps room for closing sections and the evidence manifest.
const MAX_IMAGE_HEIGHT = 200;
const PAGE_CONTENT_WIDTH_TWIPS = 10_466;

function escapeXml(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatCnpj(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length !== 14) return value;
  return digits.replace(
    /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
    '$1.$2.$3/$4-$5',
  );
}

function toText(value: string | number | null | undefined): string {
  const normalized = String(value ?? '').trim();
  return normalized.length > 0 ? normalized : '-';
}

function formatDate(value?: string | null): string {
  if (!value) return '-';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return parsed.toLocaleDateString('pt-BR');
}

function formatDateTime(value?: string | null): string {
  if (!value) return '-';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return parsed.toLocaleString('pt-BR');
}

function formatTime(value?: string | null): string {
  if (!value) return '-';
  const trimmed = value.trim();
  return trimmed.length >= 5 ? trimmed.slice(0, 5) : trimmed;
}

/** Bytes em KB/MB — bytes crus, como no manifesto do APR, não se leem. */
function formatFileSize(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return '-';
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildPeriodLabel(report: PhotographicReportResponse): string {
  const start = formatDate(report.start_date);
  const end = report.end_date ? formatDate(report.end_date) : start;
  return start === end ? start : `${start} a ${end}`;
}

function buildCoverHighlight(report: PhotographicReportResponse): string {
  if (
    report.area_status === PhotographicReportAreaStatus.LOJA_FECHADA ||
    report.area_status === PhotographicReportAreaStatus.AREA_CONTROLADA ||
    report.shift === PhotographicReportShift.NOTURNO
  ) {
    return 'ATIVIDADE REGISTRADA COM CONTROLE OPERACIONAL, MENOR INTERFERÊNCIA EXTERNA E CONDIÇÕES FAVORÁVEIS PARA EXECUÇÃO SEGURA.';
  }

  return 'ATIVIDADE REGISTRADA COM ORGANIZAÇÃO OPERACIONAL, CONTROLE DA FRENTE DE SERVIÇO E BOAS CONDIÇÕES DE EXECUÇÃO.';
}

function groupImagesByDay(
  days: PhotographicReportDayResponse[],
  images: PhotographicReportWordImage[],
): Array<{
  day: PhotographicReportDayResponse | null;
  items: PhotographicReportWordImage[];
}> {
  const buckets = new Map<string, PhotographicReportWordImage[]>();
  const dayMap = new Map<string, PhotographicReportDayResponse>();

  days.forEach((day) => dayMap.set(day.id, day));

  for (const image of images) {
    const key = image.report_day_id || 'unassigned';
    const existing = buckets.get(key) || [];
    existing.push(image);
    buckets.set(key, existing);
  }

  const orderedDayIds = [
    ...days
      .slice()
      .sort((left, right) =>
        left.activity_date.localeCompare(right.activity_date),
      )
      .map((day) => day.id),
    ...(buckets.has('unassigned') ? ['unassigned'] : []),
  ];

  return orderedDayIds.map((dayId) => ({
    day: dayId === 'unassigned' ? null : dayMap.get(dayId) || null,
    items: (buckets.get(dayId) || []).sort(
      (left, right) => left.image_order - right.image_order,
    ),
  }));
}

function parseImageBinary(dataUrl: string): ImageBinary {
  const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
  if (!match) {
    throw new Error('Imagem em formato inválido para exportação Word.');
  }

  const contentType = match[1].toLowerCase();
  const buffer = Buffer.from(match[2], 'base64');
  const extension =
    contentType === 'image/png'
      ? 'png'
      : contentType === 'image/gif'
        ? 'gif'
        : contentType === 'image/webp'
          ? 'webp'
          : 'jpg';

  const dimensions = getImageDimensions(buffer, contentType);
  return { buffer, contentType, extension, ...dimensions };
}

function getImageDimensions(
  buffer: Buffer,
  contentType: string,
): { width: number; height: number } {
  try {
    if (contentType === 'image/png' && buffer.length >= 24) {
      return {
        width: buffer.readUInt32BE(16),
        height: buffer.readUInt32BE(20),
      };
    }

    if (contentType === 'image/gif' && buffer.length >= 10) {
      return {
        width: buffer.readUInt16LE(6),
        height: buffer.readUInt16LE(8),
      };
    }

    if (contentType === 'image/webp' && buffer.length >= 30) {
      const chunkType = buffer.toString('ascii', 12, 16);
      if (chunkType === 'VP8X' && buffer.length >= 30) {
        const width = 1 + buffer.readUIntLE(24, 3);
        const height = 1 + buffer.readUIntLE(27, 3);
        return { width, height };
      }
      if (chunkType === 'VP8L' && buffer.length >= 25) {
        const b0 = buffer[21];
        const b1 = buffer[22];
        const b2 = buffer[23];
        const b3 = buffer[24];
        const width = 1 + (((b1 & 0x3f) << 8) | b0);
        const height =
          1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
        return { width, height };
      }
      if (chunkType === 'VP8 ' && buffer.length >= 30) {
        const width = buffer.readUInt16LE(26) & 0x3fff;
        const height = buffer.readUInt16LE(28) & 0x3fff;
        return { width, height };
      }
    }

    if (contentType === 'image/jpeg') {
      let offset = 2;
      while (offset < buffer.length) {
        if (buffer[offset] !== 0xff) {
          offset += 1;
          continue;
        }

        const marker = buffer[offset + 1];
        if (marker === 0xc0 || marker === 0xc2 || marker === 0xc1) {
          const height = buffer.readUInt16BE(offset + 5);
          const width = buffer.readUInt16BE(offset + 7);
          return { width, height };
        }

        const size = buffer.readUInt16BE(offset + 2);
        offset += 2 + size;
      }
    }
  } catch {
    // Fallback to dimensions below.
  }

  return { width: 1600, height: 900 };
}

function scaleImage(dimensions: { width: number; height: number }) {
  const widthRatio = MAX_IMAGE_WIDTH / dimensions.width;
  const heightRatio = MAX_IMAGE_HEIGHT / dimensions.height;
  const ratio = Math.min(widthRatio, heightRatio, 1);

  return {
    width: Math.max(1, Math.round(dimensions.width * ratio)),
    height: Math.max(1, Math.round(dimensions.height * ratio)),
  };
}

function makeTextRun(
  text: string,
  options?: { bold?: boolean; size?: number; color?: string; center?: boolean },
): string {
  const rPr: string[] = [];
  if (options?.bold) {
    rPr.push('<w:b/>');
  }
  if (options?.size) {
    rPr.push(`<w:sz w:val="${Math.round(options.size * 2)}"/>`);
  }
  if (options?.color || options?.bold) {
    rPr.push(`<w:color w:val="${options.color || '0F172A'}"/>`);
  }

  return `
    <w:r>
      ${rPr.length ? `<w:rPr>${rPr.join('')}</w:rPr>` : ''}
      <w:t xml:space="preserve">${escapeXml(text)}</w:t>
    </w:r>
  `;
}

function makeParagraph(
  text: string,
  options?: {
    bold?: boolean;
    size?: number;
    color?: string;
    center?: boolean;
    pageBreakBefore?: boolean;
    keepNext?: boolean;
    spacingAfter?: number;
  },
): string {
  const pPr: string[] = [];
  if (options?.center) {
    pPr.push('<w:jc w:val="center"/>');
  }
  if (options?.pageBreakBefore) {
    pPr.push('<w:pageBreakBefore/>');
  }
  if (options?.keepNext) {
    pPr.push('<w:keepNext/>');
  }
  if (options?.spacingAfter !== undefined) {
    pPr.push(`<w:spacing w:after="${options.spacingAfter}"/>`);
  }

  return `
    <w:p>
      ${pPr.length ? `<w:pPr>${pPr.join('')}</w:pPr>` : ''}
      ${makeTextRun(text, options)}
    </w:p>
  `;
}

function makePageBreak(): string {
  return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
}

function makeTable(
  rows: Array<Array<string>>,
  options?: {
    header?: boolean;
    widths?: number[];
    keepRowsTogether?: boolean;
  },
): string {
  const columnCount = Math.max(
    options?.widths?.length || 0,
    ...rows.map((row) => row.length),
  );
  const requestedWidths = options?.widths?.length
    ? Array.from(
        { length: columnCount },
        (_, index) => options.widths?.[index] || 4000,
      )
    : columnCount === 2
      ? [4000, 9000]
      : Array.from(
          { length: columnCount },
          () => PAGE_CONTENT_WIDTH_TWIPS / columnCount,
        );
  const requestedTotal = requestedWidths.reduce((sum, width) => sum + width, 0);
  const widthScale = Math.min(1, PAGE_CONTENT_WIDTH_TWIPS / requestedTotal);
  const widths = requestedWidths.map((width) => Math.floor(width * widthScale));
  const rowXml = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((cell, cellIndex) => {
          const width = widths[cellIndex] || PAGE_CONTENT_WIDTH_TWIPS;
          const isHeader = options?.header && rowIndex === 0;
          const headerShading = isHeader
            ? '<w:shd w:val="clear" w:color="auto" w:fill="1F4E79"/>'
            : '';
          return `
            <w:tc>
              <w:tcPr>
                <w:tcW w:w="${width}" w:type="dxa"/>
                ${headerShading}
                <w:tcMar>
                  <w:top w:w="60" w:type="dxa"/>
                  <w:left w:w="90" w:type="dxa"/>
                  <w:bottom w:w="60" w:type="dxa"/>
                  <w:right w:w="90" w:type="dxa"/>
                </w:tcMar>
              </w:tcPr>
              ${makeParagraph(cell, {
                bold: isHeader,
                size: 9,
                color: isHeader ? 'FFFFFF' : '0F172A',
              })}
            </w:tc>
          `;
        })
        .join('');

      const rowProperties = options?.keepRowsTogether
        ? '<w:trPr><w:cantSplit/></w:trPr>'
        : '';
      return `<w:tr>${rowProperties}${cells}</w:tr>`;
    })
    .join('');

  return `
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="${PAGE_CONTENT_WIDTH_TWIPS}" w:type="dxa"/>
        <w:tblLook w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
        </w:tblBorders>
      </w:tblPr>
      <w:tblGrid>
        ${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}
      </w:tblGrid>
      ${rowXml}
    </w:tbl>
  `;
}

function buildDocumentBody(
  report: PhotographicReportResponse,
  options: BuildPhotographicReportWordBufferOptions,
  mediaEntries: Array<{ relId: string; width: number; height: number }>,
): string {
  const groupedImages = groupImagesByDay(
    report.days || [],
    options.renderableImages,
  );

  /**
   * Numeração automática das seções.
   *
   * Os números eram literais espalhados ("2. Dados da obra", "3. Objetivo"…),
   * então inserir qualquer seção no meio exigia reescrever todas as seguintes
   * — e um número esquecido só apareceria no documento entregue ao cliente.
   * Começa em 2 porque a capa não é numerada.
   */
  let sectionCounter = 1;
  const nextSection = (title: string): string =>
    `${++sectionCounter}. ${title}`;
  const exportsList = (report.exports || [])
    .slice()
    .sort((left, right) => left.generated_at.localeCompare(right.generated_at))
    .map((entry) => [
      entry.export_type.toUpperCase(),
      formatDateTime(entry.generated_at),
      entry.download_url || entry.file_url,
    ]);

  const flattenedImages = options.renderableImages.map((image) => ({
    ...image,
    positivePoints: (image.ai_positive_points || []).slice(0, 5),
    recommendations: (image.ai_recommendations || []).slice(0, 5),
  }));

  let mediaIndex = 0;
  const body: string[] = [];

  const safeCompanyCnpj = extractCompanyCnpj(
    options.companyIdentity.razaoSocial,
    options.companyIdentity.cnpj,
  );
  const safeCompanyName =
    resolveCompanyNameWithoutCnpj(
      options.companyIdentity.razaoSocial,
      safeCompanyCnpj,
    ) || 'Empresa não informada';
  const safeClientName = resolveSafeDisplayName(report.client_name);
  const safeProjectName = resolveSafeDisplayName(report.project_name);
  const safeResponsibleName = resolveSafeDisplayName(report.responsible_name);
  const safeContractorName = resolveSafeDisplayName(report.contractor_company);
  const hasAiContent =
    Boolean(report.ai_summary?.trim()) ||
    flattenedImages.some((img) =>
      Boolean(
        img.ai_title?.trim() ||
        img.ai_description?.trim() ||
        img.ai_technical_assessment?.trim() ||
        img.ai_condition_classification?.trim() ||
        img.positivePoints.length > 0 ||
        img.recommendations.length > 0,
      ),
    );

  body.push(
    makeTable(
      [
        [
          `SGS · SEGURANÇA DO TRABALHO — RELATÓRIO FOTOGRÁFICO (${options.documentCode})`,
        ],
      ],
      { header: true, widths: [PAGE_CONTENT_WIDTH_TWIPS] },
    ),
  );
  body.push(
    makeParagraph(`${safeCompanyName} · ${buildCoverHighlight(report)}`, {
      bold: true,
      size: 9.5,
      color: '1F4E79',
      spacingAfter: 80,
    }),
  );
  if (hasAiContent) {
    body.push(
      makeParagraph(PHOTOGRAPHIC_REPORT_AI_NOTICE, {
        size: 8.5,
        color: '334155',
        spacingAfter: 80,
      }),
    );
  }
  body.push(
    makeTable(
      [
        ['Código do documento', options.documentCode],
        ['Empresa emitente', safeCompanyName],
        ['CNPJ', safeCompanyCnpj ? formatCnpj(safeCompanyCnpj) : '-'],
        ['Cliente', safeClientName],
        ['Obra', safeProjectName],
        ['Unidade', report.unit_name || '-'],
        ['Local', report.location || '-'],
        ['Data', buildPeriodLabel(report)],
        [
          'Período',
          `${formatTime(report.start_time)} às ${formatTime(report.end_time)}`,
        ],
        ['Tipo de atividade', report.activity_type],
        ['Responsável', safeResponsibleName],
        ['Empresa executora', safeContractorName],
        ['Turno', report.shift],
        ['Condição da área', report.area_status],
        ['Avaliação geral', report.report_tone],
      ],
      { widths: [3500, 9500] },
    ),
  );

  body.push(
    makeParagraph(
      `Resumo: ${report.ai_summary || 'Consolidação técnica em andamento'}`,
      {
        size: 9.5,
        spacingAfter: 50,
      },
    ),
  );
  body.push(
    makeParagraph(`Conclusão: ${report.final_conclusion || 'Em edição'}`, {
      size: 9.5,
      spacingAfter: 80,
    }),
  );
  body.push(makePageBreak());

  body.push(
    makeParagraph(nextSection('Dados da obra'), {
      bold: true,
      size: 16,
      spacingAfter: 80,
    }),
  );
  body.push(
    makeTable(
      [
        ['Cliente', report.client_name],
        ['Obra', report.project_name],
        ['Unidade', report.unit_name || '-'],
        ['Local específico', report.location || '-'],
        ['Responsável', report.responsible_name],
        ['Empresa executora', report.contractor_company],
      ],
      { widths: [4200, 8800] },
    ),
  );

  // ── Responsável técnico ────────────────────────────────────────────────
  body.push(
    makeParagraph(nextSection('Responsável técnico'), {
      bold: true,
      size: 16,
      spacingAfter: 80,
    }),
  );
  body.push(
    makeTable(
      [
        ['Nome', report.responsible_name],
        [
          'Registro profissional',
          [
            report.responsible_registration_type,
            report.responsible_registration_state
              ? `-${report.responsible_registration_state}`
              : '',
            report.responsible_registration_number
              ? ` ${report.responsible_registration_number}`
              : '',
          ]
            .filter(Boolean)
            .join('') || '-',
        ],
        ['ART', report.art_number || '-'],
        ['Empresa executora', report.contractor_company],
      ],
      { widths: [4200, 8800] },
    ),
  );

  // ── NRs aplicáveis ─────────────────────────────────────────────────────
  // Omitido quando vazio: declarar "nenhuma norma aplicável" seria uma
  // afirmação técnica que o sistema não tem base para fazer.
  if (report.applicable_nrs?.length) {
    body.push(
      makeParagraph(nextSection('Normas regulamentadoras aplicáveis'), {
        bold: true,
        size: 16,
        spacingAfter: 80,
      }),
    );
    body.push(
      makeParagraph(report.applicable_nrs.join(' · '), { spacingAfter: 140 }),
    );
  }

  if (report.inspection_methodology) {
    body.push(
      makeParagraph(nextSection('Metodologia de inspeção'), {
        bold: true,
        size: 16,
        spacingAfter: 80,
      }),
    );
    body.push(
      makeParagraph(toText(report.inspection_methodology), {
        spacingAfter: 140,
      }),
    );
  }

  if (report.scope_and_limitations) {
    body.push(
      makeParagraph(nextSection('Escopo e limitações'), {
        bold: true,
        size: 16,
        spacingAfter: 80,
      }),
    );
    body.push(
      makeParagraph(toText(report.scope_and_limitations), {
        spacingAfter: 140,
      }),
    );
  }

  body.push(
    makeParagraph(nextSection('Objetivo do relatório'), {
      bold: true,
      size: 16,
      spacingAfter: 80,
    }),
  );
  body.push(
    makeParagraph(
      [
        `Registrar de forma fotográfica a atividade de ${report.activity_type} executada para ${safeClientName}.`,
        `Obra: ${safeProjectName}.`,
        report.unit_name ? `Unidade: ${report.unit_name}.` : '',
        report.location ? `Local específico: ${report.location}.` : '',
        `Responsável: ${safeResponsibleName}.`,
        `Empresa executora: ${safeContractorName}.`,
      ]
        .filter(Boolean)
        .join(' '),
      { size: 10.5, spacingAfter: 120 },
    ),
  );

  body.push(
    makeParagraph(nextSection('Descrição geral da atividade'), {
      bold: true,
      size: 16,
      spacingAfter: 80,
    }),
  );
  body.push(
    makeParagraph(
      report.general_observations ||
        `Atividade de ${report.activity_type.toLowerCase()} executada com registro fotográfico da frente de serviço, evidenciando organização operacional, rastreabilidade e acompanhamento do cenário de campo.`,
      { size: 10.5, spacingAfter: 120 },
    ),
  );

  body.push(
    makeParagraph(nextSection('Condições gerais observadas'), {
      bold: true,
      size: 16,
      spacingAfter: 80,
    }),
  );
  body.push(
    makeParagraph(report.ai_summary || buildCoverHighlight(report), {
      size: 10.5,
      spacingAfter: 120,
    }),
  );

  body.push(
    makeParagraph(nextSection('Registro fotográfico separado por data'), {
      bold: true,
      size: 16,
      spacingAfter: 80,
    }),
  );
  body.push(
    makeParagraph(
      'As imagens estão agrupadas por data de atividade para facilitar a leitura operacional e a rastreabilidade do documento.',
      { size: 10.5, spacingAfter: 120 },
    ),
  );

  groupedImages.forEach((group) => {
    body.push(
      makeParagraph(
        group.day
          ? `Registro da data ${formatDate(group.day.activity_date)}`
          : 'Registros sem data vinculada',
        { bold: true, size: 13, spacingAfter: 40 },
      ),
    );
    body.push(
      makeParagraph(
        group.day?.day_summary ||
          'Fotos ainda não vinculadas a uma data específica.',
        { size: 10, spacingAfter: 80 },
      ),
    );

    group.items.forEach((image) => {
      const media = image.data_url ? mediaEntries[mediaIndex] : undefined;
      const hasImage = Boolean(image.data_url && media);
      body.push(
        makeParagraph(
          `${String(image.image_order).padStart(2, '0')} · ${image.ai_title || image.manual_caption || 'Registro fotográfico'}`,
          { bold: true, size: 11, spacingAfter: 40, keepNext: true },
        ),
      );
      if (hasImage && image.data_url && media) {
        const width = media.width * EMU_PER_PIXEL;
        const height = media.height * EMU_PER_PIXEL;
        body.push(
          `
            <w:p>
              <w:pPr><w:keepNext/></w:pPr>
              <w:r>
                <w:drawing>
                  <wp:inline distT="0" distB="0" distL="0" distR="0">
                    <wp:extent cx="${width}" cy="${height}"/>
                    <wp:docPr id="${mediaIndex + 1}" name="Imagem ${mediaIndex + 1}"/>
                    <wp:cNvGraphicFramePr>
                      <a:graphicFrameLocks noChangeAspect="1"/>
                    </wp:cNvGraphicFramePr>
                    <a:graphic>
                      <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                        <pic:pic>
                          <pic:nvPicPr>
                            <pic:cNvPr id="${mediaIndex + 1}" name="Imagem ${mediaIndex + 1}"/>
                            <pic:cNvPicPr/>
                          </pic:nvPicPr>
                          <pic:blipFill>
                            <a:blip r:embed="${media.relId}"/>
                            <a:stretch><a:fillRect/></a:stretch>
                          </pic:blipFill>
                          <pic:spPr>
                            <a:xfrm>
                              <a:off x="0" y="0"/>
                              <a:ext cx="${width}" cy="${height}"/>
                            </a:xfrm>
                            <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                          </pic:spPr>
                        </pic:pic>
                      </a:graphicData>
                    </a:graphic>
                  </wp:inline>
                </w:drawing>
              </w:r>
            </w:p>
          `,
        );
      } else {
        body.push(
          makeParagraph('Imagem indisponível para esta exportação.', {
            size: 10,
            spacingAfter: 40,
          }),
        );
      }

      body.push(
        makeParagraph(`Legenda manual: ${toText(image.manual_caption)}`, {
          size: 10,
          spacingAfter: 20,
        }),
      );
      body.push(
        makeParagraph(`Descrição: ${toText(image.ai_description)}`, {
          size: 10,
          spacingAfter: 20,
        }),
      );
      body.push(
        makeParagraph(
          `Pontos positivos: ${toText((image.ai_positive_points || []).join(' · '))}`,
          {
            size: 10,
            spacingAfter: 20,
          },
        ),
      );
      body.push(
        makeParagraph(
          `Avaliação técnica: ${toText(image.ai_technical_assessment)}`,
          {
            size: 10,
            spacingAfter: 20,
          },
        ),
      );
      body.push(
        makeParagraph(
          `Classificação: ${toText(image.ai_condition_classification)}`,
          {
            size: 10,
            spacingAfter: 20,
          },
        ),
      );
      body.push(
        makeParagraph(
          `Recomendação preventiva: ${toText((image.ai_recommendations || []).join(' · '))}`,
          { size: 10, spacingAfter: 100 },
        ),
      );
      if (hasImage) {
        mediaIndex += 1;
      }
    });
  });

  body.push(
    makeParagraph(nextSection('Detalhamento de cada foto'), {
      bold: true,
      size: 16,
      spacingAfter: 80,
    }),
  );
  body.push(
    makeParagraph(
      'O detalhamento abaixo registra os elementos de cada foto sem repetir as imagens, mantendo a leitura técnica em formato de síntese por registro.',
      { size: 10.5, spacingAfter: 100 },
    ),
  );

  flattenedImages.forEach((image) => {
    body.push(
      makeParagraph(
        `Registro Fotográfico ${String(image.image_order).padStart(2, '0')}`,
        {
          bold: true,
          size: 12,
          spacingAfter: 30,
        },
      ),
    );
    body.push(
      makeTable(
        [
          ['Data', image.activity_date_label],
          ['Título', image.ai_title || image.manual_caption || 'Sem título'],
          [
            'Descrição',
            image.ai_description ||
              image.manual_caption ||
              'Sem descrição informada.',
          ],
          [
            'Pontos positivos',
            image.positivePoints.join(' · ') || 'Sem itens registrados.',
          ],
          [
            'Avaliação técnica',
            image.ai_technical_assessment || 'Avaliação técnica não informada.',
          ],
          [
            'Classificação',
            image.ai_condition_classification || 'Satisfatória',
          ],
          [
            'Recomendação preventiva',
            image.recommendations.join(' · ') || 'Sem recomendação preventiva.',
          ],
        ],
        { widths: [3800, 8200] },
      ),
    );
  });

  body.push(
    makeParagraph(nextSection('Avaliação consolidada'), {
      bold: true,
      size: 16,
      spacingAfter: 80,
    }),
  );
  body.push(
    makeParagraph(
      report.ai_summary ||
        'Avaliação consolidada pendente de geração automática ou edição manual.',
      {
        size: 10.5,
        spacingAfter: 120,
      },
    ),
  );

  body.push(
    makeParagraph(nextSection('Parecer técnico'), {
      bold: true,
      size: 16,
      spacingAfter: 80,
    }),
  );
  body.push(
    makeParagraph(
      report.final_conclusion ||
        'Parecer técnico em edição. Utilize a tela de edição para concluir a redação final.',
      { size: 10.5, spacingAfter: 120 },
    ),
  );

  body.push(
    makeParagraph(nextSection('Conclusão final'), {
      bold: true,
      size: 16,
      spacingAfter: 80,
    }),
  );
  body.push(
    makeParagraph(
      report.final_conclusion ||
        'Conclusão final em aberto. Registre ou regenere a síntese antes da finalização.',
      { size: 10.5, spacingAfter: 120 },
    ),
  );

  // ── Resumo de não conformidades ────────────────────────────────────────
  // Renderizado MESMO vazio, com estado explícito: o leitor precisa distinguir
  // "nenhuma encontrada" de "não avaliado".
  const flaggedImages = options.renderableImages.filter(
    (image) => image.is_nonconformity,
  );
  body.push(
    makeParagraph(nextSection('Resumo de não conformidades'), {
      bold: true,
      size: 16,
      spacingAfter: 80,
    }),
  );
  if (flaggedImages.length) {
    body.push(
      makeTable(
        [
          ['#', 'Evidência', 'Ação recomendada', 'Prazo', 'Responsável'],
          ...flaggedImages.map((image, index) => [
            String(index + 1),
            toText(image.ai_title || image.manual_caption),
            toText(image.recommended_action),
            image.action_deadline ? formatDate(image.action_deadline) : '-',
            toText(image.action_responsible),
          ]),
        ],
        { widths: [700, 3400, 5200, 1800, 1900], header: true },
      ),
    );
  } else {
    body.push(
      makeParagraph(
        'Nenhuma das evidências deste relatório foi marcada como não conformidade pelo responsável pela inspeção.',
        { size: 10.5, spacingAfter: 120 },
      ),
    );
  }

  // ── Manifesto de evidências ────────────────────────────────────────────
  if (options.renderableImages.length) {
    body.push(
      makeParagraph(nextSection('Manifesto de evidências'), {
        bold: true,
        size: 16,
        keepNext: true,
        spacingAfter: 80,
      }),
    );
    body.push(
      makeTable(
        [
          ['#', 'Data', 'Arquivo', 'Tamanho', 'Captura', 'Hash', 'Geo'],
          ...options.renderableImages.map((image, index) => [
            String(index + 1),
            formatDate(image.activity_date_label),
            toText(image.original_name),
            formatFileSize(image.file_size_bytes),
            image.captured_at
              ? formatDateTime(image.captured_at)
              : formatDateTime(image.created_at),
            image.hash_sha256 ? `${image.hash_sha256.slice(0, 16)}...` : '-',
            typeof image.latitude === 'number' &&
            typeof image.longitude === 'number'
              ? `${image.latitude.toFixed(2)}, ${image.longitude.toFixed(2)}`
              : '-',
          ]),
        ],
        {
          widths: [500, 1200, 2600, 1000, 1900, 1900, 1366],
          header: true,
          keepRowsTogether: true,
        },
      ),
    );

    // A ressalva é obrigatória: um manifesto que exibe hash sem qualificar o
    // que ele prova induz o leitor a concluir que a foto está atrelada à
    // câmera de origem, o que é falso.
    if (
      options.renderableImages.some(
        (image) =>
          (image.integrity_flags as { client_reencoded?: boolean } | null)
            ?.client_reencoded === true,
      )
    ) {
      body.push(
        makeParagraph(
          'O hash SHA-256 refere-se ao arquivo recebido e armazenado pelo SGS. Imagens capturadas por dispositivo móvel são otimizadas no navegador antes do envio; o hash comprova a integridade do arquivo desde o recebimento, não a autoria original da captura.',
          { size: 8, spacingAfter: 60 },
        ),
      );
    }
    body.push(
      makeParagraph(
        'Coordenadas são arredondadas para aproximadamente 1 km por proteção de privacidade.',
        { size: 8, spacingAfter: 120 },
      ),
    );
  }

  // ── Validação pública ──────────────────────────────────────────────────
  // Sem QR embutido: a plumbing de mídia do .docx só está ligada para fotos, e
  // threadar um data URI por ali seria desproporcional. Texto basta.
  if (report.verification_code) {
    body.push(
      makeParagraph(nextSection('Validação pública'), {
        bold: true,
        size: 16,
        spacingAfter: 80,
      }),
    );
    body.push(
      makeParagraph(
        `Código de validação: ${report.verification_code}. Confira a autenticidade deste documento informando o código no portal público do SGS.`,
        { size: 10.5, spacingAfter: 120 },
      ),
    );
  }

  if (exportsList.length > 0) {
    body.push(
      makeParagraph('Histórico de exportações', {
        bold: true,
        size: 16,
        spacingAfter: 80,
        pageBreakBefore: true,
      }),
    );
    body.push(
      makeTable(
        [
          ['Tipo', 'Gerado em', 'Arquivo / URL'],
          ...exportsList.map((entry) => [entry[0], entry[1], entry[2]]),
        ],
        { header: true, widths: [2400, 4200, 6400] },
      ),
    );
  }

  return body.join('');
}

function buildRelationshipsXml(
  mediaEntries: Array<{ relId: string; fileName: string; contentType: string }>,
): string {
  const relationships = mediaEntries
    .map(
      (entry) => `
        <Relationship Id="${entry.relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${entry.fileName}"/>
      `,
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      ${relationships}
      <Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
      <Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
    </Relationships>`;
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:docDefaults>
        <w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="252" w:lineRule="auto"/></w:pPr></w:pPrDefault>
        <w:rPrDefault><w:rPr>
          <w:rFonts w:ascii="Liberation Sans" w:hAnsi="Liberation Sans" w:eastAsia="Liberation Sans" w:cs="Liberation Sans"/>
          <w:lang w:val="pt-BR"/>
          <w:color w:val="334155"/>
          <w:sz w:val="20"/>
          <w:szCs w:val="20"/>
        </w:rPr></w:rPrDefault>
      </w:docDefaults>
      <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
        <w:name w:val="Normal"/>
        <w:qFormat/>
      </w:style>
    </w:styles>`;
}

function buildFooterXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:p>
        <w:pPr><w:jc w:val="center"/><w:spacing w:before="0" w:after="0"/></w:pPr>
        <w:r><w:rPr><w:rFonts w:ascii="Liberation Sans" w:hAnsi="Liberation Sans"/><w:color w:val="64748B"/><w:sz w:val="16"/></w:rPr><w:t xml:space="preserve">SGS · Relatório Fotográfico · Página </w:t></w:r>
        <w:r><w:fldChar w:fldCharType="begin"/></w:r>
        <w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>
        <w:r><w:fldChar w:fldCharType="separate"/></w:r>
        <w:r><w:t>1</w:t></w:r>
        <w:r><w:fldChar w:fldCharType="end"/></w:r>
        <w:r><w:t xml:space="preserve"> de </w:t></w:r>
        <w:r><w:fldChar w:fldCharType="begin"/></w:r>
        <w:r><w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r>
        <w:r><w:fldChar w:fldCharType="separate"/></w:r>
        <w:r><w:t>1</w:t></w:r>
        <w:r><w:fldChar w:fldCharType="end"/></w:r>
      </w:p>
    </w:ftr>`;
}

function buildRootRelsXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>`;
}

function buildContentTypesXml(
  mediaEntries: Array<{ fileName: string; contentType: string }>,
): string {
  const defaults = new Map<string, string>([
    ['rels', 'application/vnd.openxmlformats-package.relationships+xml'],
    ['xml', 'application/xml'],
  ]);

  mediaEntries.forEach((entry) => {
    const ext = entry.fileName.split('.').pop()?.toLowerCase() || 'jpg';
    if (!defaults.has(ext)) {
      defaults.set(ext, entry.contentType);
    }
  });

  const defaultXml = [...defaults.entries()]
    .map(
      ([ext, contentType]) =>
        `<Default Extension="${ext}" ContentType="${contentType}"/>`,
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      ${defaultXml}
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
      <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
    </Types>`;
}

export async function buildPhotographicReportWordBuffer(
  report: PhotographicReportResponse,
  options: BuildPhotographicReportWordBufferOptions,
): Promise<Buffer> {
  const zip = new JSZip();
  const mediaEntries: Array<{
    relId: string;
    fileName: string;
    contentType: string;
    data: Buffer;
    width: number;
    height: number;
  }> = [];

  let relCounter = 1;
  options.renderableImages.forEach((image, index) => {
    if (!image.data_url) {
      return;
    }

    try {
      const binary = parseImageBinary(image.data_url);
      const scaled = scaleImage(binary);
      const relId = `rId${relCounter}`;
      const fileName = `image${index + 1}.${binary.extension}`;
      mediaEntries.push({
        relId,
        fileName,
        contentType: binary.contentType,
        data: binary.buffer,
        width: scaled.width,
        height: scaled.height,
      });
      relCounter += 1;
    } catch {
      // Keep the document valid even if one image cannot be embedded.
    }
  });

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document
      xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
      xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
      xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
      <w:body>
        ${buildDocumentBody(report, options, mediaEntries)}
        <w:sectPr>
          <w:footerReference w:type="default" r:id="rIdFooter"/>
          <w:pgSz w:w="11906" w:h="16838"/>
          <w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="708" w:footer="360" w:gutter="0"/>
        </w:sectPr>
      </w:body>
    </w:document>`;

  zip.file('[Content_Types].xml', buildContentTypesXml(mediaEntries));
  zip.folder('_rels')?.file('.rels', buildRootRelsXml());
  zip.folder('word')?.file('document.xml', documentXml);
  zip.folder('word')?.file('styles.xml', buildStylesXml());
  zip.folder('word')?.file('footer1.xml', buildFooterXml());
  zip
    .folder('word')
    ?.folder('_rels')
    ?.file('document.xml.rels', buildRelationshipsXml(mediaEntries));

  for (const entry of mediaEntries) {
    zip.folder('word')?.folder('media')?.file(entry.fileName, entry.data);
  }

  return zip.generateAsync({ type: 'nodebuffer' });
}
