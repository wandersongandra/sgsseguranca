import { Reflector } from '@nestjs/core';
import { UnauthorizedException } from '@nestjs/common';
import { PERMISSIONS_KEY } from '../auth/permissions.decorator';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { WorkerOperationalStatusService } from './worker-operational-status.service';
import { WorkerTimelineService } from './worker-timeline.service';
import { ConsentsService } from '../consents/consents.service';

describe('UsersController', () => {
  let controller: UsersController;
  let usersService: jest.Mocked<
    Pick<
      UsersService,
      'exportMyData' | 'updateAiConsent' | 'findRemovedPaginated'
    >
  >;

  beforeEach(() => {
    usersService = {
      exportMyData: jest.fn(),
      updateAiConsent: jest.fn(),
      findRemovedPaginated: jest.fn(),
    };

    controller = new UsersController(
      usersService as unknown as UsersService,
      {} as WorkerOperationalStatusService,
      {} as WorkerTimelineService,
      {} as ConsentsService,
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

  it('exige permissão can_manage_users no endpoint de pessoas removidas', () => {
    const reflector = new Reflector();
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const handler = UsersController.prototype.findRemoved;

    expect(reflector.get<string[]>(PERMISSIONS_KEY, handler)).toEqual([
      'can_manage_users',
    ]);
  });
});
