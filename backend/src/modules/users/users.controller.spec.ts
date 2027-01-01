import { Reflector } from '@nestjs/core';
import { UnauthorizedException } from '@nestjs/common';
import { PERMISSIONS_KEY } from '../auth/permissions.decorator';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { WorkerOperationalStatusService } from './worker-operational-status.service';
import { WorkerTimelineService } from './worker-timeline.service';
import { ConsentsService } from '../consents/consents.service';
import { AuthService } from '../auth/auth.service';

describe('UsersController', () => {
  let controller: UsersController;
  let usersService: jest.Mocked<
    Pick<
      UsersService,
      'exportMyData' | 'updateAiConsent' | 'findRemovedPaginated' | 'update'
    >
  >;
  const endAllSessions = jest.fn();

  beforeEach(() => {
    usersService = {
      exportMyData: jest.fn(),
      updateAiConsent: jest.fn(),
      findRemovedPaginated: jest.fn(),
      update: jest.fn().mockResolvedValue({ company_id: 'company-1' }),
    };
    endAllSessions.mockReset();

    controller = new UsersController(
      usersService as unknown as UsersService,
      {} as WorkerOperationalStatusService,
      {} as WorkerTimelineService,
      {} as ConsentsService,
      { endAllSessions } as unknown as AuthService,
    );
  });

  it('bloqueia export quando o request não possui usuário autenticado', async () => {
    await expect(controller.exportMyData({} as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(usersService.exportMyData).not.toHaveBeenCalled();
  });

  it('bloqueia update de consentimento sem usuário autenticado', async () => {
    await expect(
      controller.updateMyAiConsent({ consent: true }, {} as never),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(usersService.updateAiConsent).not.toHaveBeenCalled();
  });

  it('encerra as sessões da pessoa só quando a senha dela é trocada', async () => {
    await controller.update('user-1', { nome: 'Nome novo' });
    expect(endAllSessions).not.toHaveBeenCalled();

    await controller.update('user-1', { password: 'Senha#Nova2027' });
    expect(endAllSessions).toHaveBeenCalledWith('user-1', 'company-1');
  });

  it('exige permissão can_manage_users no endpoint de pessoas removidas', () => {
    const reflector = new Reflector();
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const handler = UsersController.prototype.findRemoved;

    expect(reflector.get<string[]>(PERMISSIONS_KEY, handler)).toEqual([
      'can_manage_users',
    ]);
  });
});
