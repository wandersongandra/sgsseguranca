import { renderHook } from '@testing-library/react';
import { io } from 'socket.io-client';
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
  });

  it('removes socket listeners and disconnects when the hook unmounts', () => {
    const { unmount } = renderHook(() => useRealtimeNotifications());
    const socket = (io as unknown as jest.Mock).mock.results[0]?.value;

    expect(socket).toBeDefined();
    unmount();

    expect(socket.removeAllListeners).toHaveBeenCalledTimes(1);
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
  });
});
