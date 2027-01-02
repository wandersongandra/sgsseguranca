# Matriz de capacidades offline por módulo

Esta política é a fonte funcional mínima para a experiência móvel offline. A fonte executável está em `frontend/src/lib/offline-capabilities.ts`; alterações nesta tabela devem atualizar os testes e passar por revisão de segurança.

## Estados

- **read-write**: conteúdo já disponível pode ser lido e o módulo pode registrar alterações na fila offline segura para sincronização posterior.
- **read-only**: conteúdo já carregado pode ser consultado; criação, edição, exclusão, envio e geração remota exigem conexão.
- **online-required**: o módulo depende do servidor. A tela não esconde nem bloqueia conteúdo que já esteja renderizado, mas ações e formulários são interrompidos antes de iniciar trabalho.
- **unsupported**: padrão seguro para rotas sem política explícita. Leitura renderizada não é bloqueada; escrita offline não é permitida.

## Baseline

| Módulo | Identificador | Capacidade offline |
| --- | --- | --- |
| APR | `apr` | read-write |
| PT | `pt` | read-write |
| Checklists | `checklists` | read-write |
| ARR | `arr` | read-only |
| DID | `did` | read-only |
| Sites | `sites` | read-only |
| DDS | `dds` | online-required |
| RDO | `rdo` | online-required |
| Não conformidades | `nonconformities` | online-required |
| Treinamentos | `trainings` | online-required |
| Exames médicos | `medical` | online-required |

`unsupported` não aparece como módulo da baseline: ele é deliberadamente o fallback para qualquer rota ainda não classificada.

## Integração e bloqueio antecipado

`OfflineCapabilityBanner` é instalado uma vez no shell do dashboard. Ele:

1. acompanha os eventos `online` e `offline` do navegador;
2. anuncia a capacidade da rota com uma região acessível (`role="status"`, `aria-live="polite"`);
3. mantém a leitura disponível;
4. em módulos que não são `read-write`, bloqueia submissões de formulário no capture phase, antes do handler da página;
5. bloqueia links para fluxos `/new` e controles explicitamente marcados com `data-online-only="true"` ou `data-offline-action="write"`.

Ações custosas que não usam formulário (upload, exportação remota, assinatura, envio ou geração de PDF no servidor) devem usar um desses atributos no elemento acionador. O atributo é um mecanismo de segurança, não apenas uma indicação visual; páginas podem também desabilitar o controle para melhorar a ergonomia.

## Cache e isolamento de tenant

O service worker usa cache versionado e limitado a `offline.html`, manifesto, ícones, logotipo e assets imutáveis de build do Next.js. Navegações são **network-only**, com `offline.html` como fallback. Não entram no cache:

- respostas de API;
- autenticação e login;
- páginas do dashboard;
- contexto ou cabeçalhos de tenant (`x-company-id`/`x-tenant-id`);
- requisições com `Authorization`;
- URLs com query string e dados dinâmicos do Next.js.

Assim, o cache do service worker é público e independente de tenant. Na troca de empresa e na saída do sistema, `clearSensitiveBrowserStorage` remove o cache e a sessão do IndexedDB seguro, além de chaves legadas do `localStorage`. Dados offline de um tenant não são reutilizados no tenant seguinte.

## Fila do que foi salvo sem conexão

Código: `frontend/src/lib/offline-write.ts` (salvar ou guardar) e `frontend/src/lib/offline-sync.ts` (fila e envio).

1. **Inteiro e cifrado.** O documento fica no IndexedDB, cifrado com uma chave que não pode ser extraída, com os mesmos campos que iriam para a API. Credencial nunca é guardada. O filtro de campos sensíveis vale para cache e rascunho, não para a fila: tirar um campo daqui é tirar do documento.
2. **De quem salvou.** Cada item pertence a uma pessoa e a uma empresa. Sair do sistema não o apaga; outra pessoa no mesmo aparelho não o vê nem o envia. O que outra pessoa deixou some depois de 30 dias.
3. **Sai por dois motivos.** O servidor confirmou, ou a pessoa removeu.
4. **Uma vez só.** Toda tentativa leva a mesma `X-Idempotency-Key`, inclusive a primeira, que pode ter chegado ao servidor sem a resposta voltar.
5. **Sem assinatura.** PT e APR com assinatura pendente não entram na fila.

Sem sinal, o token vence e não há como renovar. Isso não encerra a sessão: só a recusa do servidor encerra.

### O que o servidor responde e o que acontece com o item

| Resposta | Código em `error.code` | Item |
| --- | --- | --- |
| 2xx (com `X-Idempotent-Replayed: true` se já tinha gravado) | | sai da fila |
| 409 | `IDEMPOTENCY_RESPONSE_UNAVAILABLE` | sai da fila: já estava gravado |
| 409 | `IDEMPOTENCY_IN_PROGRESS`, `RECORD_BUSY` | tenta de novo sozinho |
| sem resposta, 408, 429, 5xx | | tenta de novo sozinho, até de 5 em 5 minutos |
| 401 | | espera o próximo login |
| 409 | `IDEMPOTENCY_KEY_REUSED` | a criação já foi gravada com o conteúdo antigo; o novo vai como edição de `details.resourceId` |
| 409 | `VERSION_CONFLICT` | fica guardado; outra pessoa mudou o documento |
| 409 | `IDEMPOTENCY_OUTCOME_UNKNOWN` | fica guardado; a pessoa confere a lista e decide reenviar |
| 400, 403, 404, 422 | | fica guardado com o motivo |

A edição que esperou na fila leva `_conflict_guard_updated_at`, o `updated_at` do documento quando a pessoa o abriu. Sem ele, a edição atrasada apagaria a de outra pessoa.

No servidor, a resposta fica cifrada em `idempotency_durable_records` por 30 dias, e a tarefa diária `cleanupExpiredIdempotency` apaga o que venceu.

### Fora da fila

Nos outros módulos, `frontend/src/lib/submission-key.ts` põe a chave em toda criação: se a resposta se perde e a pessoa salva de novo o mesmo conteúdo, o servidor devolve o registro já criado.

## Limites

`navigator.onLine` indica conectividade do dispositivo, não saúde da API. O banner de status da API continua responsável por indisponibilidade do backend. A política não transforma automaticamente módulos `read-write` em offline-first: cada escrita deve passar por `saveOrQueue`.
