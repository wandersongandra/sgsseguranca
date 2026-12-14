import { act, renderHook, waitFor } from '@testing-library/react';
import { io } from 'socket.io-client';
import type { AppNotification } from '@/services/notificationsService';
import { notificationsService } from '@/services/notificationsService';
import { useRealtimeNotifications } from './useRealtimeNotifications';

jest.mock('socket.io-client', () => ({
  io: jest.fn(() => ({
    on: jest.fn(),
    removeAllListeners: jest.fn(),
    disconnect: jest.fn(),
  })),
}));

jest.mock('@/services/notificationsService', () => ({
  notificationsService: {
    findAll: jest.fn(),
    getUnreadCount: jest.fn(),
    markAllAsRead: jest.fn(),
    markAsRead: jest.fn(),
  },
}));

jest.mock('@/lib/tokenStore', () => ({
  tokenStore: { get: jest.fn(() => 'synthetic-access-token') },
}));

jest.mock('@/lib/api', () => ({
  getApiBaseUrl: jest.fn(() => 'http://127.0.0.1:3011'),
}));

describe('useRealtimeNotifications lifecycle', () => {
  beforeEach(() => {
    (io as unknown as jest.Mock).mockClear();
    jest.mocked(notificationsService.findAll).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      limit: 20,
    });
    jest.mocked(notificationsService.getUnreadCount).mockResolvedValue({ count: 0 });
  });

  it('removes socket listeners and disconnects when the hook unmounts', () => {
    const { unmount } = renderHook(() => useRealtimeNotifications());
    const socket = (io as unknown as jest.Mock).mock.results[0]?.value;

    expect(socket).toBeDefined();
    unmount();

    expect(socket.removeAllListeners).toHaveBeenCalledTimes(1);
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
  });

  it('reloads the notification state when the socket connects to the active scope', async () => {
    const notification: AppNotification = {
      id: 'notification-h6-connect-test',
      type: 'test',
      title: 'Notificação sintética',
      message: 'Escopo atual',
      read: false,
      createdAt: '2026-12-04T00:00:00.000Z',
    };
    jest.mocked(notificationsService.findAll).mockResolvedValue({
      items: [notification],
      total: 1,
      page: 1,
      limit: 20,
    });
    jest.mocked(notificationsService.getUnreadCount).mockResolvedValue({ count: 1 });

    const { result } = renderHook(() => useRealtimeNotifications());
    const socket = (io as unknown as jest.Mock).mock.results[0]?.value;
    const connectHandler = socket.on.mock.calls.find(
      ([event]: [string]) => event === 'connect',
    )?.[1] as (() => void) | undefined;

    expect(connectHandler).toBeDefined();
    await act(async () => {
      connectHandler?.();
    });

    await waitFor(() => {
      expect(result.current.notifications).toEqual([notification]);
      expect(result.current.unreadCount).toBe(1);
    });
    expect(notificationsService.findAll).toHaveBeenCalledTimes(1);
    expect(notificationsService.getUnreadCount).toHaveBeenCalledTimes(1);
  });

  it('starts a fresh notification state and socket after the old scope unmounts', () => {
    const first = renderHook(() => useRealtimeNotifications());
    const previousSocket = (io as unknown as jest.Mock).mock.results[0]?.value;
    const notificationHandler = previousSocket.on.mock.calls.find(
      ([event]: [string]) => event === 'notification',
    )?.[1] as (notification: AppNotification) => void;
    const notification: AppNotification = {
      id: 'notification-h6-test',
      type: 'test',
      title: 'Notificação sintética',
      message: 'Somente fixture do teste',
      read: false,
      createdAt: '2026-12-04T00:00:00.000Z',
    };

    act(() => notificationHandler(notification));
    expect(first.result.current.notifications).toEqual([notification]);
    expect(first.result.current.unreadCount).toBe(1);

    first.unmount();
    expect(previousSocket.disconnect).toHaveBeenCalledTimes(1);

    const next = renderHook(() => useRealtimeNotifications());
    const nextSocket = (io as unknown as jest.Mock).mock.results[1]?.value;

    expect(next.result.current.notifications).toEqual([]);
    expect(next.result.current.unreadCount).toBe(0);
    expect(nextSocket).not.toBe(previousSocket);
    next.unmount();
  });
  it('counts and shows a notification delivered twice only once', () => {
    const { result } = renderHook(() => useRealtimeNotifications());
    const socket = (io as unknown as jest.Mock).mock.results[0]?.value as {
      on: jest.Mock;
    };
    const handler = socket.on.mock.calls.find(([event]) => event === 'notification')?.[1] as
      ((data: AppNotification) => void) | undefined;
    expect(handler).toBeDefined();

    const notification: AppNotification = {
      id: 'notification-duplicate-test',
      type: 'test',
      title: 'Notificação sintética',
      message: 'Entrega duplicada',
      read: false,
      createdAt: '2026-12-08T12:00:00.000Z',
    };

    act(() => {
      handler?.(notification);
      handler?.({ ...notification });
    });

    expect(result.current.notifications).toHaveLength(1);
    expect(result.current.unreadCount).toBe(1);
  });
});
