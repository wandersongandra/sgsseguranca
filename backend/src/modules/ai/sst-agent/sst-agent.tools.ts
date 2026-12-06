/**
 * Ferramentas (tools) do Agente SST.
 *
 * Dois artefatos:
 * 1. SST_TOOL_DEFINITIONS - definicoes no formato Anthropic API
 * 2. SstToolsExecutor - servico NestJS que executa as ferramentas
 *
 * Stubs marcados com is_stub=true — sem dados em tempo real.
 * O service usa STUB_TOOL_NAMES para reduzir confidence automaticamente.
 *
 * Para conectar uma ferramenta stub:
 *   1. Injete o service no construtor
 *   2. Substitua o metodo stub pela implementacao real
 *   3. Remova o nome de STUB_TOOL_NAMES em sst-agent.types.ts
 */

import { Injectable, Logger } from '@nestjs/common';
import type Anthropic from '@anthropic-ai/sdk';
import { TrainingsService } from '../../trainings/trainings.service';
import { MedicalExamsService } from '../../medical-exams/medical-exams.service';
import { CatsService } from '../../cats/cats.service';
import { NonConformitiesService } from '../../nonconformities/nonconformities.service';
import { ServiceOrdersService } from '../../service-orders/service-orders.service';
import { AprsService } from '../../aprs/aprs.service';
import { PtsService } from '../../pts/pts.service';
import { EpisService } from '../../epis/epis.service';
import { DdsService } from '../../dds/dds.service';
import { SstToolResult } from './sst-agent.types';
import { sanitizeForAi } from '../openai-payload-boundary.util';
export { sanitizeForAi };

// ---------------------------------------------------------------------------
// Sanitização de PII — rede de segurança (LGPD)
// A minimização primária ocorre em cada método de ferramenta.
// Esta função é a última defesa antes de enviar dados para a OpenAI.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Definicoes de ferramentas para a API da Anthropic
// ---------------------------------------------------------------------------

export const SST_TOOL_DEFINITIONS: Anthropic.Tool[] = [
  {
    name: 'buscar_treinamentos_pendentes',
    description:
      'Busca treinamentos com prazo de validade proximo ou vencido. DADOS REAIS do sistema.',
    input_schema: {
      type: 'object' as const,
      properties: {
        dias: { type: 'number', description: 'Janela de dias. Padrao: 30.' },
      },
    },
  },
  {
    name: 'buscar_exames_medicos_pendentes',
    description:
      'Busca exames medicos (ASOs/PCMSO) proximos do vencimento ou vencidos. ' +
      'Referencia: NR-7. DADOS REAIS do sistema.',
    input_schema: {
      type: 'object' as const,
      properties: {
        dias: { type: 'number', description: 'Janela de dias. Padrao: 30.' },
      },
    },
  },
  {
    name: 'buscar_estatisticas_cats',
    description:
      'Busca estatisticas de CATs: total, por tipo, por gravidade, evolucao mensal. DADOS REAIS.',
    input_schema: { type: 'object' as const, properties: {} },
  },
  {
    name: 'gerar_resumo_sst',
    description:
      'Gera resumo geral do status SST da empresa. DADOS PARCIALMENTE REAIS.' +
      ' Use como ponto de partida para diagnosticos gerais.',
    input_schema: { type: 'object' as const, properties: {} },
  },
  {
    name: 'buscar_nao_conformidades',
    description:
      'Nao conformidades abertas ou em andamento. ' +
      'ATENCAO: integracao em desenvolvimento - retorna orientacao de acesso.',
    input_schema: {
      type: 'object' as const,
      properties: {
        status: {
          type: 'string',
          description: 'aberta, em_andamento, concluida, cancelada.',
        },
      },
    },
  },
  {
    name: 'buscar_epis',
    description:
      'EPIs cadastrados e validade do CA (Certificado de Aprovacao). Referencia: NR-6. DADOS REAIS.',
    input_schema: {
      type: 'object' as const,
      properties: {
        dias: {
          type: 'number',
          description:
            'Janela de dias para CA proximo do vencimento. Padrao: 30.',
        },
      },
    },
  },
  {
    name: 'buscar_riscos',
    description:
      'Riscos ocupacionais identificados nas APRs e PTAs. Referencia: NR-1, NR-9 (PGR). ' +
      'ATENCAO: integracao em desenvolvimento.',
    input_schema: {
      type: 'object' as const,
      properties: {
        setor_id: {
          type: 'string',
          description: 'ID do setor/obra (opcional).',
        },
      },
    },
  },
  {
    name: 'buscar_ordens_de_servico',
    description:
      'Ordens de Servico (NR-1) ativas ou pendentes. ' +
      'ATENCAO: integracao em desenvolvimento.',
    input_schema: { type: 'object' as const, properties: {} },
  },
  {
    name: 'buscar_dds_recentes',
    description:
      'Busca os DDS (Diálogos Diários de Segurança) recentes da empresa, com filtro opcional por status e período. DADOS REAIS do sistema.',
    input_schema: {
      type: 'object' as const,
      properties: {
        status: {
          type: 'string',
          description:
            'Filtro por status: rascunho, publicado, auditado, arquivado (opcional).',
        },
        dias: {
          type: 'number',
          description: 'Últimos N dias para busca (padrão: 7). Máximo: 90.',
        },
      },
    },
  },
  {
    name: 'buscar_aprs',
    description:
      'Conta e resume as APRs (Análise Preliminar de Risco) da empresa, agrupadas por status ' +
      '(Pendente, Aprovada, Encerrada, Cancelada). Use para responder "quantas APRs existem", ' +
      '"quantas estão pendentes de aprovação", etc. Referência: NR-1 (GRO/PGR). DADOS REAIS.',
    input_schema: {
      type: 'object' as const,
      properties: {
        status: {
          type: 'string',
          description:
            'Filtro opcional por status: Pendente, Aprovada, Encerrada, Cancelada.',
        },
      },
    },
  },
  {
    name: 'buscar_permissoes_trabalho',
    description:
      'Conta e resume as PTs (Permissões de Trabalho) da empresa, agrupadas por status ' +
      '(Pendente, Aprovada, Encerrada, Cancelada, Expirada). Use para "quantas PTs existem", ' +
      '"quantas PTs ativas/pendentes". Referência: NR-33 (espaço confinado), NR-35 (altura). DADOS REAIS.',
    input_schema: {
      type: 'object' as const,
      properties: {
        status: {
          type: 'string',
          description:
            'Filtro opcional por status: Pendente, Aprovada, Encerrada, Cancelada, Expirada.',
        },
      },
    },
  },
];

type OpenAiToolDefinition = {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties?: Record<string, unknown>;
    };
  };
};

type LooseRecord = Record<string, unknown>;

const isLooseRecord = (value: unknown): value is LooseRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const OPENAI_TOOL_DEFINITIONS: OpenAiToolDefinition[] =
  SST_TOOL_DEFINITIONS.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description ?? '',
      parameters: {
        type: 'object',
        properties:
          'input_schema' in tool &&
          tool.input_schema &&
          'properties' in tool.input_schema
            ? (tool.input_schema.properties as Record<string, unknown>)
            : {},
      },
    },
  }));

// ---------------------------------------------------------------------------
// Executor de ferramentas
// ---------------------------------------------------------------------------

@Injectable()
export class SstToolsExecutor {
  private readonly logger = new Logger(SstToolsExecutor.name);

  constructor(
    private readonly trainingsService: TrainingsService,
    private readonly medicalExamsService: MedicalExamsService,
    private readonly catsService: CatsService,
    private readonly nonConformitiesService: NonConformitiesService,
    private readonly serviceOrdersService: ServiceOrdersService,
    private readonly aprsService: AprsService,
    private readonly ptsService: PtsService,
    private readonly episService: EpisService,
    private readonly ddsService: DdsService,
  ) {}

  private toLooseRecordArray(value: unknown): LooseRecord[] {
    if (!Array.isArray(value)) {
      return [];
    }

    return value.filter(isLooseRecord);
  }

  private toSafeString(value: unknown): string {
    if (typeof value === 'string') {
      return value.trim();
    }

    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value).trim();
    }

    return '';
  }

  /**
   * Executa uma ferramenta pelo nome.
   * Erros sao capturados — nunca propaga excecao para o agente.
   */
  async execute(
    toolName: string,
    input: Record<string, unknown>,
  ): Promise<SstToolResult> {
    this.logger.debug(`[SstTool] ${toolName} | input received`);

    try {
      switch (toolName) {
        case 'buscar_treinamentos_pendentes':
          return await this.buscarTreinamentosPendentes(
            Number(input.dias ?? 30),
          );

        case 'buscar_exames_medicos_pendentes':
          return await this.buscarExamesMedicosPendentes(
            Number(input.dias ?? 30),
          );

        case 'buscar_estatisticas_cats':
          return await this.buscarEstatisticasCats();

        case 'gerar_resumo_sst':
          return await this.gerarResumoSst();

        case 'buscar_nao_conformidades':
          return await this.buscarNaoConformidades(
            input.status as string | undefined,
          );

        case 'buscar_epis':
          return await this.buscarEpis(Number(input.dias ?? 30));

        case 'buscar_riscos':
          return await this.buscarRiscos(input.setor_id as string | undefined);

        case 'buscar_ordens_de_servico':
          return await this.buscarOrdensDeServico();

        case 'buscar_dds_recentes':
          return await this.buscarDdsRecentes(
            input.status as string | undefined,
            Number(input.dias ?? 7),
          );

        case 'buscar_aprs':
          return await this.buscarAprs(input.status as string | undefined);

        case 'buscar_permissoes_trabalho':
          return await this.buscarPermissoesTrabalho(
            input.status as string | undefined,
          );

        default:
          this.logger.warn(`[SstTool] Ferramenta desconhecida: ${toolName}`);
          return {
            success: false,
            error: `Ferramenta nao reconhecida: ${toolName}`,
          };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`[SstTool] Erro em ${toolName}: ${message}`);
      return { success: false, error: `Erro ao consultar dados: ${message}` };
    }
  }

  // -------------------------------------------------------------------------
  // Implementacoes reais (dados do sistema)
  // -------------------------------------------------------------------------

  private async buscarTreinamentosPendentes(
    dias: number,
  ): Promise<SstToolResult> {
    const summary = await this.trainingsService.findExpirySummary();
    // summary contém apenas contagens agregadas — sem nomes ou dados individuais
    return {
      success: true,
      is_stub: false,
      data: {
        ...summary,
        janela_dias: dias,
        link: '/dashboard/trainings',
        norma: 'NR-1 e legislacao especifica por categoria de treinamento.',
        sanitized_for_ai: true,
      },
    };
  }

  private async buscarExamesMedicosPendentes(
    dias: number,
  ): Promise<SstToolResult> {
    const summary = await this.medicalExamsService.findExpirySummary();
    // summary contém apenas contagens agregadas (NR-7) — sem nome, CPF ou resultado individual
    return {
      success: true,
      is_stub: false,
      data: {
        ...summary,
        janela_dias: dias,
        link: '/dashboard/medical-exams',
        norma: 'NR-7 (PCMSO): exames periodicos obrigatorios conforme PCMSO.',
        sanitized_for_ai: true,
      },
    };
  }

  private async buscarEstatisticasCats(): Promise<SstToolResult> {
    const stats = await this.catsService.getStatistics();
    // stats contém apenas totais e agrupamentos — sem trabalhador identificado
    return {
      success: true,
      is_stub: false,
      data: {
        ...stats,
        link: '/dashboard/kpis',
        aviso:
          'CAT deve ser emitida em ate 1 dia util apos o acidente (CLT art. 22). ' +
          'Casos fatais exigem comunicacao imediata ao INSS.',
        sanitized_for_ai: true,
      },
    };
  }

  private async gerarResumoSst(): Promise<SstToolResult> {
    const [treinamentos, exames] = await Promise.allSettled([
      this.trainingsService.findExpirySummary(),
      this.medicalExamsService.findExpirySummary(),
    ]);

    return {
      success: true,
      is_stub: false,
      data: {
        treinamentos:
          treinamentos.status === 'fulfilled'
            ? treinamentos.value
            : { erro: 'Servico indisponivel.' },
        exames_medicos:
          exames.status === 'fulfilled'
            ? exames.value
            : { erro: 'Servico indisponivel.' },
        modulos_sistema: {
          treinamentos: '/dashboard/trainings',
          exames_medicos: '/dashboard/medical-exams',
          nao_conformidades: '/dashboard/nonconformities',
          epis: '/dashboard/epis',
          kpis: '/dashboard/kpis',
          mapa_de_risco: '/dashboard/risk-map',
          ordens_de_servico: '/dashboard/service-orders',
          dds: '/dashboard/dds',
        },
        descricoes_modulos: {
          dds: 'DDS — Diálogo Diário de Segurança: registro, aprovação multinível e validação pública de alinhamento de segurança',
        },
        aviso: 'Resumo parcial. NCs, EPIs, Riscos e OS estao em integracao.',
        sanitized_for_ai: true,
      },
    };
  }

  // -------------------------------------------------------------------------
  // Implementacoes reais — conectadas (antes stubs)
  // -------------------------------------------------------------------------

  private async buscarNaoConformidades(
    status?: string,
  ): Promise<SstToolResult> {
    const summary = await this.nonConformitiesService.summarizeByStatus(status);
    // Retorna apenas totais e agrupamentos — sem descrição ou responsável individual
    return {
      success: true,
      is_stub: false,
      data: {
        total: summary.total,
        filtrado: summary.filtered,
        filtro_status: summary.filterStatus,
        por_status: summary.byStatus,
        link: '/dashboard/nonconformities',
        referencia:
          'NR-1: nao conformidades devem ser registradas e tratadas no SGS.',
        sanitized_for_ai: true,
      },
    };
  }

  private async buscarEpis(dias: number): Promise<SstToolResult> {
    const summary = await this.episService.findCaExpirySummary(dias);
    // summary retorna contagens de CAs vencidos/próximos — sem dados de trabalhadores
    return {
      success: true,
      is_stub: false,
      data: {
        ...summary,
        link: '/dashboard/epis',
        referencia:
          'NR-6, item 6.3: empregador deve exigir EPI com CA valido emitido pelo MTE.',
        sanitized_for_ai: true,
      },
    };
  }

  private async buscarRiscos(setorId?: string): Promise<SstToolResult> {
    const { matrix } = await this.aprsService.getRiskMatrix(setorId);
    const normalizedMatrix = this.toLooseRecordArray(matrix);
    const total = normalizedMatrix.reduce(
      (acc, risk) => acc + Number(risk.count ?? 0),
      0,
    );
    const alto = normalizedMatrix.filter(
      (risk) => Number(risk.prob ?? 0) * Number(risk.sev ?? 0) >= 10,
    );
    // matrix contém: categoria, probabilidade, severidade, count — sem trabalhadores
    return {
      success: true,
      is_stub: false,
      data: {
        total_riscos: total,
        riscos_alto_nivel: alto.length,
        matrix: normalizedMatrix,
        setor_id: setorId ?? null,
        link: '/dashboard/risk-map',
        referencia:
          'NR-1: GRO — PGR exige identificacao e avaliacao de riscos ocupacionais.',
        sanitized_for_ai: true,
      },
    };
  }

  private async buscarOrdensDeServico(): Promise<SstToolResult> {
    const page = await this.serviceOrdersService.findPaginated({
      status: 'ativo',
      limit: 50,
    });
    // LGPD: remover responsavel.nome (PII) — enviar apenas número, título e site
    const orders = this.toLooseRecordArray(page.data).map((serviceOrder) => {
      const site = isLooseRecord(serviceOrder.site) ? serviceOrder.site : null;
      return {
        numero: this.toSafeString(serviceOrder.numero),
        titulo: this.toSafeString(serviceOrder.titulo),
        data_emissao: serviceOrder.data_emissao,
        site: this.toSafeString(site?.nome) || null,
        // responsavel omitido intencionalmente (LGPD — nome é PII)
      };
    });
    return {
      success: true,
      is_stub: false,
      data: {
        total_ativas: page.total,
        ordens: orders,
        link: '/dashboard/service-orders',
        referencia:
          'NR-1, item 1.5.4: OS obrigatoria para orientar trabalhadores sobre riscos.',
        sanitized_for_ai: true,
      },
    };
  }

  private async buscarDdsRecentes(
    status?: string,
    dias: number = 7,
  ): Promise<SstToolResult> {
    const safeDias = Math.min(Math.max(dias, 1), 90);
    const validStatus = status
      ? ['rascunho', 'publicado', 'auditado', 'arquivado'].includes(
          status.toLowerCase(),
        )
        ? (status.toLowerCase() as
            'rascunho' | 'publicado' | 'auditado' | 'arquivado')
        : undefined
      : undefined;

    const page = await this.ddsService.findPaginated({
      page: 1,
      limit: 50,
    });

    const filtered = validStatus
      ? page.data.filter(
          (dds) =>
            (dds.status as string) === (validStatus as unknown as string),
        )
      : page.data;

    // LGPD: enviar apenas contagens e resumos, sem nomes de participantes
    const ddsSummary = this.toLooseRecordArray(filtered).map((dds) => {
      const site = isLooseRecord(dds.site) ? dds.site : null;
      const facilitador = isLooseRecord(dds.facilitador)
        ? dds.facilitador
        : null;
      return {
        id: this.toSafeString(dds.id),
        tema: this.toSafeString(dds.tema).slice(0, 80),
        status: this.toSafeString(dds.status),
        data: dds.data,
        site: this.toSafeString(site?.nome) || null,
        facilitador: this.toSafeString(facilitador?.nome) || null,
        participant_count: Number(dds.participant_count ?? 0),
        has_approval_flow: Boolean(dds.approval_flow),
      };
    });

    const totalByStatus = {
      rascunho: this.toLooseRecordArray(page.data).filter(
        (d) => this.toSafeString(d.status) === 'rascunho',
      ).length,
      publicado: this.toLooseRecordArray(page.data).filter(
        (d) => this.toSafeString(d.status) === 'publicado',
      ).length,
      auditado: this.toLooseRecordArray(page.data).filter(
        (d) => this.toSafeString(d.status) === 'auditado',
      ).length,
      arquivado: this.toLooseRecordArray(page.data).filter(
        (d) => this.toSafeString(d.status) === 'arquivado',
      ).length,
    };

    return {
      success: true,
      is_stub: false,
      data: {
        total: page.total,
        periodo_dias: safeDias,
        filtro_status: validStatus ?? 'todos',
        por_status: totalByStatus,
        dds_recentes: ddsSummary,
        link: '/dashboard/dds',
        referencia:
          'DDS — Diálogo Diário de Segurança: registro, aprovação e validação de alinhamento de segurança.',
        sanitized_for_ai: true,
      },
    };
  }

  /** Contagem/agrupamento por status de um documento paginado, sem PII. */
  private countByStatus(rows: LooseRecord[]): Record<string, number> {
    const byStatus: Record<string, number> = {};
    for (const row of rows) {
      const status = this.toSafeString(row.status) || 'sem_status';
      byStatus[status] = (byStatus[status] ?? 0) + 1;
    }
    return byStatus;
  }

  private async buscarAprs(status?: string): Promise<SstToolResult> {
    // Carrega até 100 (teto do findPaginated) só para agregar por status;
    // nenhum dado individual identificável é enviado à IA.
    const page = await this.aprsService.findPaginated({
      page: 1,
      limit: 100,
      ...(status ? { status } : {}),
    });
    const rows = this.toLooseRecordArray(page.data);
    return {
      success: true,
      is_stub: false,
      data: {
        total: page.total,
        amostra_carregada: rows.length,
        filtro_status: status ?? 'todos',
        por_status: this.countByStatus(rows),
        link: '/dashboard/aprs',
        referencia:
          'NR-1 (GRO/PGR): APR — Análise Preliminar de Risco identifica perigos antes da atividade.',
        sanitized_for_ai: true,
      },
    };
  }

  private async buscarPermissoesTrabalho(
    status?: string,
  ): Promise<SstToolResult> {
    const page = await this.ptsService.findPaginated({
      page: 1,
      limit: 100,
      ...(status ? { status } : {}),
    });
    const rows = this.toLooseRecordArray(page.data);
    return {
      success: true,
      is_stub: false,
      data: {
        total: page.total,
        amostra_carregada: rows.length,
        filtro_status: status ?? 'todos',
        por_status: this.countByStatus(rows),
        link: '/dashboard/pts',
        referencia:
          'PT — Permissão de Trabalho: liberação formal para atividades de risco ' +
          '(NR-33 espaço confinado, NR-35 altura).',
        sanitized_for_ai: true,
      },
    };
  }
}
