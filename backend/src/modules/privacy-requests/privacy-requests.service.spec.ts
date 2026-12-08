import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { TenantService } from '../../shared/tenant/tenant.service';
import type { MailService } from '../../infra/mail/mail.service';
import { User } from '../users/entities/user.entity';
import { PrivacyRequest } from './entities/privacy-request.entity';
import { PrivacyRequestEvent } from './entities/privacy-request-event.entity';
import { PrivacyRequestsService } from './privacy-requests.service';

/* eslint-disable @typescript-eslint/unbound-method */

describe('PrivacyRequestsService', () => {
  let service: PrivacyRequestsService;
  let repository: jest.Mocked<Repository<PrivacyRequest>>;
  let eventsRepository: jest.Mocked<Repository<PrivacyRequestEvent>>;
  let usersRepository: jest.Mocked<Repository<User>>;
  let transaction: jest.Mock;
  let managerGetRepository: jest.Mock;
  let events: string[];
  let mailService: Pick<
    MailService,
    'sendMailSimple' | 'buildGraphiteEmailHtml'
  >;

  beforeEach(() => {
    repository = {
      create: jest.fn(
        (input: Partial<PrivacyRequest>) => input as PrivacyRequest,
      ),
      save: jest.fn((input: PrivacyRequest) => Promise.resolve(input)),
      find: jest.fn(),
      findOne: jest.fn(),
    } as unknown as jest.Mocked<Repository<PrivacyRequest>>;
    eventsRepository = {
      create: jest.fn(
        (input: Partial<PrivacyRequestEvent>) => input as PrivacyRequestEvent,
      ),
      save: jest.fn((input: PrivacyRequestEvent) => Promise.resolve(input)),
      find: jest.fn(),
    } as unknown as jest.Mocked<Repository<PrivacyRequestEvent>>;
    usersRepository = {
      findOne: jest.fn(),
    } as unknown as jest.Mocked<Repository<User>>;
    // Executa o callback como o TypeORM faria dentro de uma transação,
    // entregando um manager que resolve cada entity para o repositório mock.
    events = [];
    managerGetRepository = jest.fn((entity: unknown) =>
      entity === PrivacyRequestEvent ? eventsRepository : repository,
    );
    transaction = jest.fn(
      async <T>(
        callback: (manager: { getRepository: jest.Mock }) => Promise<T>,
      ): Promise<T> => {
        events.push('tx:begin');
        try {
          const result = await callback({
            getRepository: managerGetRepository,
          });
          events.push('tx:commit');
          return result;
        } catch (error) {
          events.push('tx:rollback');
          throw error;
        }
      },
    );
    (repository as unknown as { manager: unknown }).manager = { transaction };
    mailService = {
      sendMailSimple: jest.fn().mockResolvedValue({
        info: {},
        usingTestAccount: false,
      }),
      buildGraphiteEmailHtml: jest.fn().mockReturnValue('<div>html</div>'),
    };

    service = new PrivacyRequestsService(
      repository,
      eventsRepository,
      usersRepository,
      {
        getTenantId: jest.fn().mockReturnValue('company-1'),
      } as unknown as TenantService,
      mailService as MailService,
    );
  });

  it('cria requisição LGPD com SLA interno e tenant atual', async () => {
    const result = await service.createForCurrentUser('user-1', {
      type: 'access',
      description: 'Quero acessar meus dados',
    });

    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        company_id: 'company-1',
        requester_user_id: 'user-1',
        type: 'access',
        status: 'open',
        description: 'Quero acessar meus dados',
      }),
    );
    expect(result.due_at).toBeInstanceOf(Date);
    expect(eventsRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        company_id: 'company-1',
        actor_user_id: 'user-1',
        event_type: 'created',
        to_status: 'open',
      }),
    );
  });

  it('bloqueia leitura de requisição de outro titular para usuário comum', async () => {
    repository.findOne.mockResolvedValue({
      id: 'req-1',
      company_id: 'company-1',
      requester_user_id: 'other-user',
    } as PrivacyRequest);

    await expect(
      service.findOne('req-1', { userId: 'user-1', isAdmin: false }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('exige resumo ao concluir ou rejeitar requisição', async () => {
    repository.findOne.mockResolvedValue({
      id: 'req-1',
      company_id: 'company-1',
      requester_user_id: 'user-1',
      status: 'open',
    } as PrivacyRequest);

    await expect(
      service.updateStatus('req-1', 'admin-1', {
        status: 'fulfilled',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('registra evento ao mudar status da requisição', async () => {
    repository.findOne.mockResolvedValue({
      id: 'req-1',
      company_id: 'company-1',
      requester_user_id: 'user-1',
      status: 'open',
      response_summary: null,
    } as PrivacyRequest);
    repository.save.mockImplementation((input) =>
      Promise.resolve(input as PrivacyRequest),
    );
    usersRepository.findOne.mockResolvedValue({
      id: 'user-1',
      nome: 'Titular',
      email: 'titular@example.com',
      company_id: 'company-1',
    } as User);

    await service.updateStatus('req-1', 'admin-1', {
      status: 'in_review',
      response_summary: 'Em análise pelo controlador.',
    });

    expect(eventsRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        privacy_request_id: 'req-1',
        actor_user_id: 'admin-1',
        event_type: 'status_changed',
        from_status: 'open',
        to_status: 'in_review',
      }),
    );
    expect(mailService.sendMailSimple).toHaveBeenCalledWith(
      'titular@example.com',
      'Atualização da sua requisição de privacidade — SGS',
      expect.stringContaining('Status atual: Em análise'),
      expect.objectContaining({
        companyId: 'company-1',
        userId: 'user-1',
      }),
      undefined,
      expect.objectContaining({
        html: expect.any(String) as string,
        filename: 'privacy-request-req-1',
      }),
    );
  });

  it('não falha atualização quando titular não tem e-mail', async () => {
    repository.findOne.mockResolvedValue({
      id: 'req-1',
      company_id: 'company-1',
      requester_user_id: 'user-1',
      status: 'open',
      response_summary: null,
    } as PrivacyRequest);
    repository.save.mockImplementation((input) =>
      Promise.resolve(input as PrivacyRequest),
    );
    usersRepository.findOne.mockResolvedValue({
      id: 'user-1',
      email: '',
      company_id: 'company-1',
    } as User);

    await expect(
      service.updateStatus('req-1', 'admin-1', {
        status: 'in_review',
      }),
    ).resolves.toMatchObject({ status: 'in_review' });
    expect(mailService.sendMailSimple).not.toHaveBeenCalled();
  });

  it('não falha atualização quando envio de e-mail falha', async () => {
    repository.findOne.mockResolvedValue({
      id: 'req-1',
      company_id: 'company-1',
      requester_user_id: 'user-1',
      status: 'open',
      response_summary: null,
    } as PrivacyRequest);
    repository.save.mockImplementation((input) =>
      Promise.resolve(input as PrivacyRequest),
    );
    usersRepository.findOne.mockResolvedValue({
      id: 'user-1',
      nome: 'Titular',
      email: 'titular@example.com',
      company_id: 'company-1',
    } as User);
    jest
      .mocked(mailService.sendMailSimple)
      .mockRejectedValueOnce(new Error('SMTP indisponível'));

    await expect(
      service.updateStatus('req-1', 'admin-1', {
        status: 'in_review',
      }),
    ).resolves.toMatchObject({ status: 'in_review' });
  });

  describe('atomicidade entre a requisição e o evento de auditoria', () => {
    const openRequest = () =>
      ({
        id: 'req-1',
        company_id: 'company-1',
        requester_user_id: 'user-1',
        status: 'open',
        response_summary: null,
      }) as PrivacyRequest;

    const titular = {
      id: 'user-1',
      nome: 'Titular',
      email: 'titular@example.com',
      company_id: 'company-1',
    } as User;

    it('criar: grava a requisição e o evento "created" na mesma transação', async () => {
      repository.save.mockImplementation((input) => {
        events.push('save:request');
        return Promise.resolve(input as PrivacyRequest);
      });
      eventsRepository.save.mockImplementation((input) => {
        events.push('save:event');
        return Promise.resolve(input as PrivacyRequestEvent);
      });

      await service.createForCurrentUser('user-1', { type: 'access' });

      expect(transaction).toHaveBeenCalledTimes(1);
      expect(managerGetRepository).toHaveBeenCalledWith(PrivacyRequestEvent);
      expect(events).toEqual([
        'tx:begin',
        'save:request',
        'save:event',
        'tx:commit',
      ]);
    });

    it('criar: se o evento falhar, a transação é desfeita e o erro chega ao chamador', async () => {
      eventsRepository.save.mockRejectedValue(new Error('events table down'));

      await expect(
        service.createForCurrentUser('user-1', { type: 'access' }),
      ).rejects.toThrow('events table down');

      expect(events).toContain('tx:rollback');
      expect(events).not.toContain('tx:commit');
    });

    it('atualizar: grava a mudança e o evento na mesma transação e só então envia o e-mail', async () => {
      repository.findOne.mockResolvedValue(openRequest());
      usersRepository.findOne.mockResolvedValue(titular);
      eventsRepository.save.mockImplementation((input) => {
        events.push('save:event');
        return Promise.resolve(input as PrivacyRequestEvent);
      });
      jest.mocked(mailService.sendMailSimple).mockImplementation(() => {
        events.push('mail');
        return Promise.resolve({
          info: {},
          usingTestAccount: false,
        } as never);
      });

      await service.updateStatus('req-1', 'admin-1', { status: 'in_review' });

      expect(events).toEqual(['tx:begin', 'save:event', 'tx:commit', 'mail']);
    });

    it('atualizar: se o evento falhar, desfaz a mudança e NÃO avisa o titular', async () => {
      repository.findOne.mockResolvedValue(openRequest());
      usersRepository.findOne.mockResolvedValue(titular);
      eventsRepository.save.mockRejectedValue(new Error('events table down'));

      await expect(
        service.updateStatus('req-1', 'admin-1', { status: 'in_review' }),
      ).rejects.toThrow('events table down');

      expect(events).toContain('tx:rollback');
      expect(mailService.sendMailSimple).not.toHaveBeenCalled();
    });

    it('atualizar sem mudança de status nem de resposta: sem evento e sem e-mail', async () => {
      repository.findOne.mockResolvedValue({
        ...openRequest(),
        response_summary: 'Mesma resposta.',
      });

      await service.updateStatus('req-1', 'admin-1', {
        status: 'open',
        response_summary: 'Mesma resposta.',
      });

      expect(eventsRepository.save).not.toHaveBeenCalled();
      expect(mailService.sendMailSimple).not.toHaveBeenCalled();
    });

    it('atualizar só a resposta registra "response_updated" e avisa o titular', async () => {
      repository.findOne.mockResolvedValue(openRequest());
      usersRepository.findOne.mockResolvedValue(titular);

      await service.updateStatus('req-1', 'admin-1', {
        status: 'open',
        response_summary: 'Nova resposta.',
      });

      expect(eventsRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ event_type: 'response_updated' }),
      );
      expect(mailService.sendMailSimple).toHaveBeenCalledTimes(1);
    });

    it('falha na busca do titular não derruba uma atualização já confirmada', async () => {
      repository.findOne.mockResolvedValue(openRequest());
      usersRepository.findOne.mockRejectedValue(new Error('users db timeout'));

      await expect(
        service.updateStatus('req-1', 'admin-1', { status: 'in_review' }),
      ).resolves.toMatchObject({ status: 'in_review' });

      expect(events).toContain('tx:commit');
      expect(mailService.sendMailSimple).not.toHaveBeenCalled();
    });
  });

  it('lista eventos depois de validar acesso ao protocolo', async () => {
    repository.findOne.mockResolvedValue({
      id: 'req-1',
      company_id: 'company-1',
      requester_user_id: 'user-1',
    } as PrivacyRequest);
    eventsRepository.find.mockResolvedValue([
      { id: 'event-1', privacy_request_id: 'req-1' } as PrivacyRequestEvent,
    ]);

    const result = await service.listEvents('req-1', {
      userId: 'user-1',
      isAdmin: false,
    });

    expect(result).toHaveLength(1);
    expect(eventsRepository.find).toHaveBeenCalledWith({
      where: { privacy_request_id: 'req-1', company_id: 'company-1' },
      order: { created_at: 'ASC' },
    });
  });
});
