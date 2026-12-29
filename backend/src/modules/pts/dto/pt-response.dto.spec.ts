import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { PtAccessLogResponseDto, PtResponseDto } from './pt-response.dto';

describe('PtResponseDto', () => {
  it('exposes typed nested relations and checklist collections', () => {
    const dto = plainToInstance(
      PtResponseDto,
      {
        id: 'pt-1',
        numero: 'PT-001',
        titulo: 'Manutenção elétrica',
        company_id: 'company-1',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        status: 'Pendente',
        trabalho_altura: false,
        espaco_confinado: false,
        trabalho_quente: false,
        eletricidade: true,
        escavacao: false,
        executantes: [
          {
            id: 'user-2',
            nome: 'Executor 1',
            email: 'executor@example.com',
            cpf: '00000000000',
            funcao: 'Eletricista',
            company_id: 'company-1',
            site_id: 'site-1',
            profile_id: 'profile-1',
            profile: { id: 'profile-1', nome: 'TST' },
            status: true,
            created_at: new Date('2026-03-19T10:00:00.000Z'),
            updated_at: new Date('2026-03-19T10:00:00.000Z'),
            internalOnly: 'não deve sair',
          },
        ],
        apr: {
          id: 'apr-1',
          numero: 'APR-001',
          titulo: 'APR da atividade',
          status: 'Aprovada',
          hidden: 'não deve sair',
        },
        trabalho_eletrico_checklist: [
          {
            id: 'nr10',
            pergunta: 'Equipe autorizada NR-10?',
            resposta: 'Sim',
            justificativa: 'Equipe validada',
            anexo_nome: 'evidencia.png',
            debugOnly: 'não deve sair',
          },
        ],
        analise_risco_rapida_checklist: [
          {
            id: 'condicao_incomum_detectada',
            pergunta: 'Houve mudança?',
            secao: 'adicional',
            resposta: 'Sim',
            justificativa: 'Área isolada',
          },
          {
            id: 'controle_prevencao_incendio',
            pergunta:
              'Há controle/equipamento de prevenção de incêndio no local?',
            secao: 'adicional',
            resposta: 'Não aplicável',
            justificativa: 'Sem carga combustível',
          },
        ],
      },
      { excludeExtraneousValues: true },
    );

    expect(dto.executantes).toEqual([
      expect.objectContaining({
        id: 'user-2',
        nome: 'Executor 1',
        email: 'executor@example.com',
      }),
    ]);
    expect(dto.apr).toEqual({
      id: 'apr-1',
      numero: 'APR-001',
      titulo: 'APR da atividade',
      status: 'Aprovada',
    });
    expect(dto.trabalho_eletrico_checklist).toEqual([
      {
        id: 'nr10',
        pergunta: 'Equipe autorizada NR-10?',
        resposta: 'Sim',
        justificativa: 'Equipe validada',
        anexo_nome: 'evidencia.png',
      },
    ]);
    expect(dto.analise_risco_rapida_checklist).toEqual([
      {
        id: 'condicao_incomum_detectada',
        pergunta: 'Houve mudança?',
        secao: 'adicional',
        resposta: 'Sim',
        justificativa: 'Área isolada',
      },
      {
        id: 'controle_prevencao_incendio',
        pergunta: 'Há controle/equipamento de prevenção de incêndio no local?',
        secao: 'adicional',
        resposta: 'Não aplicável',
        justificativa: 'Sem carga combustível',
      },
    ]);
  });

  it('expõe campos de PET NR-33, prorrogações e motivo de encerramento sem vazamento de campos extras', () => {
    const dto = plainToInstance(
      PtResponseDto,
      {
        id: 'pt-pet-1',
        numero: 'PET-001',
        titulo: 'Inspeção no tanque TQ-01',
        company_id: 'company-1',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        status: 'Encerrada',
        trabalho_altura: false,
        espaco_confinado: true,
        trabalho_quente: false,
        eletricidade: false,
        escavacao: false,
        identificacao_espaco_confinado: 'Tanque TQ-01',
        objetivo_entrada: 'Inspeção visual',
        motivo_encerramento: 'Atividades concluídas',
        supervisores_entrada: [
          {
            id: 'sup-1',
            nome: 'Carlos Supervisor',
            funcao: 'Supervisor NR-33',
            cpf: '99999999999',
            company_id: 'company-1',
            status: true,
            secretField: 'ignorar',
          },
        ],
        vigias: [
          {
            id: 'vig-1',
            nome: 'Bruno Vigia',
            funcao: 'Vigia de Entrada',
            company_id: 'company-1',
            status: true,
          },
        ],
        medicoes_atmosfericas: [
          {
            id: 'med-1',
            tipo: 'inicial',
            hora: '08:00',
            oxigenio: 20.9,
            inflamaveis_lel: 0,
            co: 0,
            h2s: 0,
            instrumento: 'Detector Multi-Gás',
            calibracao_valida_ate: '2026-12-31',
            medido_por_id: 'sup-1',
            responsavel: 'Carlos Supervisor',
            registrado_em: '2026-06-01T08:00:00.000Z',
          },
        ],
        prorrogacoes: [
          {
            id: 'prorr-1',
            pt_id: 'pt-pet-1',
            prorrogado_por_id: 'sup-1',
            data_hora_fim_anterior: '2026-06-01T16:00:00.000Z',
            nova_data_hora_fim: '2026-06-01T18:00:00.000Z',
            mesmas_atividades_e_riscos: true,
            intervalos_parada_retomada: 'Sem intervalos',
            mesmos_trabalhadores_vigias_supervisores: true,
            continuidade_e_substituicoes: 'Mesma equipe',
            monitoramento_continuo_atmosfera: true,
            presenca_continua_vigia: true,
            medidas_prevencao_reavaliadas: true,
            leitura_id: 'med-2',
            created_at: '2026-06-01T15:30:00.000Z',
            internalDebug: 'nao-expor',
          },
        ],
      },
      { excludeExtraneousValues: true },
    );

    expect(dto.identificacao_espaco_confinado).toBe('Tanque TQ-01');
    expect(dto.objetivo_entrada).toBe('Inspeção visual');
    expect(dto.motivo_encerramento).toBe('Atividades concluídas');
    expect(dto.supervisores_entrada?.[0]).toEqual(
      expect.objectContaining({
        id: 'sup-1',
        nome: 'Carlos Supervisor',
        funcao: 'Supervisor NR-33',
      }),
    );
    expect(
      (dto.supervisores_entrada?.[0] as unknown as Record<string, unknown>)
        ?.secretField,
    ).toBeUndefined();
    expect(dto.vigias?.[0]?.nome).toBe('Bruno Vigia');
    expect(dto.medicoes_atmosfericas?.[0]).toMatchObject({
      tipo: 'inicial',
      calibracao_valida_ate: '2026-12-31',
      medido_por_id: 'sup-1',
    });
    expect(dto.prorrogacoes?.[0]).toEqual(
      expect.objectContaining({
        id: 'prorr-1',
        leitura_id: 'med-2',
        intervalos_parada_retomada: 'Sem intervalos',
      }),
    );
    expect(
      (dto.prorrogacoes?.[0] as unknown as Record<string, unknown>)
        ?.internalDebug,
    ).toBeUndefined();
  });

  it('expõe PtAccessLogResponseDto sanitizado sem vazar CPF, e-mail ou campos internos', () => {
    const logDto = plainToInstance(
      PtAccessLogResponseDto,
      {
        pt: {
          id: 'pt-1',
          numero: 'PET-001',
          titulo: 'Tanque',
          status: 'Aprovada',
          espaco_confinado: true,
          identificacao_espaco_confinado: 'TQ-01',
          objetivo_entrada: 'Inspeção',
          data_hora_inicio: '2026-12-29T12:00:00.000Z',
          data_hora_fim: '2026-12-29T20:00:00.000Z',
          supervisores_entrada: [
            {
              id: 'sup-1',
              nome: 'Carlos',
              funcao: 'Engenheiro',
              cpf: '123',
              email: 'x@y.z',
            },
          ],
          vigias: [],
          executantes: [],
          medicoes_atmosfericas: [],
        },
        acessos: [
          {
            id: 'acc-1',
            pt_id: 'pt-1',
            tipo: 'entrada',
            executante_id: 'exec-1',
            executante: {
              id: 'exec-1',
              nome: 'Marcos',
              funcao: 'Soldador',
              cpf: '999',
              email: 'm@y.z',
            },
            registrado_por_id: 'vig-1',
            registrado_por: { id: 'vig-1', nome: 'Bruno', funcao: 'Vigia' },
            registrado_em: '2026-12-29T12:10:00.000Z',
            company_id: 'company-1',
          },
        ],
        resumo: {
          operacao_status: 'aberta',
          headcount: 1,
          dentro: [
            {
              executante_id: 'exec-1',
              nome: 'Marcos',
              funcao: 'Soldador',
              entrada_em: '2026-12-29T12:10:00.000Z',
              ultimo_acesso_id: 'acc-1',
            },
          ],
          intervalos_parada_retomada: [],
          prefill_extension: {
            intervalos_parada_retomada: '',
            continuidade_e_substituicoes: '',
          },
        },
      },
      { excludeExtraneousValues: true },
    );

    expect(
      (
        logDto.pt.supervisores_entrada?.[0] as unknown as Record<
          string,
          unknown
        >
      )?.cpf,
    ).toBeUndefined();
    expect(
      (logDto.acessos[0]?.executante as unknown as Record<string, unknown>)
        ?.email,
    ).toBeUndefined();
    expect(
      (logDto.acessos[0] as unknown as Record<string, unknown>)?.company_id,
    ).toBeUndefined();
    expect(logDto.resumo.headcount).toBe(1);
  });
});
