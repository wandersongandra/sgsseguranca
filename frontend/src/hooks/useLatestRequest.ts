'use client';

import { useCallback, useEffect, useRef } from 'react';

/**
 * Numa tela que busca a cada filtro, a resposta que chega por último pode ser
 * a de um pedido antigo. Chame a função devolvida ao iniciar cada busca e só
 * use a resposta se `isLatest()` ainda for verdadeiro.
 */
export function useLatestRequest(): () => () => boolean {
  const latest = useRef(0);

  useEffect(
    () => () => {
      latest.current += 1;
    },
    [],
  );

  return useCallback(() => {
    const request = ++latest.current;
    return () => request === latest.current;
  }, []);
}
