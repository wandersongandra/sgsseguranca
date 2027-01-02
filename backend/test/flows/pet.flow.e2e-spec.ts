import { DataSource, In } from 'typeorm';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { Pt } from '../../src/modules/pts/entities/pt.entity';
import { PtProrrogacao } from '../../src/modules/pts/entities/pt-prorrogacao.entity';
import { User } from '../../src/modules/users/entities/user.entity';
import {
  PT_CHECKLIST_CATALOG,
  type PtChecklistFieldName,
} from '../../src/modules/pts/pt-checklist-rules';
import {
  attachFinalPdfAndValidate,
  downloadFinalPdf,
  publicValidationCall,
  useFlowKit,
  type PublicDocumentShape,
} from './flow-kit';
import { extractPdfText } from '../helpers/pdf-text';

function isoDay(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function isoHours(offsetHours: number): string {
  return new Date(Date.now() + offsetHours * 3_600_000).toISOString();
}

function buildValidPetChecklists() {
  const specializedFields: Array<
    Exclude<
      PtChecklistFieldName,
      'analise_risco_rapida_checklist' | 'recomendacoes_gerais_checklist'
    >
  > = ['trabalho_espaco_confinado_checklist'];

  const checklists: Record<string, unknown> = {
    recomendacoes_gerais_checklist:
      PT_CHECKLIST_CATALOG.recomendacoes_gerais_checklist.map((def) => ({
        id: def.id,
        pergunta: def.pergunta,
        resposta: 'Ciente',
      })),
    analise_risco_rapida_checklist:
      PT_CHECKLIST_CATALOG.analise_risco_rapida_checklist.map((def) => ({
        id: def.id,
        pergunta: def.pergunta,
        secao: def.secao,
        resposta:
          def.kind === 'hazard' || def.requiresCategoryOnYes ? 'Não' : 'Sim',
      })),
  };

  for (const field of specializedFields) {
    checklists[field] = PT_CHECKLIST_CATALOG[field].map((def) => {
      let resposta = 'Sim';
      if (def.id === 'espaco_vaporizado_ocorreu') {
        resposta = 'Não';
      } else if (def.dependsOn) {
        resposta = 'Não aplicável';
      }
      return {
        id: def.id,
        pergunta: def.pergunta,
        resposta,
        ...(def.dependsOn
          ? { justificativa: 'Espaço não passou por vaporização' }
          : {}),
      };
    });
  }

  return checklists;
}

describe('Fluxo PET NR-33 (espaço confinado)', () => {
  const kit = useFlowKit('pet');
  const checklists = buildValidPetChecklists();

  type PtBody = {
    id: string;
    numero: string;
    status: string;
    espaco_confinado: boolean;
    prorrogacoes?: Array<Record<string, unknown>>;
    medicoes_atmosfericas?: Array<Record<string, unknown>>;
  };

  it('impede afrouxamento dos limites NR-33 nas regras da empresa', async () => {
    await kit.actors.admin.patch('/pts/approval-rules', {
      expect: 400,
      kind: 'deny',
      body: { petO2MinPercent: 18 },
    });
    await kit.actors.admin.patch('/pts/approval-rules', {
      expect: 400,
      kind: 'deny',
      body: { petO2MaxPercent: 24 },
    });
    await kit.actors.admin.patch('/pts/approval-rules', {
      expect: 400,
      kind: 'deny',
      body: { petMaxLelPercent: 12 },
    });
    await kit.actors.admin.patch('/pts/approval-rules', {
      expect: 400,
      kind: 'deny',
      body: { petMaxCoPpm: 45 },
    });
    await kit.actors.admin.patch('/pts/approval-rules', {
      expect: 400,
      kind: 'deny',
      body: { petMaxH2sPpm: 10 },
    });
    await kit.actors.admin.patch('/pts/approval-rules', {
      expect: 400,
      kind: 'deny',
      body: { petJornadaHoras: 25 },
    });
    await kit.actors.admin.patch('/pts/approval-rules', {
      expect: 200,
      kind: 'transition',
      body: {
        petJornadaHoras: 8,
        petValidadeMedicaoInicialMinutos: 30,
      },
    });
  });

  it('executa ciclo completo da PET (recusas NR-33, aprovação, vigia durante, prorrogação, encerramento, PDF final e validação pública)', async () => {
    const supervisor = kit.user(Role.TST);
    const vigia = kit.user(Role.TRABALHADOR);
    const executor = kit.user(Role.ADMIN_EMPRESA);
    const siteId = kit.tenant().siteId;
    const participantUsers = await kit.runInTenant(
      kit.tenant().companyId,
      () =>
        kit
          .getService(DataSource)
          .getRepository(User)
          .findBy({ id: In([supervisor.id, vigia.id, executor.id]) }),
      undefined,
      { siteScope: 'all' },
    );
    const participantNames = participantUsers
      .map((u) => u.nome)
      .filter((n): n is string => Boolean(n));
    const supervisorNome =
      participantUsers.find((u) => u.id === supervisor.id)?.nome ||
      'Supervisor';

    const basePetPayload = (numero: string) => ({
      numero,
      titulo: 'Inspeção interna e limpeza no reator R-04',
      descricao: 'Acesso controlado para limpeza mecânica e inspeção visual',
      site_id: siteId,
      responsavel_id: supervisor.id,
      supervisores_entrada: [supervisor.id],
      vigias: [vigia.id],
      executantes: [executor.id],
      data_hora_inicio: isoHours(-1),
      data_hora_fim: isoHours(5),
      espaco_confinado: true,
      identificacao_espaco_confinado: 'Reator R-04 - Boca de visita BV-02',
      objetivo_entrada: 'Inspeção de solda interna e remoção de resíduos',
      residual_risk: 'MEDIUM',
      control_description: 'Ventilação forçada contínua, bloqueio e isolamento',
      plano_resgate:
        'Equipe própria com tripé, guincho e equipe de pronto atendimento',
      contato_emergencia: 'Brigada interna ramal 193',
      ...checklists,
    });

    // 1. Recusas na criação da PET
    await kit.actors.tst.post('/pts', {
      expect: 400,
      kind: 'deny',
      body: {
        ...basePetPayload('PET-ERR-ID'),
        identificacao_espaco_confinado: ' ',
      },
    });
    await kit.actors.tst.post('/pts', {
      expect: 400,
      kind: 'deny',
      body: {
        ...basePetPayload('PET-ERR-JORNADA'),
        data_hora_inicio: isoHours(0),
        data_hora_fim: isoHours(10),
      },
    });
    await kit.actors.tst.post('/pts', {
      expect: 400,
      kind: 'deny',
      body: {
        ...basePetPayload('PET-ERR-OVERLAP'),
        executantes: [vigia.id],
      },
    });

    // 2. Cria PET válida
    const created = await kit.actors.tst.post<PtBody>('/pts', {
      expect: 201,
      kind: 'issue',
      document: 'PET (NR-33)',
      body: basePetPayload('PET-FLOW-001'),
    });
    const petId = created.body.id;

    // 3. Seed ASO e treinamento parciais para provar recusas antes de regularizar
    await kit.actors.tst.post('/medical-exams', {
      expect: 201,
      kind: 'issue',
      document: 'ASO Supervisor PET',
      body: {
        tipo_exame: 'periodico',
        resultado: 'apto',
        data_realizacao: isoDay(-10),
        data_vencimento: isoDay(350),
        user_id: supervisor.id,
        medico_responsavel: 'Dra. Sintética NR7',
        crm_medico: '000001-MG',
      },
    });
    await kit.actors.tst.post('/medical-exams', {
      expect: 201,
      kind: 'issue',
      document: 'ASO Vigia PET',
      body: {
        tipo_exame: 'periodico',
        resultado: 'apto',
        data_realizacao: isoDay(-10),
        data_vencimento: isoDay(350),
        user_id: vigia.id,
        medico_responsavel: 'Dra. Sintética NR7',
        crm_medico: '000001-MG',
      },
    });
    await kit.actors.tst.post('/trainings', {
      expect: 201,
      kind: 'issue',
      document: 'Treinamento NR-33 Supervisor',
      body: {
        nome: 'NR-33 Supervisor de Entrada',
        nr_codigo: 'NR-33',
        carga_horaria: 40,
        data_conclusao: isoDay(-30),
        data_vencimento: isoDay(330),
        user_id: supervisor.id,
      },
    });
    await kit.actors.tst.post('/trainings', {
      expect: 201,
      kind: 'issue',
      document: 'Treinamento NR-33 Vigia',
      body: {
        nome: 'NR-33 Trabalhador Autorizado e Vigia',
        nr_codigo: 'NR-33',
        carga_horaria: 16,
        data_conclusao: isoDay(-30),
        data_vencimento: isoDay(330),
        user_id: vigia.id,
      },
    });
    await kit.actors.tst.post('/trainings', {
      expect: 201,
      kind: 'issue',
      document: 'Treinamento NR-33 Executor vencido',
      body: {
        nome: 'NR-33 Trabalhador Autorizado',
        nr_codigo: 'NR-33',
        carga_horaria: 16,
        data_conclusao: isoDay(-380),
        data_vencimento: isoDay(-5),
        user_id: executor.id,
      },
    });

    // Supervisor registra leitura inicial (equipe permanece sem assinatura neste ponto)
    // Vigia não pode registrar medição inicial (403)
    await kit.actors.worker.post(`/pts/${petId}/atmospheric-readings`, {
      expect: 403,
      kind: 'deny',
      body: {
        tipo: 'inicial',
        hora: '08:00',
        oxigenio: 20.9,
        inflamaveis_lel: 0,
        co: 0,
        h2s: 0,
        instrumento: 'MX6',
        calibracao_valida_ate: isoDay(30),
      },
    });

    // Supervisor registra medição inicial fora dos limites -> é persistida
    await kit.actors.tst.post(`/pts/${petId}/atmospheric-readings`, {
      expect: [200, 201],
      kind: 'issue',
      document: 'Leitura inicial fora dos limites',
      body: {
        tipo: 'inicial',
        hora: '08:05',
        oxigenio: 18.5,
        inflamaveis_lel: 0,
        co: 0,
        h2s: 0,
        instrumento: 'MX6',
        calibracao_valida_ate: isoDay(30),
      },
    });

    // 4. Tentativa de aprovação falha exibindo todos os bloqueios sem nomes
    const blockedApprove = await kit.actors.admin.post<{
      message?: string;
      error?: {
        code?: string;
        details?: { reasons?: string[] };
      };
    }>(`/pts/${petId}/approve`, {
      expect: 400,
      kind: 'deny',
      body: {},
    });
    expect(blockedApprove.body.error?.code).toBe('PT_APPROVAL_BLOCKED');
    const reasonsText = (
      blockedApprove.body.error?.details?.reasons ?? []
    ).join(' | ');
    expect(reasonsText).toContain('1 vigia sem assinatura');
    expect(reasonsText).toContain('fora dos limites NR-33');
    expect(reasonsText).toContain('sem ASO válido com resultado "apto"');
    expect(reasonsText).toContain('sem treinamento NR-33 válido');
    for (const personName of participantNames) {
      expect(String(blockedApprove.body.message)).not.toContain(personName);
      expect(reasonsText).not.toContain(personName);
    }

    // 5. Regulariza ASO/NR-33 do executante e assinatura do vigia
    const executorExam = await kit.actors.tst.post<{ id: string }>(
      '/medical-exams',
      {
        expect: 201,
        kind: 'issue',
        document: 'ASO Executante PET',
        body: {
          tipo_exame: 'periodico',
          resultado: 'apto',
          data_realizacao: isoDay(-1),
          user_id: executor.id,
          medico_responsavel: 'Dra. Sintética NR7',
          crm_medico: '000001-MG',
        },
      },
    );

    // ASO "apto" sem data de vencimento não libera a entrada
    const blockedWithoutExpiry = await kit.actors.admin.post<{
      error?: { details?: { reasons?: string[] } };
    }>(`/pts/${petId}/approve`, { expect: 400, kind: 'deny', body: {} });
    expect(blockedWithoutExpiry.body.error?.details?.reasons).toContain(
      '1 pessoa na PET com ASO sem data de vencimento (informe a data no cadastro do exame)',
    );
    await kit.actors.tst.patch(`/medical-exams/${executorExam.body.id}`, {
      expect: 200,
      kind: 'transition',
      body: { data_vencimento: isoDay(364) },
    });
    await kit.actors.tst.post('/trainings', {
      expect: 201,
      kind: 'issue',
      document: 'Treinamento NR-33 Executante',
      body: {
        nome: 'NR-33 Trabalhador Autorizado',
        nr_codigo: 'NR-33',
        carga_horaria: 16,
        data_conclusao: isoDay(-1),
        data_vencimento: isoDay(364),
        user_id: executor.id,
      },
    });
    await kit.actors.tst.put(`/pts/${petId}/signatures`, {
      expect: [200, 201],
      kind: 'transition',
      body: {
        signatures: [
          {
            user_id: supervisor.id,
            signature_data: `data:image/png;base64,${'S'.repeat(120)}`,
            type: 'drawn',
          },
          {
            user_id: vigia.id,
            signature_data: `data:image/png;base64,${'V'.repeat(120)}`,
            type: 'drawn',
          },
          {
            user_id: executor.id,
            signature_data: `data:image/png;base64,${'E'.repeat(120)}`,
            type: 'drawn',
          },
        ],
      },
    });

    // Prova medição inicial antiga (> 30 min) bloqueando a aprovação
    await kit.runInTenant(
      kit.tenant().companyId,
      async () => {
        const ptRepo = kit.getService(DataSource).getRepository(Pt);
        const current = await ptRepo.findOneByOrFail({ id: petId });
        current.medicoes_atmosfericas = [
          {
            id: 'med-expirada-inicial',
            tipo: 'inicial',
            hora: '06:00',
            oxigenio: 20.9,
            inflamaveis_lel: 0,
            co: 0,
            h2s: 0,
            instrumento: 'MX6',
            calibracao_valida_ate: isoDay(30),
            medido_por_id: supervisor.id,
            responsavel: supervisorNome,
            registrado_em: isoHours(-2),
          },
        ];
        await ptRepo.save(current);
      },
      undefined,
      { siteScope: 'all' },
    );

    const blockedStaleReading = await kit.actors.admin.post<{
      error?: { details?: { reasons?: string[] } };
    }>(`/pts/${petId}/approve`, {
      expect: 400,
      kind: 'deny',
      body: {},
    });
    expect(
      (blockedStaleReading.body.error?.details?.reasons ?? []).join(' | '),
    ).toContain('Medição atmosférica inicial expirada');

    // 6. Nova leitura inicial dentro dos limites pelo supervisor -> aprova PET
    await kit.actors.tst.post(`/pts/${petId}/atmospheric-readings`, {
      expect: [200, 201],
      kind: 'issue',
      document: 'Leitura inicial conforme PET',
      body: {
        tipo: 'inicial',
        hora: '08:15',
        oxigenio: 20.9,
        inflamaveis_lel: 0,
        co: 0,
        h2s: 0,
        instrumento: 'MX6',
        calibracao_valida_ate: isoDay(30),
      },
    });
    const approved = await kit.actors.admin.post<PtBody>(
      `/pts/${petId}/approve`,
      {
        expect: [200, 201],
        kind: 'transition',
        body: { reason: 'Condições NR-33 validadas' },
      },
    );
    expect(approved.body.status).toBe('Aprovada');

    // 7. Equipe congelada após aprovação + medições durante o trabalho
    await kit.actors.tst.patch(`/pts/${petId}`, {
      expect: 409,
      kind: 'deny',
      body: { titulo: 'Tentativa após aprovação' },
    });

    // Vigia (sem can_manage_pt) pode registrar medição "durante" na PET
    const duringReading = await kit.actors.worker.post<PtBody>(
      `/pts/${petId}/atmospheric-readings`,
      {
        expect: [200, 201],
        kind: 'issue',
        document: 'Leitura durante trabalho pelo vigia',
        body: {
          tipo: 'durante',
          hora: '09:30',
          oxigenio: 20.8,
          inflamaveis_lel: 0,
          co: 1,
          h2s: 0,
          instrumento: 'MX6',
          calibracao_valida_ate: isoDay(30),
        },
      },
    );
    expect(
      (duringReading.body.medicoes_atmosfericas ?? []).length,
    ).toBeGreaterThanOrEqual(3);

    // Executante fora da função de supervisor/vigia é barrado (403)
    await kit.actors.admin.post(`/pts/${petId}/atmospheric-readings`, {
      expect: 403,
      kind: 'deny',
      body: {
        tipo: 'durante',
        hora: '09:35',
        oxigenio: 20.8,
        inflamaveis_lel: 0,
        co: 0,
        h2s: 0,
        instrumento: 'MX6',
        calibracao_valida_ate: isoDay(30),
      },
    });

    // Vigia sem can_manage_pt não pode lançar leitura em PT comum
    const ordinaryPt = await kit.actors.tst.post<PtBody>('/pts', {
      expect: 201,
      kind: 'issue',
      document: 'PT comum sem espaço confinado',
      body: {
        numero: 'PT-ORD-403-001',
        titulo: 'PT comum para checagem de RBAC de leitura',
        site_id: siteId,
        responsavel_id: supervisor.id,
        data_hora_inicio: isoHours(-1),
        data_hora_fim: isoHours(4),
        espaco_confinado: false,
      },
    });
    await kit.actors.worker.post(
      `/pts/${ordinaryPt.body.id}/atmospheric-readings`,
      {
        expect: 403,
        kind: 'deny',
        body: {
          hora: '09:40',
          oxigenio: 20.9,
          inflamaveis_lel: 0,
          co: 0,
          h2s: 0,
          instrumento: 'MX6',
        },
      },
    );

    // 7.5. Controle de entradas e saídas pelo vigia (NR-33 item 33.3.4)
    const executorNome =
      participantUsers.find((u) => u.id === executor.id)?.nome || 'Executante';
    const initialLog = await kit.actors.worker.get<{
      resumo: { headcount: number; operacao_status: string };
    }>(`/pts/${petId}/acessos`, { expect: 200 });
    expect(initialLog.body.resumo.headcount).toBe(0);
    expect(initialLog.body.resumo.operacao_status).toBe('aberta');

    // Executante fora do papel de vigia/supervisor é bloqueado (403)
    await kit.actors.admin.post(`/pts/${petId}/acessos`, {
      expect: 403,
      kind: 'deny',
      body: { tipo: 'entrada', executante_id: executor.id },
    });

    // Cliente tentando enviar carimbo de tempo falso recebe 400
    await kit.actors.worker.post(`/pts/${petId}/acessos`, {
      expect: 400,
      kind: 'deny',
      body: {
        tipo: 'parada',
        motivo: 'Forjando timestamp',
        registrado_em: '2025-01-01T00:00:00.000Z',
      },
    });

    // Vigia registra entrada do executante autorizado
    const registerEntry = () =>
      kit.actors.worker.post<{
        acessos: Array<{ id: string; tipo: string }>;
        resumo: {
          headcount: number;
          dentro: Array<{ executante_id: string }>;
        };
      }>(`/pts/${petId}/acessos`, {
        expect: 201,
        kind: 'issue',
        document: 'Entrada registrada pelo vigia na PET',
        headers: { 'X-Idempotency-Key': `entrada-${executor.id}` },
        body: {
          tipo: 'entrada',
          executante_id: executor.id,
          observacao: 'Equipado com detector MX6',
        },
      });
    const entryRes = await registerEntry();
    expect(entryRes.body.resumo.headcount).toBe(1);
    expect(entryRes.body.resumo.dentro[0]?.executante_id).toBe(executor.id);

    // O sinal caiu antes da resposta e o vigia tocou de novo: a mesma entrada.
    expect((await registerEntry()).body).toEqual(entryRes.body);

    // Entrar duas vezes -> 400
    await kit.actors.worker.post(`/pts/${petId}/acessos`, {
      expect: 400,
      kind: 'deny',
      body: { tipo: 'entrada', executante_id: executor.id },
    });

    // Encerramento recusado enquanto há alguém dentro (mensagem com contagem, sem nome)
    const blockedCloseInside = await kit.actors.tst.post<{ message?: string }>(
      `/pts/${petId}/finalize`,
      {
        expect: 400,
        kind: 'deny',
        body: {
          condicao_area: 'Limpa e liberada',
          motivo_encerramento: 'Atividades concluídas',
        },
      },
    );
    expect(String(blockedCloseInside.body.message)).toContain(
      '1 trabalhador dentro do espaço confinado',
    );
    expect(String(blockedCloseInside.body.message)).not.toContain(executorNome);

    // Supervisor não listado como vigia é bloqueado (403) com orientação NR-33 33.3.3 g
    await kit.actors.tst.post(`/pts/${petId}/acessos`, {
      expect: 403,
      kind: 'deny',
      body: { tipo: 'parada', motivo: 'Supervisor sem papel de vigia' },
    });

    // Parada e retomada pelo vigia
    await kit.actors.worker.post(`/pts/${petId}/acessos`, {
      expect: 201,
      kind: 'transition',
      body: { tipo: 'parada', motivo: 'Almoço da equipe' },
    });
    await kit.actors.worker.post(`/pts/${petId}/acessos`, {
      expect: 201,
      kind: 'transition',
      body: { tipo: 'retomada', observacao: 'Retorno após pausa' },
    });

    // 8. Prorrogação da PET (> 24h recusada; não-supervisor recusado; válida aceita) antes de eventual abandono
    const validExtensionBody = {
      nova_data_hora_fim: isoHours(9),
      mesmas_atividades_e_riscos: true,
      intervalos_parada_retomada: '12:00 às 13:00',
      mesmos_trabalhadores_vigias_supervisores: true,
      continuidade_e_substituicoes: 'Mesma equipe sem substituições',
      monitoramento_continuo_atmosfera: true,
      presenca_continua_vigia: true,
      medidas_prevencao_reavaliadas: true,
      nova_leitura: {
        hora: '10:00',
        oxigenio: 20.9,
        inflamaveis_lel: 0,
        co: 0,
        h2s: 0,
        instrumento: 'MX6',
        calibracao_valida_ate: isoDay(30),
      },
    };
    await kit.actors.admin.post(`/pts/${petId}/extend`, {
      expect: 403,
      kind: 'deny',
      body: validExtensionBody,
    });
    await kit.actors.tst.post(`/pts/${petId}/extend`, {
      expect: 400,
      kind: 'deny',
      body: {
        ...validExtensionBody,
        nova_data_hora_fim: isoHours(30),
      },
    });
    const extended = await kit.actors.tst.post<PtBody>(`/pts/${petId}/extend`, {
      expect: [200, 201],
      kind: 'transition',
      body: validExtensionBody,
    });
    expect(extended.body.prorrogacoes).toHaveLength(1);

    // Ordem de abandono pelo vigia: impede retomada, anulação e cancelamento/fechamento com gente dentro
    const abandonoRes = await kit.actors.worker.post<{
      acessos: Array<{ id: string; tipo: string }>;
    }>(`/pts/${petId}/acessos`, {
      expect: 201,
      kind: 'transition',
      body: { tipo: 'abandono', motivo: 'Alarme preventivo no setor' },
    });
    const abandonoId = abandonoRes.body.acessos.at(-1)!.id;

    await kit.actors.worker.post(`/pts/${petId}/acessos`, {
      expect: 400,
      kind: 'deny',
      body: { tipo: 'retomada' },
    });
    await kit.actors.worker.post(`/pts/${petId}/acessos`, {
      expect: 400,
      kind: 'deny',
      body: {
        tipo: 'correcao',
        referencia_acesso_id: abandonoId,
        motivo: 'Tentativa indevida de anular abandono',
      },
    });
    await kit.actors.tst.post(`/pts/${petId}/reject`, {
      expect: 400,
      kind: 'deny',
      body: { reason: 'Tentativa de cancelar com trabalhador dentro' },
    });

    // Saída do trabalhador durante evacuação + correção da saída + saída definitiva
    const saidaDuranteAbandono = await kit.actors.worker.post<{
      acessos: Array<{ id: string; tipo: string }>;
      resumo: { headcount: number };
    }>(`/pts/${petId}/acessos`, {
      expect: 201,
      kind: 'transition',
      body: {
        tipo: 'saida',
        executante_id: executor.id,
        observacao: 'Evacuação completa',
      },
    });
    expect(saidaDuranteAbandono.body.resumo.headcount).toBe(0);

    const saidaId = saidaDuranteAbandono.body.acessos.at(-1)!.id;
    await kit.actors.worker.post(`/pts/${petId}/acessos`, {
      expect: 201,
      kind: 'transition',
      body: {
        tipo: 'correcao',
        referencia_acesso_id: saidaId,
        motivo: 'Conferência final de ferramentas pendente',
      },
    });
    const finalExit = await kit.actors.worker.post<{
      resumo: {
        headcount: number;
        prefill_extension: {
          intervalos_parada_retomada: string;
          continuidade_e_substituicoes: string;
        };
      };
    }>(`/pts/${petId}/acessos`, {
      expect: 201,
      kind: 'transition',
      body: {
        tipo: 'saida',
        executante_id: executor.id,
        observacao: 'Saída definitiva do espaço confinado',
      },
    });
    expect(finalExit.body.resumo.headcount).toBe(0);
    expect(
      finalExit.body.resumo.prefill_extension.intervalos_parada_retomada,
    ).toContain('Almoço da equipe');
    expect(
      finalExit.body.resumo.prefill_extension.intervalos_parada_retomada,
    ).toContain('Alarme preventivo no setor');

    // Salvar a PT com o array `prorrogacoes` desatualizado (`[]`) no TypeORM real
    // não deve atualizar nem remover a linha append-only de `pt_prorrogacoes`.
    await kit.runInTenant(
      kit.tenant().companyId,
      async () => {
        const ds = kit.getService(DataSource);
        const ptRepo = ds.getRepository(Pt);
        const prorrogsRepo = ds.getRepository(PtProrrogacao);
        const stalePt = await ptRepo.findOneByOrFail({ id: petId });
        stalePt.prorrogacoes = [];
        await ptRepo.save(stalePt);
        const persistedCount = await prorrogsRepo.count({
          where: { pt_id: petId },
        });
        expect(persistedCount).toBe(1);
      },
      undefined,
      { siteScope: 'all' },
    );

    // 9. PDF final recusado antes de encerrar
    await kit.actors.tst.post(`/pts/${petId}/generate-final-pdf`, {
      expect: 400,
      kind: 'deny',
      body: {},
    });

    // 10. Encerramento após abandono exige motivo "Condição não prevista"
    await kit.actors.admin.post(`/pts/${petId}/finalize`, {
      expect: 403,
      kind: 'deny',
      body: {
        condicao_area: 'Limpa e liberada',
        motivo_encerramento: 'Condição não prevista',
      },
    });
    await kit.actors.tst.post(`/pts/${petId}/finalize`, {
      expect: 400,
      kind: 'deny',
      body: { condicao_area: 'Limpa e liberada' },
    });
    await kit.actors.tst.post(`/pts/${petId}/finalize`, {
      expect: 400,
      kind: 'deny',
      body: {
        condicao_area: 'Limpa e liberada',
        motivo_encerramento: 'Atividades concluídas',
      },
    });
    const finalized = await kit.actors.tst.post<PtBody>(
      `/pts/${petId}/finalize`,
      {
        expect: [200, 201],
        kind: 'transition',
        body: {
          condicao_area: 'Limpa e liberada',
          motivo_encerramento: 'Condição não prevista',
          observacoes: 'Todos os colaboradores saíram do espaço confinado.',
        },
      },
    );
    expect(finalized.body.status).toBe('Encerrada');

    const { code } = await attachFinalPdfAndValidate(kit, kit.actors.tst, {
      base: '/pts',
      id: petId,
      document: 'PET (NR-33)',
      mode: 'generate',
    });

    const downloadedPdf = await downloadFinalPdf(kit, kit.actors.tst, {
      accessPath: `/pts/${petId}/pdf`,
      document: 'PET (NR-33)',
    });
    const finalPdfText = await extractPdfText(downloadedPdf);
    expect(finalPdfText).toContain('CONTROLE DE ENTRADAS E SAÍDAS (NR-33)');
    expect(finalPdfText).toContain('Alarme preventivo no setor');
    expect(finalPdfText).toContain('Saída definitiva do espaço confinado');
    expect(finalPdfText).toContain('Contagem final no espaço confinado: 0');
    expect(finalPdfText).toMatch(/LIE\s*\(%\)/);

    const idempotent = await kit.actors.tst.post<{ generated?: boolean }>(
      `/pts/${petId}/generate-final-pdf`,
      { expect: [200, 201], kind: 'read', body: {} },
    );
    expect(idempotent.body.generated).toBe(false);

    const context = await kit.actors.tst.get<{
      documentCode: string;
      token: string;
    }>(`/pts/${petId}/validation-context`, { expect: 200 });

    await kit.resetSecurityCounters();
    const publicValidation = await publicValidationCall<{
      valid: boolean;
      document: PublicDocumentShape;
    }>(kit, {
      path: '/public/documents/validate',
      query: { code, token: context.body.token },
      expect: [200],
      kind: 'validate',
      document: 'PET encerrada no portal /validar',
    });
    expect(publicValidation.body.valid).toBe(true);
    expect(publicValidation.body.document.type_label).toBe(
      'Permissão de Entrada e Trabalho (PET)',
    );
    expect(publicValidation.body.document.status_label).toBe('Encerrada');
    expect(publicValidation.body.document.details).toEqual(
      expect.arrayContaining([
        {
          label: 'Espaço confinado',
          value: 'Reator R-04 - Boca de visita BV-02',
        },
        {
          label: 'Objetivo da entrada',
          value: 'Inspeção de solda interna e remoção de resíduos',
        },
        {
          label: 'Motivo do encerramento',
          value: 'Condição não prevista',
        },
      ]),
    );
  });

  it('não registra erro de banco durante os fluxos da PET', () => {
    kit.expectNoQueryErrors();
  });
});
