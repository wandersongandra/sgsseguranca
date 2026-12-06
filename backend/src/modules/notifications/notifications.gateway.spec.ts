import { Server, Socket } from 'socket.io';
import { NotificationsGateway } from './notifications.gateway';

type DeliveredEvent = { event: string; payload: Record<string, unknown> };

function createGatewayHarness() {
  const roomMembers = new Map<string, Set<string>>();
  const clients = new Map<
    string,
    { received: DeliveredEvent[]; rooms: Set<string> }
  >();
  const authPrincipalService = {
    verifyAndResolveAccessToken: jest.fn(),
  };
  const gateway = new NotificationsGateway(authPrincipalService as never);

  gateway.server = {
    to(room: string) {
      return {
        emit(event: string, payload: Record<string, unknown>) {
          for (const socketId of roomMembers.get(room) ?? []) {
            clients.get(socketId)?.received.push({ event, payload });
          }
        },
      };
    },
  } as unknown as Server;

  function createClient(id: string, token: string) {
    const clientState = {
      received: [] as DeliveredEvent[],
      rooms: new Set<string>(),
    };
    clients.set(id, clientState);
    const join = jest.fn((room: string) => {
      clientState.rooms.add(room);
      const members = roomMembers.get(room) ?? new Set<string>();
      members.add(id);
      roomMembers.set(room, members);
      return Promise.resolve();
    });
    const disconnect = jest.fn();
    const socket = {
      id,
      handshake: {
        auth: { token },
        headers: {
          authorization: `Bearer ${token}`,
          'x-company-id': 'company:foreign',
        },
        query: { companyId: 'company:foreign', rooms: 'company:foreign' },
      },
      join,
      disconnect,
    } as unknown as Socket;

    return { socket, join, disconnect, ...clientState };
  }

  return { authPrincipalService, gateway, createClient };
}

describe('NotificationsGateway tenant isolation', () => {
  it('joins only the verified user and company rooms, ignoring client routing data', async () => {
    const { authPrincipalService, gateway, createClient } =
      createGatewayHarness();
    authPrincipalService.verifyAndResolveAccessToken.mockResolvedValue({
      userId: 'user-a',
      companyId: 'company-a',
    });
    const client = createClient('socket-a', 'synthetic-valid-token');

    await gateway.handleConnection(client.socket);

    expect(
      authPrincipalService.verifyAndResolveAccessToken,
    ).toHaveBeenCalledWith('synthetic-valid-token');
    expect(client.join).toHaveBeenCalledTimes(2);
    expect(Array.from(client.rooms).sort()).toEqual([
      'company:company-a',
      'user:user-a',
    ]);
    expect(client.rooms.has('company:foreign')).toBe(false);
  });

  it('does not join a switched super-admin to the selected foreign company', async () => {
    const { authPrincipalService, gateway, createClient } =
      createGatewayHarness();
    authPrincipalService.verifyAndResolveAccessToken.mockResolvedValue({
      userId: 'admin-a',
      companyId: 'company-a',
      role: 'SUPER_ADMIN',
      selectedCompanyId: 'company-foreign',
    });
    const client = createClient('socket-admin', 'synthetic-admin-token');

    await gateway.handleConnection(client.socket);

    expect(client.join).toHaveBeenCalledTimes(2);
    expect(Array.from(client.rooms).sort()).toEqual([
      'company:company-a',
      'user:admin-a',
    ]);
    expect(client.rooms.has('company:company-foreign')).toBe(false);
  });

  it('does not deliver company A events to a company B socket', async () => {
    const { authPrincipalService, gateway, createClient } =
      createGatewayHarness();
    authPrincipalService.verifyAndResolveAccessToken.mockImplementation(
      (token: string) =>
        Promise.resolve(
          token === 'synthetic-company-a-token'
            ? { userId: 'user-a', companyId: 'company-a' }
            : { userId: 'user-b', companyId: 'company-b' },
        ),
    );
    const companyA = createClient('socket-a', 'synthetic-company-a-token');
    const companyB = createClient('socket-b', 'synthetic-company-b-token');
    await gateway.handleConnection(companyA.socket);
    await gateway.handleConnection(companyB.socket);

    gateway.sendToCompany('company-a', 'notification', { id: 'event-a' });

    expect(companyA.received).toEqual([
      { event: 'notification', payload: { id: 'event-a' } },
    ]);
    expect(companyB.received).toEqual([]);
  });

  it.each([
    ['invalid', 'synthetic-invalid-token'],
    ['expired', 'synthetic-expired-token'],
  ])('disconnects a %s access token', async (_state, token) => {
    const { authPrincipalService, gateway, createClient } =
      createGatewayHarness();
    authPrincipalService.verifyAndResolveAccessToken.mockRejectedValue(
      new Error('token rejected'),
    );
    const client = createClient(`socket-${token}`, token);

    await gateway.handleConnection(client.socket);

    expect(client.disconnect).toHaveBeenCalledTimes(1);
    expect(client.join).not.toHaveBeenCalled();
  });
});
