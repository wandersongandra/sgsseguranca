# Padrão Normativo de Design de PDF — SGS Segurança do Trabalho

Este documento estabelece a especificação normativa para geração, tipografia, cor, layout, sanitização de glifos e verificação automatizada de todos os documentos PDF emitidos pelo SGS.

## 1. Escopo, Motores e Imutabilidade

### 1.1 Motores cobertos
- **Backend HTML → Chromium/Puppeteer** (`backend/Dockerfile`: Debian GNU/Linux 12 Bookworm, Chromium + `fonts-liberation`): Ficha de Entrega de EPI, APR (API), Não Conformidade (API), Relatório Fotográfico (API) e Relatório Mensal (API — template ativo `backend/src/modules/reports/templates/monthly-report.template.html`, carregado dinamicamente por `reports.service.ts`).
- **Frontend jsPDF** (`frontend/src/lib/pdf-system/` e `frontend/src/lib/pdf/`): PT, APR, ARR, Auditoria, CAT, Certificado de Treinamento, Checklist, DDS, DID, Dossiês, RDO, Relatório Diário e Relatório Mensal (cópia local em modo rascunho). Os PDFs oficiais de Não Conformidade e Relatório Fotográfico são gerados exclusivamente no servidor (HTML → Chromium/Puppeteer).
- **Backend jsPDF**: ARR (`arr-official-pdf.ts`), Checklist (`checklists.service.ts`) e Dossiês (`dossiers.service.ts`). Todos os renderizadores jsPDF do backend seguem exatamente as mesmas regras de variante visual, tokens e fallback de glifos do frontend.
- **Backend `pdf-lib`**: capa e consolidação do pacote semanal (`document-bundle.service.ts`).
- **Backend DOCX → LibreOffice**: prévia Word do Relatório Fotográfico (`photographic-reports.word.ts`).

### 1.2 Imutabilidade (T3)
Documentos finalizados e/ou assinados são **imutáveis**. Nenhum PR, script ou migração pode re-renderizar, regenerar ou sobrescrever PDFs finais já armazenados.

### 1.3 Fora de escopo
As 15 rotas `POST` que ainda recebem upload de PDFs gerados no navegador permanecem **fora de escopo** desta iniciativa de padronização visual e serão tratadas em iniciativa dedicada, começando pelo módulo PT.

---

## 2. Linha de Base e Paridade de Renderização

- **Galeria de homologação (`pdf-gallery.yml`):** emite **48 PDFs sintéticos** (`invalidCount: 0`), com paridade de produção (`backendProductionEquivalent: true`, executado dentro da imagem construída a partir de `backend/Dockerfile`), relógio congelado nas amostras de navegador, retenção de **30 dias** e validação automática de:
  - órfãos no fim da página (5a);
  - URL/token/código de validação em oficiais e proibição de link de validação em rascunhos (5b);
  - texto de rascunho (5c);
  - páginas em branco ou apenas com cabeçalho/rodapé (5d);
  - sobreposição de texto (> 1 pt de largura e > 45% da altura, ignorando marca d'água diagonal) (5e);
  - bloqueio de aumento de páginas e comparação textual sem allowlist.
- **Linha de base anterior:** execução `51323181560` na `main` (`acf2c561`).
- **Regra de comparação:** o BEFORE de cada PR é sempre a execução da galeria no base SHA do próprio PR.
- **Nota de jsPDF no CI:** a galeria executa os geradores reais de `frontend/src/lib/pdf/` em Node simulando apenas a rede (`/companies/current/logo` e `/validation-context`).

---

## 3. Padrão Visual Oficial — Variante B ("SGS forte")

A Variante B ("SGS forte") é o **padrão visual oficial do SGS** para todos os documentos. Histórico: a Variante B foi escolhida em vez da Variante A em 2026-12-19, durante o piloto de PT e NC.

| Elemento | Padrão oficial (Variante B — "SGS forte") |
|---|---|
| Cabeçalho | Faixa sólida `industrialBlue` (`#1F4E79`) de ponta a ponta em **todas as páginas**, título e metadados em branco (`#FFFFFF`), logo da empresa sobre placa branca (`#FFFFFF`) à esquerda da faixa (razão social em texto branco quando não houver logo) |
| Número no cabeçalho | `Nº` seguido do **mesmo número do documento** exibido no bloco de identificação; identificador de validação distinto é rotulado `Código`, nunca `Nº` |
| Cabeçalho de tabelas e faixas de seção | Preenchimento sólido `industrialBlue` (`#1F4E79`), texto branco (`#FFFFFF`), mesmo estilo em todas as seções |
| Grade / bordas | Grade cinza `0,5 pt` (`#CBD5E1`) |
| Outros preenchimentos | Nenhum além da faixa de cabeçalho e dos cabeçalhos de tabela/seção |
| Dados | Sem reticências (`…`/`...`) e sem corte; textos longos quebram linha dentro da caixa |
| URL de verificação | Impressa por completo, com quebra de linha, em tinta escura `documentInk` (`#0F172A`), mínimo `6,5 pt` |
| Elementos proibidos | Zero gradientes, zero sombras, zero cards arredondados, zero KPI cards, zero badges |

- **Relaxamento restrito da R4:** a regra R4 é relaxada **unicamente** para a faixa sólida de cabeçalho e o preenchimento de cabeçalho de tabela/seção da Variante B.
- **Caminho único de renderização:** a Variante B é o único layout ativo nos renderizadores jsPDF e HTML do sistema (sem flag de rollout nem caminhos legados).

## 4. Cor de Destaque Única (R3) e Tokens Canônicos

- **Cor de destaque única:** `industrialBlue` = `#1F4E79` (`RGB(31, 78, 121)`).
  - Contraste verificado sobre branco (`#FFFFFF`): **8,66:1** (WCAG AAA) e leitura preservada em impressão P&B.
- **Fonte única de verdade:** `frontend/src/lib/pdf-system/tokens/` (`pdfColors.ts`, `pdfTypography.ts`, `pdfSpacing.ts`, `pdfSemantics.ts`, `visualTokens.ts`, consolidadas em `canonicalTokens.ts`).
- **Espelho obrigatório no backend:** `INSTITUTIONAL_PDF_TOKENS` em `backend/src/shared/services/pdf-institutional-template.ts`.
- **Paridade automatizada:** testes unitários no backend (`pdf-canonical-tokens.parity.spec.ts`) e no frontend (`canonicalTokens.test.ts`) falham o CI se qualquer valor divergir entre os dois lados.

### 4.1 Paleta canônica (`pdfColors`)

| Token | RGB | HEX | Uso normativo |
|---|---|---|---|
| `documentInk` | `15, 23, 42` | `#0F172A` | Texto principal |
| `documentNavy` | `16, 32, 51` | `#102033` | Ênfase estrutural escura |
| `industrialBlue` | `31, 78, 121` | `#1F4E79` | **Cor de destaque única (R3)** |
| `safetyTeal` | `15, 118, 110` | `#0F766E` | Legado — não usar como destaque primário |
| `success` | `22, 101, 52` | `#166534` | Estado conforme / aprovado / risco baixo |
| `warning` | `180, 83, 9` | `#B45309` | Atenção / pendente / risco moderado |
| `danger` | `185, 28, 28` | `#B91C1C` | Não conforme / bloqueado / risco crítico |
| `surface` | `248, 250, 252` | `#F8FAFC` | Superfície neutra clara |
| `surfaceStrong` | `238, 242, 247` | `#EEF2F7` | Superfície neutra (legado) |
| `border` | `203, 213, 225` | `#CBD5E1` | Grade e divisórias `0,5 pt` |
| `muted` | `100, 116, 139` | `#64748B` | Rótulos secundários e rodapé |
| `white` | `255, 255, 255` | `#FFFFFF` | Fundo de página e texto invertido |

### 4.2 Escala tipográfica (`pdfTypography`) e espaçamentos (`pdfSpacing`)

- **Tipografia (pt):** `title: 15.5`, `subtitle: 8.9`, `section: 10.6`, `label: 7.6`, `body: 9.5`, `technicalCaption: 7.8`, `footer: 7`.
  - Mínimo normativo: `7 pt` para corpo/rótulos/rodapé e `6.5 pt` exclusivamente para URL completa de verificação.
  - Máximo de **5 tamanhos distintos** por documento, sempre escolhidos desta escala.
- **Famílias de fonte:**
  - HTML/Chromium: `"Liberation Sans", "DejaVu Sans", sans-serif` (e `"Liberation Mono", "DejaVu Sans Mono", monospace` para códigos/hashes).
  - jsPDF (frontend e backend): `helvetica` (WinAnsi, sem embutimento de fonte).
- **Espaçamento e geometria:**
  - `pageMargin: 15 mm` (mínimo absoluto `12 mm`), espaçamento entre seções `5 mm` (`visualTokens.ts`), `blockGap: 4.5 mm`, `inset: 4.5 mm`, `baseline: 4 mm`.
  - Faixa de título de seção (`MetadataGrid`, `NarrativeSection`, `SemanticTable`, bloco de fechamento): `8,8 mm` de altura, baseline do título em `+6 mm`.
  - `MetadataGrid`: linha de 1 linha mede `12 mm` (rótulo `+4,2 mm`, linha `2,9 mm`, valor `+1,5 mm` abaixo do rótulo, linha `3,81 mm`, folga inferior `3,4 mm`; modo compacto `3,7 / 1,1 / 2,6`). Grades cujos valores são todos `"-"` não são impressas.
  - `NarrativeSection`: texto em `margin + 3,5 mm`, primeira baseline `13,8 mm`, entrelinha `3,81 mm`, folga inferior `3,6 mm`.
  - `EvidenceGallery`: pré-medição antes do desenho, cartões da mesma linha com altura igualada movendo juntos na quebra de página, padding `5 mm` (rótulo `+8`, título `+13,4`), foto preservando proporção.
  - Tabelas: largura total útil (`contentWidth`) e `rowPageBreak: "avoid"` / `tr { break-inside: avoid }` em navegador e servidor. Quebra nativa de palavras longas sem inserir espaços no meio de links ou códigos.
  - Marca d'água de rascunho: somente `"RASCUNHO"`, Helvetica negrito `90 pt`, RGB `150`, opacidade `0,15`, `45°`, centralizada com origem compensando a rotação para manter toda a palavra dentro da folha.
  - Cabeçalho de rascunho: quando o status já é `"Rascunho"`, a segunda linha exibe `"Sem validade oficial"`; nos demais casos exibe `"Rascunho"`. No Relatório Diário, o cabeçalho exibe `"Relatório gerencial"`.
  - Bloco de fechamento unificado (navegador e servidor jsPDF): cartão de verificação com `41%` da largura útil, folga `5 mm`, painel de assinaturas no restante alinhado à margem direita da faixa de seção; prova de assinatura em `26 × 9,4 mm` preservando proporção (ou caixa `"PIN CONFIRMADO"` + 8 caracteres, `"Aceite eletrônico"`, `"Registrado no SGS"`, `"Assinatura registrada"`, ou linha `"assinatura"` apenas para pendentes); QR `23 mm`, código em 1 linha (`8,4` até `7 pt`), link `6,5 pt` abaixo do QR (ou ao lado quando não há assinaturas). Rascunhos não exibem QR, link nem código e exibem `"Rascunho, sem validade como documento oficial. O QR Code de verificação é gerado na emissão oficial."`.
  - Rodapé unificado (navegador e servidor): esquerda `"Emitido pelo SGS"` e `"Gerado em DD/MM/AAAA HH:mm"`; centro `"ID <código>"`; direita `"Página X de Y"` e `"Documento eletrônico SGS"` (ou `"Prévia — documento não oficial"` em rascunhos).
  - Rótulos unificados de assinatura (navegador e servidor, validados por teste de paridade): `hmac` → `"Assinatura eletrônica por PIN"`; `drawn`/`draw` → `"Assinatura desenhada"`; `upload` → `"Assinatura anexada"`; `acknowledgement`/`simple` → `"Aceite eletrônico"`; `facial` → `"Registro facial"`; `digital`, `cpf_pin` e desconhecidos → `"Assinatura eletrônica"` (nunca imprimir tipo cru nem `"Assinatura digital"`).
  - Datas/horas: `DD/MM/AAAA HH:mm` no fuso `America/Sao_Paulo`, sem vírgula e sem segundos. CNPJs sempre com máscara `00.000.000/0000-00`.
  - `border-radius`: máximo `2 px` em HTML/CSS (e `<= 1.4 mm` em jsPDF).
  - Filetes/bordas: `0,5 pt` a `0,75 pt`.
  - Logo da empresa: caixa máxima `14 mm` (altura) × `45 mm` (largura), preservando proporção original; na ausência de logo, exibir o nome da empresa em texto (sem CNPJ nem IDs).

---

## 5. Rubrica Normativa R1–R14

| Regra | Requisito objetivo |
|---|---|
| **R1 — Formato e margens** | A4 retrato (`210 × 297 mm`), exceto APR em A4 paisagem (`297 × 210 mm`) ou tabelas largas justificadas; margens `>= 12 mm` (padrão `15 mm`); sem páginas finais quase vazias. |
| **R2 — Tipografia** | `Liberation Sans` (HTML) / `Helvetica` WinAnsi (jsPDF); `<= 5` tamanhos de `pdfTypography`; mínimo `7 pt` (`6.5 pt` para URL de verificação); sem fontes de sistema/web (`Arial`, `Inter`, `Roboto`, `Segoe UI`, etc.). |
| **R3 — Cor única** | Destaque único `industrialBlue` (`#1F4E79`), contraste `>= 4.5:1` (8,66:1 verificado); cores semânticas restritas a risco/conformidade/autorização. |
| **R4 — Sem visual de app/IA** | Zero gradientes, zero sombras (`box-shadow`/`text-shadow`), zero `border-radius > 2 px`, zero KPI cards, zero badges/pílulas. (Relaxamento exclusivo da Variante B conforme Seção 3.) |
| **R5 — Impressão P&B** | Hierarquia, tabelas, status e assinaturas permanecem legíveis em escala de cinza sem depender de cor isolada. |
| **R6 — Cabeçalho e logo** | Cabeçalho consistente em todas as páginas; logo da empresa à esquerda (`<= 14 × 45 mm`, proporção preservada, fallback textual) isolada por `company_id`. |
| **R7 — Identificação** | Bloco de identificação com razão social, CNPJ, obra/site, responsável técnico, código do documento e data/hora no formato `DD/MM/AAAA HH:mm` (fuso `America/Sao_Paulo`, sem ISO cru). |
| **R8 — Tabelas** | Cabeçalho `thead` repetido em quebras de página, linhas com `break-inside: avoid`, alinhamento numérico consistente e zero texto truncado/sobreposto. |
| **R9 — Assinaturas** | Bloco de assinaturas não órfão com nome completo, CPF mascarado, papel/função e data/hora da assinatura. |
| **R10 — Verificação** | Bloco de verificação contendo código do documento, QR Code legível e URL completa com quebra de linha (`overflow-wrap: anywhere`). O código impresso é o mesmo que a emissão registra e a URL leva o token do portal (`/validation-context`): sem os dois, o QR não valida. |
| **R11 — Rodapé** | Rodapé em todas as páginas com identificação institucional curta e paginação `Página X de Y`. |
| **R12 — Copy limpa** | Proibida copy de marketing/IA ("executivo/executiva", "governança", "consolidação institucional", "rastreabilidade visual", "painel/leitura/síntese executiva", "excelência operacional"). |
| **R13 — Conteúdo assistido por IA** | Quando o documento contiver texto gerado/assistido por IA, exibir aviso conciso, objetivo e factual (sem jargão promocional). |
| **R14 — Consistência entre motores** | Documentos com geração em mais de um motor (ex.: HTML e jsPDF) seguem a mesma hierarquia, tokens, campos obrigatórios e formato de data/código. |

---

## 6. Mapa Normativo de Fallback de Glifos WinAnsi (jsPDF)

Os renderizadores jsPDF (frontend `pdf-system` e backend `arr-official-pdf.ts`, `checklists.service.ts`, `dossiers.service.ts`) mantêm a fonte padrão **Helvetica (WinAnsi / Windows-1252)** com custo de **0 KB** de embutimento.

### 6.1 Regras obrigatórias
1. A conversão ocorre **exclusivamente no momento do desenho (render-time)**; **nunca** altera dados persistidos no banco ou em estado de formulário.
2. Caracteres nativos WinAnsi (Windows-1252) são preservados sem alteração:
   - ASCII imprimível: `U+0020`–`U+007E` (e quebras/tabs `\t`, `\n`, `\r`).
   - Latin-1 Supplement: `U+00A0`–`U+00FF` (incluindo toda a acentuação do português: `á à â ã é ê í ó ô õ ú ç Á À Â Ã É Ê Í Ó Ô Õ Ú Ç º ª § ° ± × ÷`, com `U+00A0` normalizado para espaço comum `" "`).
   - Faixa estendida Windows-1252 (`0x80`–`0x9F`): `€` (`U+20AC`), `‰` (`U+2030`), `™` (`U+2122`), `Š/š`, `Ž/ž`, `Œ/œ`, `Ÿ`, `ƒ`, `†`, `‡`, `ˆ`, `˜`, `‹/›` (exceto pontuação tipográfica normalizada na tabela abaixo).
3. Caracteres de controle não imprimíveis (`U+0000–U+0008`, `U+000B`, `U+000C`, `U+000E–U+001F`, `U+007F`) e caracteres invisíveis zero-width (`U+200B–U+200D`, `U+FEFF`) são removidos.
4. **Nenhum caractere visível pode desaparecer silenciosamente:** qualquer caractere fora do conjunto WinAnsi que não conste no mapa explícito abaixo (incluindo emojis, pictogramas e símbolos não suportados) **deve ser substituído por `"?"`**.

### 6.2 Mapa explícito de substituição (render-time)

| Origem | Unicode | Substituição WinAnsi | Categoria |
|---|---|---|---|
| `≥` | `U+2265` | `">="` | Operador relacional |
| `≤` | `U+2264` | `"<="` | Operador relacional |
| `→` | `U+2192` | `"->"` | Seta direcional |
| `←` | `U+2190` | `"<-"` | Seta direcional |
| `✓` / `✔` | `U+2713` / `U+2714` | `"OK"` | Marcador de conformidade |
| `✗` / `✘` | `U+2717` / `U+2718` | `"X"` | Marcador de não conformidade |
| `₀`–`₉` | `U+2080`–`U+2089` | `"0"`–`"9"` | Subscritos químicos/técnicos (ex.: CO₂ → CO2) |
| `‘ ’ ‚ ‛` | `U+2018`–`U+201B` | `"'"` | Aspas simples tipográficas |
| `“ ” „ ‟` | `U+201C`–`U+201F` | `'"'` | Aspas duplas tipográficas |
| `– — −` | `U+2013`, `U+2014`, `U+2212` | `"-"` | Travessões e sinal de menos |
| `…` | `U+2026` | `"..."` | Reticências |
| `•` | `U+2022` | `"-"` | Marcador de lista |
| `\u00A0` | `U+00A0` | `" "` | Espaço não quebrável |
| Qualquer outro caractere fora de WinAnsi (incl. emojis) | — | `"?"` | Fallback universal obrigatório |

### 6.3 Critério de teste T5
Os testes T5 (frontend e backend jsPDF) devem comprovar:
1. Todos os símbolos do mapa explícito são convertidos exatamente conforme a tabela acima.
2. Caracteres pt-BR nativos WinAnsi (`á é í ó ú ã õ ç º ª § °`) permanecem intactos.
3. Emojis (ex.: `⚠️`, `✅`, `🔥`) e caracteres fora de WinAnsi não mapeados (ex.: `Ω`, `≠`, `∞`) tornam-se `"?"` e **nunca** desaparecem silenciosamente.
4. O objeto/string de entrada original não é mutado.

---

## 7. Lint de Design T6 (Tolerância Zero)

O lint T6 roda nos pipelines de CI de backend e frontend com **tolerância zero** (sem arquivos de allowlist):
- **Backend (`backend/src/shared/services/pdf-design-lint.spec.ts`):**
  - Verifica com zero exceções: gradientes (`linear/radial/conic-gradient`), sombras (`box-shadow`/`text-shadow`), `border-radius > 2px`, emojis e fontes fora do padrão (`Arial`, `Courier New`, `Inter`, `Roboto`, etc.) em todos os renderizadores e templates do inventário, falhando também caso surja um novo renderizador fora do inventário.
- **Frontend (`frontend/src/lib/pdf-system/pdfDesignLint.test.ts`):**
  - Verifica com zero exceções: UTF-8 BOM, emojis em strings literais, caracteres fora de WinAnsi em strings literais estáticas e copy banida pela R12 em `frontend/src/lib/pdf-system/` e `frontend/src/lib/pdf/`.

Qualquer violação nova em backend ou frontend reprova o CI imediatamente.
