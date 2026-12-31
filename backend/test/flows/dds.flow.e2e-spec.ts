import { DataSource } from 'typeorm';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { ForensicTrailEvent } from '../../src/modules/forensic-trail/entities/forensic-trail-event.entity';
import { TestApp } from '../helpers/test-app';
import {
  attachFinalPdfAndValidate,
  describeFlows,
  SIGNATURE_DATA_URL,
  today,
  useFlowKit,
} from './flow-kit';

type DdsBody = { id: string; status: string };
type InviteLink = {
  participant_user_id?: string;
  participantUserId?: string;
  token?: string;
  signingPath?: string | null;
  signingUrl?: string | null;
};
type InviteResult = { invites?: InviteLink[]; links?: InviteLink[] };
type ApprovalStep = {
  title: string;
  approver_role: string;
  status: string;
  pending_record_id: string | null;
};
type ApprovalFlow = {
  status: string;
  currentStep: ApprovalStep | null;
  steps: ApprovalStep[];
};

const PIN = '4826';

function inviteToken(result: InviteResult): string {
  const links = result.invites ?? result.links ?? [];
  const link = links[0];
  if (!link) {
    throw new Error('DDS: nenhum convite emitido');
  }
  if (link.token) {
    return link.token;
  }
  const path = link.signingPath ?? link.signingUrl ?? '';
  const token = path.split('/').filter(Boolean).pop() ?? '';
  return decodeURIComponent(token.split('?')[0]);
}

describeFlows('Fluxos — DDS (Diálogo Diário de Segurança)', () => {
  const kit = useFlowKit('dds');
  let ddsId: string;

  it('emite o DDS em rascunho com participante', async () => {
    const created = await kit.actors.tst.post<DdsBody>('/dds', {
      expect: 201,
      kind: 'issue',
      document: 'DDS',
      body: {
        tema: 'Uso correto do cinto paraquedista',
        conteudo: 'Inspeção visual, ancoragem e fator de queda',
        data: today(),
        site_id: kit.tenant().siteId,
        facilitador_id: kit.user(Role.TST).id,
        participants: [kit.user(Role.TRABALHADOR).id],
      },
    });
    expect(created.body.status).toBe('rascunho');
    ddsId = created.body.id;
  });

  it('publica o DDS', async () => {
    const published = await kit.actors.tst.patch<DdsBody>(
      `/dds/${ddsId}/status`,
      { expect: 200, kind: 'transition', body: { status: 'publicado' } },
    );
    expect(published.body.status).toBe('publicado');
  });

  it('coleta a assinatura do participante por convite público', async () => {
    const issued = await kit.actors.tst.post<InviteResult>(
      `/dds/${ddsId}/signature-invites`,
      {
        expect: [200, 201],
        kind: 'issue',
        document: 'Convite de assinatura (DDS)',
        body: { participant_user_ids: [kit.user(Role.TRABALHADOR).id] },
      },
    );
    const token = inviteToken(issued.body);
    await kit.actors.anonymous.get(`/public/dds/signature/${token}`, {
      expect: 200,
      kind: 'read',
    });
    await kit.actors.anonymous.post(`/public/dds/signature/${token}`, {
      expect: 400,
      kind: 'deny',
      body: { accepted_terms: false, signature_data: SIGNATURE_DATA_URL },
    });
    await kit.actors.anonymous.post(`/public/dds/signature/${token}`, {
      expect: [200, 201],
      kind: 'transition',
      document: 'Assinatura pública (DDS)',
      body: { accepted_terms: true, signature_data: SIGNATURE_DATA_URL },
    });
    await kit.actors.anonymous.post(`/public/dds/signature/${token}`, {
      expect: [400, 403, 404, 409, 410],
      kind: 'deny',
      body: { accepted_terms: true, signature_data: SIGNATURE_DATA_URL },
    });
    await kit.actors.tst.get(`/dds/${ddsId}/signatures`, { expect: 200 });
  });

  it('aprova o DDS em duas etapas com PIN, respeitando o perfil de cada etapa', async () => {
    for (const actor of [kit.actors.tst, kit.actors.admin]) {
      await actor.post('/auth/signature-pin', {
        expect: [200, 201],
        kind: 'setup',
        body: { pin: PIN, current_password: TestApp.defaultPassword },
      });
    }
    const flow = await kit.actors.tst.post<ApprovalFlow>(
      `/dds/${ddsId}/approvals/initialize`,
      {
        expect: [200, 201],
        kind: 'transition',
        body: {
          steps: [
            { title: 'Conferência técnica SST', approver_role: Role.TST },
            {
              title: 'Aprovação da empresa',
              approver_role: Role.ADMIN_EMPRESA,
            },
          ],
        },
      },
    );
    const firstStep = flow.body.currentStep?.pending_record_id;
    expect(firstStep).toBeTruthy();

    // The company step cannot be decided by the technician and vice versa.
    await kit.actors.admin.post(
      `/dds/${ddsId}/approvals/${firstStep}/approve`,
      {
        expect: 403,
        kind: 'deny',
        body: { pin: PIN },
      },
    );
    await kit.actors.tst.post(`/dds/${ddsId}/approvals/${firstStep}/approve`, {
      expect: [400, 401, 403],
      kind: 'deny',
      body: { pin: '0000' },
    });
    const afterFirst = await kit.actors.tst.post<ApprovalFlow>(
      `/dds/${ddsId}/approvals/${firstStep}/approve`,
      {
        expect: [200, 201],
        kind: 'transition',
        body: { pin: PIN, reason: 'Conteúdo técnico conferido' },
      },
    );
    const secondStep = afterFirst.body.currentStep?.pending_record_id;
    expect(secondStep).toBeTruthy();
    const afterSecond = await kit.actors.admin.post<ApprovalFlow>(
      `/dds/${ddsId}/approvals/${secondStep}/approve`,
      {
        expect: [200, 201],
        kind: 'transition',
        body: { pin: PIN, reason: 'Participação conferida' },
      },
    );
    expect(afterSecond.body.status).toBe('approved');
  });

  it('conclui a auditoria pelo fluxo de aprovação', async () => {
    const current = await kit.actors.tst.get<DdsBody>(`/dds/${ddsId}`, {
      expect: 200,
    });
    expect(current.body.status).toBe('auditado');
    // The manual audit endpoint does not rewrite a signed DDS.
    await kit.actors.admin.patch(`/dds/${ddsId}/audit`, {
      expect: 409,
      kind: 'deny',
      body: {
        auditado_por_id: kit.user(Role.ADMIN_EMPRESA).id,
        data_auditoria: today(),
        resultado_auditoria: 'Conforme',
      },
    });
  });

  it('emite o PDF final do DDS no servidor, recusa 410 em /file e valida no portal público', async () => {
    await kit.actors.tst.post(`/dds/${ddsId}/file`, {
      expect: 410,
      kind: 'deny',
    });

    const validated = await attachFinalPdfAndValidate(kit, kit.actors.tst, {
      base: '/dds',
      id: ddsId,
      document: 'DDS',
      mode: 'generate',
    });

    const events = await kit.runInTenant(
      kit.tenant().companyId,
      () =>
        kit
          .getService(DataSource)
          .getRepository(ForensicTrailEvent)
          .find({
            where: {
              company_id: kit.tenant().companyId,
              module: 'dds_public_validation',
              entity_id: validated.code,
            },
            order: { stream_sequence: 'ASC' },
          }),
      undefined,
      { siteScope: 'all' },
    );

    const outcomes = events.map((event) => event.metadata?.outcome);
    expect(outcomes).toContain('success');
    expect(outcomes).toContain('invalid_token');
    expect(
      events.some(
        (event) =>
          event.event_type === 'PUBLIC_VALIDATION_ATTEMPT' &&
          event.metadata?.source === 'public_documents_validate',
      ),
    ).toBe(true);
  });

  it('mantém o DDS com PDF final bloqueado e arquiva um rascunho', async () => {
    // Observed contract: once the final PDF is attached, no status change is
    // accepted, including archiving (listed in the flows report).
    await kit.actors.admin.patch(`/dds/${ddsId}/status`, {
      expect: 409,
      kind: 'deny',
      body: { status: 'arquivado' },
    });
    const draft = await kit.actors.tst.post<DdsBody>('/dds', {
      expect: 201,
      kind: 'issue',
      document: 'DDS',
      body: {
        tema: 'DDS cancelado por mudança de turno',
        data: today(),
        site_id: kit.tenant().siteId,
        facilitador_id: kit.user(Role.TST).id,
      },
    });
    const draftPdf = await kit.actors.tst.get(
      `/dds/${draft.body.id}/draft-pdf`,
      {
        expect: 200,
        kind: 'read',
      },
    );
    expect(String(draftPdf.headers['content-type'] || '')).toMatch(
      /application\/pdf/i,
    );
    const archived = await kit.actors.admin.patch<DdsBody>(
      `/dds/${draft.body.id}/status`,
      { expect: 200, kind: 'transition', body: { status: 'arquivado' } },
    );
    expect(archived.body.status).toBe('arquivado');
    await kit.actors.admin.get('/dds/observability/overview', { expect: 200 });
  });

  it('nega o DDS a outra empresa e a publicação de modelo', async () => {
    await kit.actors.adminB.get(`/dds/${ddsId}`, {
      expect: [403, 404],
      kind: 'deny',
    });
    const template = await kit.actors.tst.post<DdsBody>('/dds', {
      expect: 201,
      kind: 'issue',
      document: 'DDS (modelo)',
      body: {
        tema: 'Modelo de DDS sobre ergonomia',
        data: today(),
        is_modelo: true,
        site_id: kit.tenant().siteId,
        facilitador_id: kit.user(Role.TST).id,
      },
    });
    await kit.actors.tst.patch(`/dds/${template.body.id}/status`, {
      expect: 400,
      kind: 'deny',
      body: { status: 'publicado' },
    });
  });

  it('aceita assinatura de 150.000 caracteres e recusa 400.001 em PUT /dds/:id/signatures', async () => {
    const created = await kit.actors.tst.post<DdsBody>('/dds', {
      expect: 201,
      kind: 'issue',
      document: 'DDS (assinatura presencial)',
      body: {
        tema: 'Assinatura presencial com desenho extenso',
        conteudo: 'Verificação do limite de 400.000 caracteres',
        data: today(),
        site_id: kit.tenant().siteId,
        facilitador_id: kit.user(Role.TST).id,
        participants: [kit.user(Role.TRABALHADOR).id],
      },
    });

    await kit.actors.tst.put(`/dds/${created.body.id}/signatures`, {
      expect: 400,
      kind: 'deny',
      body: {
        participant_signatures: [
          {
            user_id: kit.user(Role.TRABALHADOR).id,
            signature_data: 'A'.repeat(400_001),
            type: 'drawn',
          },
        ],
      },
    });

    const largeSignature = `data:image/png;base64,${'A'.repeat(150_000 - 22)}`;
    await kit.actors.tst.put(`/dds/${created.body.id}/signatures`, {
      expect: [200, 201],
      kind: 'transition',
      body: {
        participant_signatures: [
          {
            user_id: kit.user(Role.TRABALHADOR).id,
            signature_data: largeSignature,
            type: 'drawn',
          },
        ],
      },
    });
  });

  it('não registra erro de banco durante os fluxos de DDS', () => {
    kit.expectNoQueryErrors();
  });
});
