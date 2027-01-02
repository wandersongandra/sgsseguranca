import { Role } from '../../src/modules/auth/enums/roles.enum';
import {
  FlowActor,
  attachFinalPdfAndValidate,
  dateIn,
  downloadFinalPdf,
  expectAllWordsInPdf,
  recordLongTextCompleteness,
  describeFlows,
  today,
  useFlowKit,
  PNG_1X1,
} from './flow-kit';

type StatusBody = { id: string; status: string };

describeFlows(
  'Fluxos — CAT, não conformidade, ação corretiva e auditoria',
  () => {
    const kit = useFlowKit('incidentes-conformidade');

    describe('CAT — Comunicação de Acidente de Trabalho', () => {
      let catId: string;

      it('abre a CAT', async () => {
        const created = await kit.actors.tst.post<StatusBody>('/cats', {
          expect: 201,
          kind: 'issue',
          document: 'CAT',
          body: {
            data_ocorrencia: new Date().toISOString(),
            descricao: 'Corte superficial na mão durante manuseio de chapa',
            tipo: 'tipico',
            gravidade: 'leve',
            local_ocorrencia: 'Galpão de corte',
            acao_imediata: 'Primeiros socorros e afastamento da atividade',
            site_id: kit.tenant().siteId,
            worker_id: kit.user(Role.TRABALHADOR).id,
          },
        });
        catId = created.body.id;
        expect(created.body.status).toBe('aberta');
      });

      it('conduz investigação → fechamento', async () => {
        const investigating = await kit.actors.tst.post<StatusBody>(
          `/cats/${catId}/investigation`,
          {
            expect: [200, 201],
            kind: 'transition',
            body: {
              investigacao_detalhes: 'Luva inadequada para o tipo de chapa',
              causa_raiz: 'Especificação de EPI incorreta',
            },
          },
        );
        expect(investigating.body).toMatchObject({
          status: 'investigacao',
          investigated_by_id: kit.user(Role.TST).id,
        });

        // Outra pessoa completa a investigação: vale o nome dela.
        await kit.actors.admin.post(`/cats/${catId}/investigation`, {
          expect: [200, 201],
          kind: 'transition',
          body: {
            investigacao_detalhes: 'Luva inadequada, sem teste de corte',
          },
        });
        const reviewed = await kit.actors.tst.get(`/cats/${catId}`, {
          expect: 200,
        });
        expect(reviewed.body).toMatchObject({
          investigated_by_id: kit.user(Role.ADMIN_EMPRESA).id,
        });

        const closed = await kit.actors.tst.post<StatusBody>(
          `/cats/${catId}/close`,
          {
            expect: [200, 201],
            kind: 'transition',
            body: {
              plano_acao_fechamento: 'Troca do modelo de luva e reciclagem',
              licoes_aprendidas: 'Revisar a matriz de EPI por atividade',
            },
          },
        );
        expect(closed.body).toMatchObject({
          status: 'fechada',
          closed_by_id: kit.user(Role.TST).id,
        });
      });

      it('emite o PDF final da CAT e valida no portal público', async () => {
        await attachFinalPdfAndValidate(kit, kit.actors.tst, {
          base: '/cats',
          id: catId,
          document: 'CAT',
          uploadPath: `/cats/${catId}/pdf/file`,
        });
        await kit.actors.admin.get('/cats/statistics', { expect: 200 });
      });
    });

    describe('Não conformidade e ação corretiva', () => {
      let ncId: string;
      let actionId: string;

      it('registra a não conformidade', async () => {
        const created = await kit.actors.tst.post<StatusBody>(
          '/nonconformities',
          {
            expect: 201,
            kind: 'issue',
            document: 'NC',
            body: {
              codigo_nc: 'NC-FLOW-001',
              tipo: 'Operacional',
              data_identificacao: today(),
              local_setor_area: 'Linha de prensas',
              atividade_envolvida: 'Operação de prensa',
              responsavel_area: 'Supervisor de turno',
              auditor_responsavel: 'Técnico SST',
              descricao: 'Proteção móvel removida da prensa',
              evidencia_observada: 'Prensa operando sem enclausuramento',
              condicao_insegura: 'Zona de prensagem exposta',
              requisito_nr: 'NR-12',
              requisito_item: '12.38',
              risco_perigo: 'Esmagamento',
              risco_associado: 'Amputação',
              risco_nivel: 'Alto',
              status: 'ABERTA',
              site_id: kit.tenant().siteId,
            },
          },
        );
        ncId = created.body.id;
      });

      /**
       * A tela manda a lista de anexos que ela conhece. Aberta antes da foto de
       * um colega, ou vinda de um rascunho, essa lista apagava a evidência.
       */
      it('a edição que não cita uma foto não a apaga; o botão de excluir, sim', async () => {
        const path = `/nonconformities/${ncId}`;
        const photos = async () =>
          (
            await kit.actors.tst.get<{ anexos: string[] }>(path, {
              expect: 200,
            })
          ).body.anexos;

        await kit.actors.tst.post(`${path}/attachments`, {
          expect: 201,
          kind: 'transition',
          attach: [
            {
              field: 'file',
              buffer: PNG_1X1,
              filename: 'prensa.png',
              contentType: 'image/png',
            },
          ],
        });
        await kit.actors.tst.patch(path, {
          expect: 200,
          kind: 'transition',
          body: { ato_inseguro: 'Operação sem bloqueio', anexos: [] },
        });
        expect(await photos()).toHaveLength(1);
        await kit.actors.tst.get(`${path}/attachments/0/access`, {
          expect: 200,
        });

        await kit.actors.tst.delete(`${path}/attachments/0`, {
          expect: 200,
          kind: 'transition',
        });
        expect(await photos()).toEqual([]);
      });

      it('abre a ação corretiva a partir da NC e a conclui', async () => {
        const action = await kit.actors.tst.post<StatusBody>(
          `/corrective-actions/from/nonconformity/${ncId}`,
          { expect: 201, kind: 'issue', document: 'Ação corretiva', body: {} },
        );
        actionId = action.body.id;
        for (const status of ['in_progress', 'done']) {
          const moved = await kit.actors.tst.patch<StatusBody>(
            `/corrective-actions/${actionId}/status`,
            {
              expect: 200,
              kind: 'transition',
              body: {
                status,
                evidence_notes: 'Proteção reinstalada e testada',
              },
            },
          );
          expect(moved.body.status).toBe(status);
        }
      });

      it('recusa encerrar a NC sem a verificação de eficácia', async () => {
        for (const status of ['EM_ANDAMENTO', 'AGUARDANDO_VALIDACAO']) {
          await kit.actors.tst.patch(`/nonconformities/${ncId}/status`, {
            expect: 200,
            kind: 'transition',
            body: { status },
          });
        }
        await kit.actors.tst.patch(`/nonconformities/${ncId}/status`, {
          expect: 422,
          kind: 'deny',
          body: { status: 'ENCERRADA' },
        });
      });

      it('registra ação definitiva e eficácia e encerra a NC', async () => {
        await kit.actors.tst.patch(`/nonconformities/${ncId}`, {
          expect: 200,
          kind: 'transition',
          body: {
            acao_definitiva_descricao:
              'Instalação de proteção fixa com intertravamento',
            acao_definitiva_responsavel: 'Manutenção mecânica',
            acao_definitiva_prazo: dateIn(5),
            verificacao_resultado: 'Sim',
            verificacao_evidencias:
              'Teste do intertravamento registrado em campo',
            verificacao_data: today(),
            verificacao_responsavel: 'Técnico SST',
            assinatura_responsavel_area: 'Supervisor de turno',
            assinatura_tecnico_auditor: 'Técnico SST',
          },
        });
        for (const status of ['ENCERRADA']) {
          const moved = await kit.actors.tst.patch<StatusBody>(
            `/nonconformities/${ncId}/status`,
            { expect: 200, kind: 'transition', body: { status } },
          );
          expect(moved.body.status).toBe(status);
        }
      });

      it('gera o PDF final da NC no servidor e valida no portal público', async () => {
        const { code } = await attachFinalPdfAndValidate(kit, kit.actors.tst, {
          base: '/nonconformities',
          id: ncId,
          document: 'NC',
          mode: 'generate',
          gallery: {
            filename: 'nc-final-api.pdf',
            endpoint:
              'POST /nonconformities/:id/generate-final-pdf → GET /nonconformities/:id/pdf',
          },
        });
        expect(code).toMatch(/^NC-/);
      });

      it('gera o PDF final da NC para empresa sem logo (fallback de cabeçalho)', async () => {
        const tstB = new FlowActor(
          kit,
          'tst-b',
          await kit.login(Role.TST, 'tenantB'),
        );
        const created = await tstB.post<StatusBody>('/nonconformities', {
          expect: 201,
          kind: 'issue',
          document: 'NC (sem logo)',
          body: {
            codigo_nc: 'NC-FLOW-SEMLOGO-001',
            tipo: 'Operacional',
            data_identificacao: today(),
            local_setor_area: 'Galpão auxiliar B',
            atividade_envolvida: 'Inspeção de rotina',
            responsavel_area: 'Supervisor de turno B',
            auditor_responsavel: 'Técnico SST B',
            descricao: 'Sinalização de piso desgastada no corredor de acesso',
            evidencia_observada: 'Faixa de pedestres sem contraste suficiente',
            condicao_insegura: 'Risco de trânsito compartilhado sem demarcação',
            requisito_nr: 'NR-26',
            requisito_item: '26.1',
            risco_perigo: 'Atropelamento',
            risco_associado: 'Lesão em membros',
            risco_nivel: 'Médio',
            status: 'ABERTA',
            site_id: kit.tenant('tenantB').siteId,
          },
        });
        const ncNoLogoId = created.body.id;

        for (const status of ['EM_ANDAMENTO', 'AGUARDANDO_VALIDACAO']) {
          await tstB.patch(`/nonconformities/${ncNoLogoId}/status`, {
            expect: 200,
            kind: 'transition',
            body: { status },
          });
        }
        await tstB.patch(`/nonconformities/${ncNoLogoId}`, {
          expect: 200,
          kind: 'transition',
          body: {
            acao_definitiva_descricao:
              'Repintura da faixa de pedestres com tinta epóxi amarela',
            acao_definitiva_responsavel: 'Manutenção predial',
            acao_definitiva_prazo: dateIn(5),
            verificacao_resultado: 'Sim',
            verificacao_evidencias:
              'Demarcação conferida em campo após secagem',
            verificacao_data: today(),
            verificacao_responsavel: 'Técnico SST B',
            assinatura_responsavel_area: 'Supervisor de turno B',
            assinatura_tecnico_auditor: 'Técnico SST B',
          },
        });
        await tstB.patch(`/nonconformities/${ncNoLogoId}/status`, {
          expect: 200,
          kind: 'transition',
          body: { status: 'ENCERRADA' },
        });

        await attachFinalPdfAndValidate(kit, tstB, {
          base: '/nonconformities',
          id: ncNoLogoId,
          document: 'NC (sem logo)',
          mode: 'generate',
          gallery: {
            filename: 'nc-final-api-sem-logo.pdf',
            endpoint:
              'POST /nonconformities/:id/generate-final-pdf → GET /nonconformities/:id/pdf (sem logo)',
          },
        });
      });

      it('gera o PDF final da NC com ações de 10.000 caracteres sem truncamento', async () => {
        const buildLongAction = (prefix: string): string => {
          const chunks: string[] = [];
          let index = 1;
          while (chunks.join(' ').length < 9_850) {
            const tag = `${prefix}_${String(index).padStart(3, '0')}`;
            chunks.push(
              `Etapa ${tag}: inspeção estrutural da proteção física, validação de intertravamento, registro fotográfico e liberação supervisionada pela equipe de segurança.`,
            );
            index += 1;
          }
          return chunks.join(' ').slice(0, 10_000).trim();
        };

        const acaoImediataLonga = buildLongAction('IMEDIATA');
        const acaoDefinitivaLonga = buildLongAction('DEFINITIVA');
        const acaoPreventivaLonga = buildLongAction('PREVENTIVA');
        expect(acaoImediataLonga.length).toBeGreaterThanOrEqual(9_800);
        expect(acaoDefinitivaLonga.length).toBeGreaterThanOrEqual(9_800);
        expect(acaoPreventivaLonga.length).toBeGreaterThanOrEqual(9_800);

        const created = await kit.actors.tst.post<StatusBody>(
          '/nonconformities',
          {
            expect: 201,
            kind: 'issue',
            document: 'NC (texto longo)',
            body: {
              codigo_nc: 'NC-FLOW-LONG-001',
              tipo: 'Operacional',
              data_identificacao: today(),
              local_setor_area: 'Linha de prensas pesadas — Galpão 4',
              atividade_envolvida: 'Operação e manutenção de prensa hidráulica',
              responsavel_area: 'Supervisor de turno',
              auditor_responsavel: 'Técnico SST',
              descricao:
                'Desvio de proteção em zona de prensagem exigindo plano de ação detalhado de longa extensão.',
              evidencia_observada:
                'Registro técnico com ações imediata, definitiva e preventiva extensas.',
              condicao_insegura: 'Proteção parcial sem bloqueio completo',
              requisito_nr: 'NR-12',
              requisito_item: '12.38',
              risco_perigo: 'Esmagamento',
              risco_associado: 'Lesão grave',
              risco_nivel: 'Alto',
              acao_imediata_descricao: acaoImediataLonga,
              acao_imediata_responsavel: 'Manutenção mecânica',
              acao_imediata_data: today(),
              acao_imediata_status: 'Concluída',
              acao_preventiva_medidas: acaoPreventivaLonga,
              status: 'ABERTA',
              site_id: kit.tenant().siteId,
            },
          },
        );
        const longNcId = created.body.id;

        for (const status of ['EM_ANDAMENTO', 'AGUARDANDO_VALIDACAO']) {
          await kit.actors.tst.patch(`/nonconformities/${longNcId}/status`, {
            expect: 200,
            kind: 'transition',
            body: { status },
          });
        }
        await kit.actors.tst.patch(`/nonconformities/${longNcId}`, {
          expect: 200,
          kind: 'transition',
          body: {
            acao_definitiva_descricao: acaoDefinitivaLonga,
            acao_definitiva_responsavel: 'Engenharia de Segurança',
            acao_definitiva_prazo: dateIn(5),
            verificacao_resultado: 'Sim',
            verificacao_evidencias:
              'Verificação integral em campo concluída sem desvios remanescentes.',
            verificacao_data: today(),
            verificacao_responsavel: 'Técnico SST',
            assinatura_responsavel_area: 'Supervisor de turno',
            assinatura_tecnico_auditor: 'Técnico SST',
          },
        });
        await kit.actors.tst.patch(`/nonconformities/${longNcId}/status`, {
          expect: 200,
          kind: 'transition',
          body: { status: 'ENCERRADA' },
        });

        await attachFinalPdfAndValidate(kit, kit.actors.tst, {
          base: '/nonconformities',
          id: longNcId,
          document: 'NC (texto longo)',
          mode: 'generate',
          gallery: {
            filename: 'nc-final-api-texto-longo.pdf',
            endpoint:
              'POST /nonconformities/:id/generate-final-pdf → GET /nonconformities/:id/pdf (texto longo 10.000 chars)',
          },
        });

        const longPdf = await downloadFinalPdf(kit, kit.actors.tst, {
          accessPath: `/nonconformities/${longNcId}/pdf`,
          document: 'NC (texto longo)',
        });
        const longNcCheckedWords = await expectAllWordsInPdf(
          longPdf,
          `${acaoImediataLonga} ${acaoDefinitivaLonga} ${acaoPreventivaLonga}`,
          'nc-final-api-texto-longo.pdf',
        );
        recordLongTextCompleteness({
          filename: 'nc-final-api-texto-longo.pdf',
          checkedWords: longNcCheckedWords,
        });
      });

      it('cria ação corretiva avulsa com prazo e consulta o SLA', async () => {
        await kit.actors.admin.post('/corrective-actions', {
          expect: 201,
          kind: 'issue',
          document: 'Ação corretiva',
          body: {
            title: 'Sinalizar rota de fuga do galpão',
            description: 'Instalar placas fotoluminescentes',
            site_id: kit.tenant().siteId,
            responsible_user_id: kit.user(Role.TST).id,
            due_date: dateIn(7),
            priority: 'high',
          },
        });
        await kit.actors.admin.get('/corrective-actions/sla/overview', {
          expect: 200,
        });
        await kit.actors.admin.post('/corrective-actions/sla/escalate', {
          expect: [200, 201],
          kind: 'transition',
          body: {},
        });
      });
    });

    describe('Auditoria', () => {
      let auditId: string;

      it('o técnico registra a auditoria e gera ação corretiva a partir dela', async () => {
        const created = await kit.actors.tst.post<StatusBody>('/audits', {
          expect: 201,
          kind: 'issue',
          document: 'Auditoria',
          body: {
            titulo: 'Auditoria interna NR-12',
            data_auditoria: today(),
            tipo_auditoria: 'Interna',
            site_id: kit.tenant().siteId,
            auditor_id: kit.user(Role.TST).id,
            objetivo: 'Verificar proteções de máquinas',
            resultados_nao_conformidades: [
              {
                descricao: 'Prensa sem proteção fixa',
                requisito: 'NR-12 item 12.38',
                evidencia: 'Registro fotográfico sintético',
                classificacao: 'Grave',
              },
            ],
          },
        });
        auditId = created.body.id;
        await kit.actors.admin.post(
          `/corrective-actions/from/audit/${auditId}`,
          {
            expect: 201,
            kind: 'issue',
            document: 'Ação corretiva',
            body: {},
          },
        );
      });

      it('emite o PDF final da auditoria no servidor, valida no portal público e recusa upload legado com 410', async () => {
        const { code } = await attachFinalPdfAndValidate(kit, kit.actors.tst, {
          base: '/audits',
          id: auditId,
          document: 'Auditoria',
          mode: 'generate',
          gallery: {
            filename: 'auditoria-final-api.pdf',
            endpoint:
              'POST /audits/:id/generate-final-pdf → GET /audits/:id/pdf',
          },
        });
        expect(code).toMatch(/^AUD-/);

        await kit.actors.admin.post(`/audits/${auditId}/file`, {
          expect: 410,
          kind: 'deny',
          body: {},
        });
      });

      it('nega a auditoria ao trabalhador e a outra empresa', async () => {
        await kit.actors.worker.post('/audits', {
          expect: 403,
          kind: 'deny',
          body: {},
        });
        await kit.actors.adminB.get(`/audits/${auditId}`, {
          expect: [403, 404],
          kind: 'deny',
        });
      });
    });

    it('não registra erro de banco durante os fluxos', () => {
      kit.expectNoQueryErrors();
    });
  },
);
