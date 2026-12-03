# Histórico de alterações nos templates PDF

## 2026-12-02 — PDF-PAG-001: rodapé paisagem da APR

As coordenadas do rodapé passaram a ser calculadas a partir das dimensões reais da página, mantendo as distâncias em relação à borda inferior. Em A4 retrato, os traces existentes permanecem iguais; em A4 paisagem, o rodapé fica dentro da página.

Cada linha preserva o estilo visual já existente em sua base. Na linha main, mantém-se a régua única e a disposição original. Na linha improve/pdf-frontend-polish-20261007, mantém-se a régua institucional em dois segmentos e o ID centralizado. Essa diferença é necessária para preservar os traces e a aparência retrato de cada base.

A alteração cobre somente rodapés de PDFs de rascunho/previsualização gerados no frontend. Os geradores oficiais do backend não foram modificados. A validação funcional usa fixtures sintéticas, sem armazenamento, credenciais, URLs assinadas ou dados reais.

