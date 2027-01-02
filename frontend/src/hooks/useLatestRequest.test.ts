import { renderHook } from '@testing-library/react';
import { useLatestRequest } from './useLatestRequest';

describe('useLatestRequest', () => {
  it('só o pedido mais novo vale, e nenhum vale depois de sair da tela', () => {
    const { result, unmount } = renderHook(() => useLatestRequest());

    const first = result.current();
    expect(first()).toBe(true);

    const second = result.current();
    expect(first()).toBe(false);
    expect(second()).toBe(true);

    unmount();
    expect(second()).toBe(false);
  });
});
