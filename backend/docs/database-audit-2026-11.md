# Auditoria do banco de dados — 2026-11 (achados da fase estática)

Escopo desta rodada: leitura de código e specs. **Nada foi executado contra nenhum banco.**
Não há Docker nem `psql` na máquina de desenvolvimento, então os scripts
`verify-tenant-rls.js`, `database-security-posture-check.js`,
`database-remediation-audit.js` e `db-audit-checks.sql` ainda não rodaram.

## Baseline
- `npm run type-check` (backend): sem erros.
- `jest src/infra/database src/shared/database`: 39 suites, 221 testes, todos passando.

## Achados

### F1 — P1 — Jobs cross-tenant podem rodar vazios sem erro após as migrations 361 + 397
**Status: corrigido (código, sem migration).** Os três métodos de `CompaniesService` usam `PrivilegedDbService.withRequiredPrivilegedClient`; exige `DATABASE_ADMIN_URL` na API e no worker.

**Evidência**
- `1709000000361` revoga `sgs_rls_bypass` de `sgs_app`. Desde então `is_super_admin()` é sempre `false` para a conexão de runtime.
- `1709000000397` troca a policy `companies_tenant_isolation` de volta para `is_super_admin()` (a `364` tinha usado a GUC como remendo).
- `companies.service.ts:344-393` e `:471-486` (`markExpiredTrials`, `findTrialsExpiringIn`, `findAllActive`) usam `runAsGlobalSuperAdmin`, que só define a GUC na conexão `sgs_app`. Não usam `PrivilegedDbService`.
- O próprio `privileged-db.service.ts` descreve esse defeito: SELECT devolve 0 linhas e UPDATE afeta 0 linhas, sem erro.
- A migration `372` já registra que esse defeito aconteceu antes ("trials nunca eram marcados como expirados").

**Impacto (se 361 e 397 estiverem aplicadas no ambiente)**
- Trials nunca expiram e os avisos D-7/D-3/D-1 não são enviados (`trial-lifecycle.scheduler.ts`).
- Retenção documental não enfileira nenhum tenant (`document-retention.scheduler.ts:46`).
- `cleanup.task.ts:323` e `:405`, `mail.service.ts:2246` e `cache-warming.service.ts:84` iteram sobre zero tenants.
- `findAllActive` grava o resultado vazio no cache por 1 hora.

**Não confirmado:** se 361 e 397 já estão aplicadas em produção. Precisa ser checado no banco.

**Correção proposta**
- Rotear os três métodos por `privilegedDb.withRequiredPrivilegedClient(...)`, falhando fechado (503) quando `DATABASE_ADMIN_URL` faltar. Padrão já usado em `cleanup.task.ts` e `gdpr-deletion.service.ts`.
- Não cachear lista vazia em `findAllActive`.
- Testes unitários cobrindo: conexão privilegiada ausente → erro, não lista vazia.

### F2 — P3 — `CREATE INDEX` sem `CONCURRENTLY` em migrations antigas
Ocorre em migrations históricas já aplicadas (`1700000000001`, `…03`, `…04`, `…091`, `…183` etc.).
Sem ação: editar migration aplicada não muda nada. A regra vale para migrations novas.
Pendente: confirmar se `0407` e `0410` precisam de `transaction = false`.

### F3 — P2 — Escalonamento de SLA de CAPA descarta notificações e faz N+1
**Status: corrigido (código, sem migration).** Deduplicação por (destinatário, título, ação) com uma única consulta por execução; gestores carregados uma vez por execução; notificações criadas antes de gravar o estado da ação, o que torna a repetição idempotente (em vez de uma transação atravessando o `NotificationsService`). Testes em `corrective-actions.service.spec.ts`.

`corrective-actions.service.ts:593-636` (`refreshOverdueActions`).
- A deduplicação procura notificação do mesmo `userId` + mesmo `title` (`Escalonamento SLA CAPA Nível N`) criada hoje. O título não inclui o id da ação, então um responsável com 2 ou mais ações vencidas no mesmo nível recebe aviso só da primeira.
- Mesmo assim `escalation_level` e `last_reminder_at` são gravados em todas as ações (`:633-635`), então as demais ficam marcadas como "lembradas" sem aviso e, no nível 2, nunca mais são reavaliadas (`:596`).
- Para o nível >= 2, `getEscalationRecipients` (`:654-669`) carrega todos os usuários ativos da empresa com a relação `profile` a cada ação vencida: O(ações x usuários), sem limite.
- Os writes por ação (notificação + save) não são atômicos.

**Correção proposta:** deduplicar por `data->>'correctiveActionId'` (a coluna `notifications.data` é `jsonb`); resolver os gestores uma vez por empresa por execução; mover `save` e notificação para a mesma transação por ação.

### F4 — P2 — Policy de `epis` ainda confia na GUC mutável
**Status: migration escrita, NÃO aplicada em nenhum banco.** `1709000000423-harden-epis-rls-role-gate.ts` + contract spec; diferida em produção (`migration-deferral-policy.cjs`) e adicionada como passo 21 de `database-remediation-2026-11.md`. Usa `ALTER POLICY` com `current_company()` e `is_super_admin()`, com o mesmo preflight da `410`. Revisão de código não achou caminho do runtime que dependa do acesso cross-tenant a `epis` (dashboard filtra por `company_id`, backup usa `PrivilegedDbService`, worker de vencimento roda por tenant, seed não toca `epis`); confirmar no ambiente-alvo antes de aplicar.

`1709000000315-epis-rls-with-check.ts` cria `tenant_isolation_policy` com `current_setting('app.is_super_admin', true) = 'true'`. Nenhuma migration posterior a altera (as de `user_sites`, `photographic_reports`, `companies` e `rdo_audit_events` foram ou serão endurecidas por `410`, `395`, `397` e `422`).
- Qualquer código no runtime que consiga executar `set_config('app.is_super_admin','true')` lê e escreve `epis` de todos os tenants.
- O cast `''::uuid` em `app.current_company_id` vazio lança erro em vez de devolver 0 linhas.
- `database-security-posture-check.js:295` e `db-audit-checks.sql` (seção 7.4) já detectam esse padrão em geral, então o script apontaria `epis` ao rodar.

**Correção proposta:** nova migration (a partir de `1709000000423`) que recria a policy com `current_company()` / `is_super_admin()` e `NULLIF` no cast, com contract spec, no mesmo padrão da `410`/`395`.

### F5 — P2 — Índices ausentes em `corrective_actions` e `risk_history` (achado original corrigido)
**Status: migration escrita, NÃO aplicada em nenhum banco.** `1709000000424-add-corrective-actions-and-risk-history-indexes.ts` + contract spec. Não está na lista de diferidas: é só aditiva (`CREATE INDEX CONCURRENTLY IF NOT EXISTS`, `transaction = false`) e deve seguir o fluxo normal de `release:migrate`.

**Correção do achado original.** A primeira versão dizia que `corrective_actions`, `epis`, `machines`, `tools` e `risk_history` não tinham nenhum índice secundário. Isso estava errado para três delas: a busca por `CREATE INDEX ... ON "<tabela>"` não enxerga índices criados por laço sobre uma lista de tabelas. Na verdade:
- `epis`, `machines`, `tools`: a `0024` cria `idx_<tabela>_company_created` e `idx_<tabela>_company_status` para toda tabela com `company_id` + `created_at`/`status`; `epis` ainda tem o parcial da `0203` e `(company_id, validade_ca)` da `0120`. **Sem lacuna, nenhum índice novo.**
- `corrective_actions`: tem só `(company_id, status)`, `(company_id, created_at)` e o parcial `(company_id)`.
- `risk_history`: criada na `0030` com FK `risk_id` ON DELETE CASCADE e nunca recebeu índice.

**O que a migration cria**, cada um ligado a uma consulta real do serviço:
| Índice | Consulta |
|---|---|
| `IDX_corrective_actions_company_due_active (company_id, due_date) WHERE deleted_at IS NULL` | listagem `ORDER BY due_date`, "vencendo em 48h", varredura de vencidas |
| `IDX_corrective_actions_company_site_due_active (company_id, site_id, due_date) WHERE deleted_at IS NULL` | usuários restritos a uma obra (`site_id = :siteId`) |
| `IDX_corrective_actions_company_source_active (company_id, source_type, source_id) WHERE deleted_at IS NULL AND source_id IS NOT NULL` | deduplicação ao criar ação a partir de NC/auditoria |
| `IDX_corrective_actions_responsible_user (responsible_user_id) WHERE responsible_user_id IS NOT NULL` | FK sem índice (exclusão/anonimização de usuário) |
| `IDX_risk_history_risk_created (risk_id, created_at DESC)` | FK `risk_id` com CASCADE |

A migration remove antes um índice `INVALID` deixado por um `CONCURRENTLY` interrompido (senão `IF NOT EXISTS` o pularia para sempre) e falha fechado se tabela ou coluna esperada não existir.

**Ainda precisa de banco:** `pg_indexes` / `EXPLAIN` para medir o ganho real; os índices foram escolhidos pelas consultas no código, não por plano de execução.

### F6 — P2 — Escritas multi-passo sem transação
**Status: corrigido (código, sem migration).** `replaceRecoveryCodes` calcula os hashes antes e faz delete + save numa transação; `publishVersion` retira a versão ativa e cria a nova numa transação com lock pessimista na versão ativa. Testes em `mfa.service.spec.ts` e `consents.service.spec.ts`.

- `mfa.service.ts:666-691` `replaceRecoveryCodes`: apaga os códigos de recuperação e só depois faz o hash (argon2) e grava os novos. Falha no meio deixa o usuário sem nenhum código.
- `consents.service.ts:313-330` `publishVersion`: aposenta a versão ativa e depois cria a nova. Falha entre os dois passos deixa o tipo de consentimento sem versão ativa, e duas publicações concorrentes podem deixar duas ativas.

**Correção proposta:** calcular os hashes antes do `delete` e executar delete + save em uma transação; em `publishVersion`, transação com lock na versão ativa.

### F7 — P3 — `Arr` não declara o índice criado pela migration 411
**Status: corrigido (só entity, sem migration).** `arr.entity.ts` agora declara `UQ_arrs_document_code_company_active` com as mesmas colunas e o mesmo predicado da `411`; `partial-unique-entity-contract.spec.ts` passou a cobrir a `Arr` (unicidade, colunas e predicado).
`1709000000411` cria `UQ_arrs_document_code_company_active`; `arr.entity.ts` só declara `IDX_arrs_company_created` e `IDX_arrs_status`. Sem impacto em runtime (sem `synchronize`), mas o contrato entity/schema fica incompleto.

### F2 — P3 — `CREATE INDEX` sem `CONCURRENTLY` em migrations antigas
(ver acima)

## Verificado e sem problema
- Os nomes dos 17 índices parciais declarados nas entities batem com os criados na `412`.
- `tenant-db-context.service.ts`: o `set_config(..., false)` por sessão é reescrito a cada `pool.connect()` e falha fechado. O único `set_config` manual de sessão fora dele está em `cache-refresh.service.ts:59`, na conexão administrativa (não patchada), com `RESET` em `finally`. Não há `new Pool` ou `new DataSource` na aplicação além do pool privilegiado e do DataSource de provisionamento.
- Os loops com `await` de `aprs-workflow.service.ts:710` e `photographic-reports.service.ts:1885/1891/2122` são sequenciais de propósito, dentro de transação (reordenação em duas fases por causa de unicidade de ordem). Sem ação.
- `createQueryRunner` em `auth.service.ts:924` e `rls-validation.service.ts:302` liberam o runner em `finally`.
- `GDPRDeletionService` usa `withRequiredPrivilegedClient` nas operações cross-tenant.
- Os três schedulers (`trial-lifecycle`, `gdpr-retention-cleanup`, `document-retention`) delegam a serviços; o problema real está nos serviços (F1), não nos schedulers.
- Sem SQL com interpolação de entrada de usuário nos módulos revisados.

## Pendente (precisa de banco ou de leitura adicional)
Precisa de banco:
1. Lista real de tabelas com `company_id` sem RLS / FORCE RLS / policy por comando (rodar `verify-tenant-rls.js`).
2. Dados existentes que violariam os novos índices únicos parciais (`db-audit-checks.sql`).
3. `pg_indexes` para confirmar F5 e saber se as migrations `361` e `397` estão aplicadas (F1).

Nada mais por ler na lista original de serviços com 2 `save` sem `.transaction(`: `activities`, `audits`, `medical-exams`, `trainings`, `risks`, `sites`, `profiles`, `document-import` e `document-videos` foram lidos (ver F15-F20). Não foram lidos os serviços com 3 ou mais `save` que **já usam** transação (`aprs`, `pts`, `rdos`, `dds`, `checklists`, `photographic-reports`, `users`, `tenant-lifecycle`, `companies`, `epi-assignments`, `arrs`, `nonconformities`, `cats` fora da numeração): a transação existe, mas não foi verificado se cobre todos os passos.

## Itens resolvidos na leitura estática
- **DDS `site_id` (sem drift no banco).** O `CREATE TABLE` inicial define `dds.site_id uuid NOT NULL` com FK sem `ON DELETE` (NO ACTION); nenhuma migration o afrouxa (`DROP NOT NULL` só existe para `users.cpf/funcao`, `signatures`/`notifications.company_id` e outros, nunca `dds`), e a `419` mantém `NO ACTION` e `nullable: false`. Quem estava em drift era a entity **commitada** (`nullable: true` + `onDelete: 'SET NULL'`); a alteração no working tree a alinha ao banco. Sem migration necessária. Observação: `dds.service.ts:138` e `:388` ainda tratam `site_id` como `string | null` em tipos internos, inofensivo.
- **Entities sem `@Index` (sem lacuna acionável além de F5).** Das 23 entities sem `@Index`: `audits`, `mail_logs`, `reports`, `epis`, `machines`, `tools` já têm índices nas migrations; `apr_logs`, `apr_risk_items`, `apr_risk_evidences`, `apr_approval_steps`, `monthly_snapshots`, `pdf_integrity_records`, `gdpr_deletion_requests`, `gdpr_retention_cleanup_runs`, `tenant_onboarding_invites`, `inspections` e `user_roles` também; as de RBAC usam PK composta. Sobram só FKs gravadas e nunca filtradas (`apr_approval_steps.approver_user_id`, `apr_risk_evidences.uploaded_by_id`, `pdf_integrity_records.signed_by_user_id`): custo apenas em exclusão física de usuário. Sem ação.

- **Diff das entities modificadas (sem problema).** Cats, document-registry, photographic-reports (3), service-orders, push-subscription, user-mfa-credential e `Signature.user_id` conferem com as migrations `0348`/`0371`/`0412`: cada índice parcial `..._active` é criado `CONCURRENTLY` antes de o índice/constraint global antigo ser removido (a tabela nunca fica sem proteção de unicidade), os nomes batem com os da entity, e `signatures.user_id` é `uuid NOT NULL` no banco (a entity passou de `@Column()` para `type: 'uuid'`, alinhando-a). `document_registry` mantém o índice por expressão `upper(document_code)` como `synchronize: false`.
- **`expenses` / `dids` (sem problema de atomicidade além de F11).** `addItem` (expenses) e `attachPdf` (dids) fazem upload e compensam apagando o arquivo se o registro falhar; `dids` emite o PDF e remove o documento pelo padrão transacional do `DocumentGovernanceService`. `update`/`create`/`updateStatus` são um único `save`.

### F11 — P3 — `expenses`: fechar a prestação concorre com adiantamentos/despesas novos
**Status: corrigido (código, sem migration).** `close`, `addItem`, `addAdvance` e `removeItem` passam por `withLockedOpenReport`: transação com `pessimistic_write` na linha do relatório (lida **sem relações**, porque `FOR UPDATE` com `LEFT JOIN` falha no PostgreSQL) e reconferência de `ABERTA` já com o lock. O `close` agora lê adiantamentos e despesas dentro da transação, depois do lock. Uma escrita concorrente ou entra na conta ou espera, enxerga `FECHADA` e é recusada; em `addItem` o comprovante já enviado é apagado nesse caso, e em `removeItem` o arquivo só é apagado depois de a exclusão lógica ser confirmada (0 linhas afetadas → 404). Os locks são de curta duração (o upload de `addItem` acontece antes da transação); como o runtime define `lock_timeout` de 2 s, uma espera maior vira erro de lock, não bloqueio longo.

`expenses.service.ts:368-386` (`close`) lê o relatório com filhos, calcula os totais e grava o snapshot (`total_advances`, `total_expenses`, `balance`, `totals_by_category`), sem transação, lock ou versão; nada no módulo usa isso (`grep` por `transaction|lock|version` vazio). `addItem`/`addAdvance`/`removeItem` checam `assertReportOpen` no início, então uma escrita que já passou da checagem pode terminar depois do `close`. Resultado: relatório `FECHADA` cujas colunas congeladas não incluem (ou ainda incluem) aquela linha. Como `withTotals` recalcula `totals` a cada leitura, a resposta pode trazer `total_expenses` (congelado) e `totals.totalExpenses` (vivo) diferentes. As colunas congeladas só são escritas, nunca lidas pelo código; o dano é a inconsistência no JSON de uma prestação já fechada. Janela estreita.
**Correção proposta:** `close`, `addItem`, `addAdvance` e `removeItem` numa transação com `pessimistic_write` na linha do relatório e reconferência do status depois do lock.

### F12 — P3 — `service-orders`: numeração com `MAX()` em string e sem retry
**Status: corrigido (código, sem migration).** `generateNumero` extrai a sequência numericamente em JS (mesma abordagem do `rdos`; sufixos não numéricos contam como 0) e `create` tenta até 3 vezes em colisão de número, recalculando a cada tentativa; esgotadas as tentativas, a mensagem passa a ser "Não foi possível gerar um número único para a ordem de serviço. Tente novamente." (antes: "Já existe uma ordem de serviço com este número", que culpava o usuário por um número que ele não escolheu). Erros que não são de número duplicado não são retentados. O padrão análogo de `cats.service.ts` (contagem do dia + 1) **não** foi alterado.

`service-orders.service.ts:75-87` (`generateNumero`) usa `MAX(so.numero)` numa coluna texto com sequência `padStart(3)`. Em ordem lexicográfica `'OS-202611-999' > 'OS-202611-1000'`, então a partir da 1000ª OS do mês de uma empresa o `MAX` volta a 999 e todo `create` seguinte calcula `1000`, que já existe. Além disso `create` (`:122-149`) não tenta de novo: uma colisão entre duas criações simultâneas vira `BadRequestException` "Já existe uma ordem de serviço com este número", para um número que o usuário não escolheu. `rdos.service.ts:388-406` e `:1162-1193` já resolvem os dois pontos (extração numérica da sequência em JS e até 3 tentativas), com um comentário explicando o mesmo defeito.
**Correção proposta:** replicar a abordagem do `rdos` no `service-orders`. Padrão análogo, mais leve, em `cats.service.ts:1011-1023` (`getCount()` + 1): duas CATs simultâneas colidem e o `create` não tenta de novo (o erro chega como 409 pelo filtro global); impacto baixo e sem rota para excluir CAT.

### F13 — P2 — `privacy-requests`: pedido LGPD e evento de auditoria não são gravados juntos
**Status: corrigido (código, sem migration).** `createForCurrentUser` e `updateStatus` gravam a requisição e o evento na mesma transação (`recordEvent` aceita o `manager`). O e-mail só é enviado depois do commit, então o titular nunca é avisado de uma mudança que foi desfeita, e a busca do solicitante passou a ficar dentro do tratamento best-effort. Não houve mudança em `updateStatus` quando nem o status nem a resposta mudam (sem evento, sem e-mail). Limite restante: a requisição é lida antes da transação, então duas atualizações simultâneas ainda podem se sobrescrever (lost update) e o evento registraria o status anterior lido por cada uma; não foi tratado aqui.

`privacy-requests.service.ts:198-205` (`createForCurrentUser`) e `:301-329` (`updateStatus`) gravam a requisição e, em seguida, o evento (`recordEvent`) em instruções separadas, sem transação. Se a segunda falhar: a requisição existe (ou o status já mudou) sem o evento na linha do tempo, a API responde 500 mesmo com a escrita efetivada, e no `create` o titular tende a reenviar e gerar pedido duplicado (não há idempotência). Para um registro de direitos do titular o evento é a prova do prazo e do tratamento, então a lacuna pesa mais que num CRUD comum. A notificação por e-mail está corretamente isolada em `try/catch` (`:135-177`), mas a busca do solicitante (`:97`) fica fora dele.
**Correção proposta:** gravar requisição + evento na mesma transação (`requestsRepository.manager.transaction`), mantendo a notificação depois do commit e movendo a busca do solicitante para dentro do `try`.

### F14 — P3 — Premissa da migration `0348` sobre `createQueryBuilder` está incorreta
**Status: corrigido (código, sem migration).** Os geradores automáticos de número de RDO (`rdos.generateNumero`), Ordem de Serviço (`service-orders.generateNumero`) e CAT (`cats.generateCatNumber`) usam `.withDeleted()`: o número de um registro excluído não volta a ser emitido (a invariante que a própria `0348` pretendia). A CAT entrou porque tinha o mesmo defeito, agravado: a numeração é "contagem do dia + 1", então uma exclusão podia gerar um número já usado por uma CAT ativa. O comentário da `0348` (só comentário, sem mudança de SQL) e os comentários de `rdos`, `aprs` (2) e `users.service.spec.ts` que repetiam a premissa errada foram corrigidos. A checagem de número informado manualmente (`cats.ensureUniqueNumber`) segue ignorando excluídos, como a `0348` pretende para restauração/importação. Um teste por serviço imita o filtro do TypeORM. **Não alterado:** `aprs.createNewVersion` calcula `MAX(versao)` também sem excluídos, então uma versão em rascunho excluída tem o número `-vN` reutilizado (nunca teve PDF final); decidir se isso é desejado.

O comentário da `0348` (verificação nº 2) afirmava que a numeração automática (`createQueryBuilder`) "não aplica o filtro de exclusão lógica". No TypeORM instalado (0.3.31) o `SelectQueryBuilder` adiciona `deleted_at IS NULL` à tabela principal quando a entity tem `@DeleteDateColumn` e não há `.withDeleted()` (`query-builder/QueryBuilder.js:562-574`). Efeito: com os índices únicos agora parciais, a numeração automática de RDO/OS (`MAX` ou leitura de `numero`) **pode reutilizar o número de um documento excluído logicamente**; antes da `0348` isso causava colisão e o número ficava "queimado". Se a rastreabilidade exige que o número de um documento excluído não volte a ser emitido, é preciso incluir `.withDeleted()` na geração. É decisão de produto; o comentário da migration deveria ser corrigido para não enganar quem a revisar.

## Leitura dos nove serviços restantes (F15-F20)
Sem problema além de F20: `activities`, `sites` (criação/atualização), `medical-exams` e `profiles` (que já usa `requiredTransaction`, confere `affected` e invalida caches depois do commit). `trainings` e `audits` fazem PDF final e remoção pelo padrão transacional do `DocumentGovernanceService`, com compensação do upload. O `enqueueDocumentProcessing` de `document-import` é uma saga bem construída (Idempotency-Key, `hash` por empresa, compensação com `deleteAbandonedImportRecord` e `markAsFailed`, tolerância a falha pós-enqueue); o arquivo de staging tem chave determinística (`imports/staging/<hash>`), então reenvios não vazam objetos.

### F15 — P2 — `document-import`: criar o DDS a partir da importação pode gerar DDS duplicado
**Status: corrigido (código, sem migration), com um limite residual.** `createDdsDraftFromImport` agora **reserva** a criação antes de criar o DDS: numa transação com `FOR UPDATE` na linha da importação, devolve o DDS já vinculado (se outra requisição o criou enquanto esta esperava), responde **409** se há reserva recente de outra requisição, ou grava `autoCreateDds.state = 'pending'` e confirma. A reserva expira em 2 min (`DDS_DRAFT_CLAIM_TTL_MS`) para uma queda do processo não travar a importação, e é liberada (`state: 'failed'` com o erro) se a criação do DDS falhar. O vínculo é gravado com 3 tentativas; se ainda assim falhar, devolve o DDS criado (sem 500, que convidaria à repetição) e loga `document_import_dds_link_failed` com o id para reconciliação.
**Limite residual corrigido (2026-11-26, sem migration):** o id do DDS criado por importação passou a ser derivado do id da importação (UUID estável). Uma nova tentativa reencontra o mesmo DDS e o reutiliza; se ele foi excluído, é criado outro com id aleatório. Testes em `document-import.service.spec.ts`. Não testado contra PostgreSQL.

`document-import.service.ts:507-576` (`createDdsDraftFromImport`, exposto por endpoint). O método lê `autoCreatedDdsId` do metadata, cria o DDS (`ddsService.create`, que confirma em transação própria) e só **depois** grava `autoCreatedDdsId` no registro da importação, sem claim, lock ou estado intermediário. Dois cenários geram DDS duplicado: (a) duas requisições simultâneas (duplo clique) leem "sem DDS" e criam um cada; (b) falha ou queda entre o commit do DDS e o `update` do metadata: o DDS existe, o registro não sabe, e a próxima chamada cria outro. O tipo do metadata já prevê `autoCreateDds.state`, mas nada o marca como "criando".
**Correção proposta:** reservar a criação antes de criar (transação com `pessimistic_write` na linha da importação gravando `state: 'creating'`), e tornar a criação do DDS idempotente (por exemplo guardando o id da importação de origem no DDS e reutilizando-o se existir).

### F16 — P2 — `document-videos`: falha DEPOIS do `save` apaga o arquivo e deixa o registro apontando para ele
**Status: corrigido em `uploadForDocument` (código, sem migration).** O `save` do anexo e o evento forense (`ForensicTrailService.append(..., { manager })`) agora são uma única transação, e a compensação (apagar o arquivo enviado) cobre só ela: ou tudo é confirmado e o arquivo fica, ou tudo é desfeito e o arquivo é removido. Depois do commit, uma falha na listagem devolve erro mas **não** apaga o arquivo (o anexo existe e aparece na próxima leitura; repetir o envio criaria um segundo anexo). Spec novo `document-videos.service.spec.ts` (o módulo não tinha testes). **Não alterado:** `removeFromDocument` (a falha da trilha forense depois da remoção ainda devolve 500) e `getAccess` (F17).

`document-videos.service.ts:146-203` (`uploadForDocument`). O `try` cobre o `save` do anexo **e** os passos seguintes (`forensicTrailService.append`, `listByDocument`); o `catch` apaga o arquivo do storage e relança. Se o `save` já foi confirmado e depois falha só a trilha forense (ou a listagem), o registro fica com `availability: 'stored'` e `storage_key` de um arquivo que acabou de ser removido, e o cliente recebe 500. É evidência em vídeo de documento de SST. A compensação só deveria cobrir a falha do `save`.
**Correção proposta:** limitar o `try`/compensação ao `save`; tratar a trilha forense depois (falhar explicitamente sem apagar nada, ou gravá-la na mesma transação do anexo, ou ao menos best-effort com `logger.error`), e a listagem fora do bloco.

### F17 — P3 — `document-videos.getAccess` grava degradação permanente por falha transitória
**Status: corrigido (código, sem migration), e `removeFromDocument` também.** O achado original propunha "não persistir o estado degradado", mas a investigação mostrou que ele **tem função operacional**: `availability = 'registered_without_signed_url'` alimenta a pendência `unavailable_governed_video` do dashboard (`dashboard-document-pendencies.service.ts`, inclusive em SQL), e o botão "abrir vídeo" dessa pendência chama o próprio `getAccess`. Como nada desfazia o estado, a pendência não saía nem depois de o vídeo voltar a abrir. O desenho final tem três regras:
1. **Só falha real do storage** (geração da URL assinada) marca o vídeo como degradado; é best-effort e continua sinalizando o dashboard.
2. **Falha da trilha forense nunca marca** o vídeo: responde **503** ("Não foi possível registrar o acesso ao vídeo para auditoria"), sem entregar a URL sem o registro do acesso, e sem um segundo `append` (que antes podia falhar de novo e virar 500 cru).
3. **Acesso bem-sucedido restaura `stored`** (best-effort), o que também cura os vídeos já marcados pelo comportamento antigo assim que alguém os abrir.

`removeFromDocument`: a remoção lógica e o evento forense passam a ser uma transação sob `FOR UPDATE` na linha do anexo; o arquivo só é apagado **depois do commit**. Quem perde uma remoção simultânea recebe 404 e não apaga nada nem duplica o evento (antes as duas apagavam o arquivo e registravam o evento duas vezes). A falha ao apagar o arquivo continua não desfazendo a remoção (`pending_manual_cleanup` no log).
**Mudança de comportamento a saber:** o evento forense de remoção agora grava `storageCleanup: 'requested'` em vez do resultado real da limpeza (`deleted`/`pending_manual_cleanup`), porque o arquivo só é apagado depois do commit do evento; o resultado real fica no log (`document_video_removed` e `document_video_storage_cleanup_failed`). Nenhum código lê esse campo (só o log o usa). 20 testes em `document-videos.service.spec.ts`.

`document-videos.service.ts:206-290`. O `try` cobre `getSignedUrl` e `forensicTrailService.append`; qualquer falha, inclusive só da trilha forense depois de a URL já ter sido gerada, cai no `catch`, que faz `update({ availability: 'registered_without_signed_url' })`. Nada no serviço volta o valor a `stored` (`grep` por `availability` só encontra `stored` na criação, `removed` na remoção e esse `update`), então uma falha momentânea marca o vídeo como degradado para sempre. O `catch` ainda tenta uma segunda `append`, que pode falhar pelo mesmo motivo e transformar a resposta em 500.
**Correção proposta:** não persistir o estado degradado por falha de leitura (devolver o estado só na resposta), ou revertê-lo no próximo acesso bem-sucedido; separar a trilha forense do `try` da URL.

### F18 — P3 — `risks`: histórico e auditoria são gravados à parte, e a exclusão não registra nenhum dos dois
**Status: corrigido (código, sem migration).** `create`, `update` e `remove` gravam o risco, o histórico (`risk_history`) e o registro de auditoria na **mesma transação**; falha em qualquer passo (inclusive a auditoria) desfaz tudo, e a cache do catálogo só é invalidada depois do commit. `update` e `remove` leem o risco com `FOR UPDATE`, então o `old_value` do histórico é exatamente o estado que a transação substitui (antes vinha de uma leitura anterior, sujeita a corrida), e `remove` passa a registrar histórico (`new_value: { removed: true }`) e auditoria (`DELETE`, before/after null), o que antes não fazia. Mudanças de suporte: `AuditService.log` aceita `{ manager }` opcional (sem ele, comportamento inalterado) e `BaseService.sanitizeWritePayload` passou de `private` para `protected` para o `RisksService` reaproveitar a proteção contra mass assignment dentro da transação.
**Efeitos a saber:** (1) uma falha da auditoria agora **impede** a escrita (500) em vez de acontecer depois dela, o que é a postura adotada em F8/F13 para trilhas de auditoria; (2) a invalidação da cache passou a ser best-effort (um Redis fora vira `warn` `risk_catalog_cache_invalidation_failed` e o catálogo pode ficar desatualizado até o TTL de 30 min, em vez de um 500 depois de a escrita já ter sido confirmada). 16 testes novos em `risks.service.transaction.spec.ts` e 1 em `audit.service.spec.ts`.

`risks.service.ts:78-138`. `create`/`update` gravam o risco (`super.create`/`super.update`), depois `risk_history`, depois `AuditService.log`, em instruções separadas; falha em qualquer uma depois da primeira devolve 500 com o risco já gravado (e, no `create`, convida a reenvio e duplicata). `remove` (`BaseService.remove`, só `softDelete`) não grava histórico nem auditoria, ao contrário de `create`/`update`. Como `risk_history` nunca é lido pelo código (F5), o dano prático é pequeno.
**Correção proposta:** se o histórico importa, gravar risco + histórico na mesma transação e registrar também a exclusão; se não importa, remover a escrita.

### F19 — P3 — `trainings.update` aceita edição depois do PDF final
**Status: corrigido (backend e frontend, sem migration) — decisão do usuário em 2026-11-25: "registro novo substitui".**
- `trainings.update` recusa (400) qualquer edição, inclusive só dos campos de auditoria (que saem no PDF), quando há `pdf_file_key`. Um `attachPdf` concorrente continua barrado pela `row_version` (409).
- Só bloquear deixaria o colaborador travado: o PDF final é emitido sozinho pela tela ao imprimir, baixar ou enviar; registro com PDF não pode ser excluído; e qualquer treinamento vencido bloqueante reprova a PT. Por isso um registro vencido deixa de contar quando o mesmo colaborador tem outro com o mesmo nome e código NR (sem diferenciar caixa, acentos ou espaços) que vence depois (`training-supersession.ts`). O substituto precisa ter conclusão não futura e estar em dia ou ser ele próprio bloqueante.
- Aplicado onde se decide bloqueio: `worker-operational-status` (aprovação de PT e perfil do colaborador), `findBlockingUsers` e `getComplianceByUser`. A tela de edição avisa, trava o formulário e passou a mostrar a mensagem do servidor.
- **Limites:** (1) nome digitado diferente mantém o bloqueio; a tela não tem campo de código NR, então um registro importado **com** código NR não é substituído por um criado pela tela; (2) certificado emitido com vencimento **posterior** ao correto não tem como ser corrigido nem cancelado (não existe fluxo de cancelamento); (3) ~~`findExpirySummary` e alertas de vencimento `findExpiring`~~ **corrigidos em 2026-11-26** (`excludeSupersededTrainings` aplicado, mesmo padrão de `findBlockingUsers`); painel KPI do dashboard e linha do tempo do colaborador também **corrigidos em 2026-11-26** (no SQL do painel a comparação do nome usa `LOWER(TRIM())`, sem ignorar acentos nem espaços repetidos); (4) não testado no navegador nem contra PostgreSQL.

**Achado original.** `trainings.service.ts:637-660`: sem checagem de `pdf_file_key`, enquanto `audits.update` e `dids.update` bloqueiam ("Gere um novo registro para alterações") e `trainings.remove` também bloqueia. Com um certificado final emitido e governado (hash, QR de validação pública), `nome`, datas e carga horária podem mudar sem que o PDF acompanhe. Não há caminho para reemitir (`registerFinalDocument` esbarra no índice único do registry).
**Pergunta de produto:** a edição pós-emissão é intencional? Se não, alinhar com `audits`/`dids`.

### F20 — P2 (probabilidade baixa, impacto alto) — Atualização por entidade inteira sobrescreve colunas alteradas por outra requisição
**Status: corrigido no `update` genérico (e `updateStatus` onde existe) das 7 entidades desprotegidas; migration `1709000000425` escrita, NÃO aplicada em nenhum banco.** Detalhes e limites abaixo; o texto original do achado segue depois.

**O que `@VersionColumn` faz e não faz (verificado no TypeORM 0.3.31 instalado).** Ele só INCREMENTA a versão: `UpdateQueryBuilder` soma `row_version = row_version + 1` em todo `update()`/`save()`, mas o `save` não confere a versão (`SubjectChangedColumnsComputer` tem a linha `isVersion` comentada e o `UPDATE` não tem predicado de versão). Sozinho, ele não impede a sobrescrita. Por isso a correção tem duas peças: (1) a coluna `row_version` e (2) `lockAndAssertRowVersion` (`shared/database/row-version.util.ts`), que, como **primeira instrução da transação de escrita**, trava a linha (`FOR UPDATE`, lendo só `id` e `row_version`) e responde **409** (`StaleEntityVersionException`) se a versão mudou desde a leitura. A versão é capturada logo após a leitura e **antes** do `Object.assign`, então um payload com `row_version` forjado não engana a conferência. O `save` da entidade inteira foi mantido, então os participantes M2M de `dids`/`aprs` continuam sincronizados por ele.

**Coluna `row_version`, não `version`:** o APR já tem `versao` (versionamento de negócio), e um nome genérico seria ambíguo.

**Classificação corrigida.** A primeira versão deste achado dizia que só `nonconformities` e `dds` tinham controle. Ao aplicar a correção verifiquei cada serviço e o quadro é este:
| Situação | Entidades |
|---|---|
| Já serializam por lock (não alteradas) | `pts` (`FOR UPDATE NOWAIT`), `arrs` e `dds` (`setLock`), `photographic-reports`, `epi-assignments`, `nonconformities` (⚠ `checklists` constava aqui por engano: só os anexos de foto serializavam; ver a atualização de 2026-11-24 abaixo) |
| **Desprotegidas, agora com `row_version` + guard** | `audits`, `trainings`, `dids`, `service-orders`, `cats`, `rdos`, `aprs` |

Em `rdos` o lock existente (`mutateRdoContentLocked`) cobria só upload/remoção de foto; o `update` fazia `save` solto (o comentário do próprio código descreve o risco). Em `aprs.update` a APR era lida **fora** da transação e sem lock, e o único guard era o `_conflict_guard_updated_at` opcional do cliente (fluxo offline).

**Onde o guard foi aplicado:** `audits.update`, `trainings.update`, `dids.update` e `dids.updateStatus`, `service-orders.update` e `updateStatus`, `cats.update`, `rdos.update` (em `persistContentMutation`, seu único ponto de gravação) e `aprs.update` (dentro da transação que já existia). Os dois `UPDATE` crus do `aprs` que trocam o "modelo padrão" de outras APRs passaram a somar `row_version`.

**Limites (o que NÃO foi feito):**
1. As **transições de workflow** dessas entidades (CAT: investigar/fechar/anexos; APR: aprovar/rejeitar/finalizar em `aprs-workflow`; RDO: assinaturas/status; `dids`/`audits`: `attachPdf`) continuam gravando como antes. Elas **incrementam** a versão (via `save`/`update`), então um `update` genérico que leu antes delas leva 409. O sentido inverso, uma transição com cópia velha sobrescrevendo uma edição, não está coberto e precisa do mesmo guard em cada uma.
2. ~~`trainings.update` continua aceitando edição depois do PDF final~~ (resolvido em 2026-11-25, ver F19).
3. Não foi testado contra um PostgreSQL real; os testes verificam o SQL/consultas com mocks (a trava `FOR UPDATE` com `select` parcial e `loadEagerRelations: false` é o ponto a conferir num banco de verdade).
4. Qualquer escrita **crua** em SQL nessas tabelas que não some `row_version` passa despercebida pelo guard; procurei por `UPDATE <tabela> SET` fora das migrations e só havia os dois do `aprs`, já ajustados.

**Rollout (ordem importa).** A migration `1709000000425` (coluna `row_version integer NOT NULL DEFAULT 1` em `aprs`, `rdos`, `audits`, `dids`, `trainings`, `cats`, `service_orders`) deve rodar **antes** do deploy da aplicação: o código novo exige a coluna, enquanto o código antigo a ignora (e seus INSERTs recebem o default 1), então migrar primeiro é seguro nos dois sentidos, e a guarda de migrations pendentes em produção impede subir o código novo sem ela. O default é constante, então o `ADD COLUMN` não reescreve a tabela no PostgreSQL 11+; a migration usa `SET LOCAL lock_timeout = '5s'` para falhar rápido (e poder ser repetida) em vez de enfileirar um lock exclusivo atrás de uma transação longa e bloquear o tráfego da tabela. Não está na lista de diferidas.

**Efeitos visíveis:** (a) o cliente passa a receber **409** ("… foi alterado(a) por outra requisição enquanto você editava. Recarregue e tente novamente.") onde antes a edição sobrescrevia em silêncio; vale conferir se o frontend trata 409 de forma amigável nesses formulários; (b) as respostas que serializam a entidade passam a incluir `row_version`.

**Testes:** `row-version.util.spec.ts` (5), contrato da migration e das entidades (`1709000000425…contract.spec.ts`, 12) e 3 a 7 casos de guard por serviço (trava, 409, linha excluída, payload adulterado).

**Atualização 2026-11-24 (correção da classificação e extensão do guard).**
- **Correção:** a tabela acima classificou `checklists` como "já serializa por lock". Isso valia só para o anexo de fotos (`mutateChecklistLocked`). O `update` fazia `findOne` → `Object.assign` → `save` solto, e a entidade nem tinha `row_version`. Um `attachPdf` ou uma foto anexada entre a leitura e a gravação eram revertidos (inclusive `pdf_file_key`).
- **Migration `1709000000426` (escrita, NÃO aplicada em nenhum banco)** adiciona `row_version integer NOT NULL DEFAULT 1` a `checklists` (mesmo desenho e mesmo cuidado de rollout da `425`: aplicar **antes** do deploy do código; `lock_timeout` de 5 s; `ADD COLUMN` constante, sem reescrita). `Checklist` ganhou `@VersionColumn({ name: 'row_version' })`. Contrato: `1709000000426…contract.spec.ts`.
- **Guards aplicados em `checklists`:** `update` (grava dentro de transação que confere a versão), `remove` (guard + `removeFinalDocumentReference` com `transactionManager` na mesma transação; o arquivo do PDF final só é apagado depois do commit) e `attachPdf` (guard como primeiro comando do `persistEntityMetadata`; o `update ... pdf_file_key IS NULL` já existia).
- **Limites do limite nº 1 acima, atualizados.** Estendido o mesmo guard a: CAT (`startInvestigation`, `close`), RDO (`updateStatus`, `cancel`, `sign`, `remove`, `savePdf`) e DDS (`attachPdf`, via `lockDdsForMutation` + `pdf_file_key IS NULL`). **APR (`aprs-workflow`) não precisou:** já lê a linha sob `FOR UPDATE NOWAIT` dentro da transação. Seguem sem guard: `dids`/`audits` `attachPdf` e as transições de `aprs`/`pts` que já travam por conta própria.
- **Invalidação das assinaturas na mesma transação (feito, 2026-11-24).** Antes, `resetChecklistSignatures` rodava **depois** do `save`, fora da transação, e `SignaturesService.removeByDocumentSystem` apagava os arquivos de evidência na hora: se esse passo falhasse, o conteúdo já tinha mudado e as assinaturas continuavam válidas sobre a versão antiga. Agora `removeByDocumentSystem(manager, ...)` faz o soft delete **dentro da transação do chamador** e devolve as evidências (`RemovedSignatureEvidence`); `cleanupRemovedSignatureEvidence` apaga os arquivos do storage **só depois do commit**. Aplicado nos quatro pontos que invalidam assinaturas: `update` (mudança material), `remove`, `attachEquipmentPhoto` e `attachItemPhoto`. Se a invalidação falhar, a edição/foto/exclusão é desfeita (e o arquivo de foto já enviado é removido pelo `catch` existente). O método só era usado pelo `checklists`; a assinatura mudou (o `manager` é o primeiro parâmetro).
- **Correção de um bug latente no mesmo método:** o `softDelete` não filtrava `deleted_at IS NULL`, então repetir a invalidação reescrevia a data de exclusão de assinaturas já invalidadas (perdendo o momento original) e inflava a contagem usada no evento `checklist_signatures_reset`. Agora só as assinaturas ativas são afetadas.
- **Mudança de comportamento:** uma falha ao invalidar assinaturas (inclusive a verificação de escopo do documento) agora **falha a operação** em vez de acontecer depois dela; o cliente recebe o erro e nada muda.

**DDS — `dds-approval.service` e `dds-signature-invite.service` (revisão e correções, 2026-11-24).**
- `dds-approval.service`: **sem achados próprios.** Toda mutação roda em `withApprovalWriteLock` (transação com `pessimistic_write` na linha do DDS, leitura já sob lock), a trilha de decisões é encadeada por hash e a assinatura da decisão é criada no mesmo `manager`.
- **Lado do `DdsService` (feito):** `update` e `replaceSignatures` conferiam "sem aprovação pendente" **antes** da transação. Iniciar um fluxo (`initializeFlow`) não altera a linha do DDS, então a `version` não muda e `lockDdsForMutation` não detecta: uma edição passava por cima de um fluxo recém-iniciado. Agora a conferência é repetida **dentro** da transação, depois do lock.
- **I1 (feito) — `submitPublicSignature`:** travava só a linha do convite; o DDS vinha por JOIN sem lock, então `assertInviteUsable` (versão, status, PDF final) podia usar dado velho e aceitar uma assinatura sobre conteúdo que uma edição, uma reassinatura em lote ou a emissão do PDF acabara de mudar. Agora a transação trava a linha do DDS **antes** de ler o convite (mesma ordem DDS → convite dos demais fluxos).
- **I2 (feito, segurança) — visualização do link:** `getPublicContext`/`resolveInviteByToken` faziam `save` da linha inteira do convite só para gravar `last_viewed_at`. Se uma **revogação** ou uma assinatura confirmasse nesse intervalo, o `save` desfazia `revoked_at`/`used_at`: **um link revogado podia ser reativado por uma simples visita.** Agora é um `update` só de `last_viewed_at`/`updated_at`, condicionado a `used_at IS NULL AND revoked_at IS NULL`.
- **I3 (feito) — `revokeInviteById`:** também fazia `save` da linha inteira (apagaria o `used_at` de um convite usado entre a leitura e a revogação). Agora é um `update` condicional; se não afetar a linha, relê e devolve o erro correto (usado ou já revogado).
- **Residual (não alterado):** `issueInvites` lê o DDS e as assinaturas fora da transação e grava `dds_version` de uma leitura sem lock; se o DDS mudar nesse intervalo o convite nasce já invalidado (410 ao usar). É falha segura, só confunde o usuário.
- **`dds.update()` — delete físico das assinaturas (feito, 2026-11-24).** Ao invalidar assinaturas, `update` fazia `delete` físico e não limpava os arquivos de evidência (`signature_data_key`), que ficavam órfãos no storage; `checklists` e `pts` já usavam soft delete. Agora chama `SignaturesService.removeByDocumentSystem(manager, …)` na mesma transação da edição (soft delete: as assinaturas invalidadas ficam preservadas para rastreabilidade) e `cleanupRemovedSignatureEvidence` apaga os arquivos só depois do commit. Se a invalidação falhar, a edição é desfeita. Verifiquei que não há índice único por documento em `signatures` (só `(id, company_id)`), então reassinar depois do soft delete não conflita, e as leituras (`find`) já ignoram linhas com `deleted_at`.
- **`replaceDocumentSignatures` (feito, 2026-11-24).** `SignaturesService.replaceDocumentSignatures` (usado só por `DdsService.replaceSignatures`) fazia `delete` **físico e sem filtrar `deleted_at`**: ao reassinar, apagava também as linhas já invalidadas por `update`, desfazendo a preservação acima. Agora faz soft delete **só das assinaturas ativas** (`deleted_at IS NULL`), na mesma transação, e a lista de evidências a limpar depois do commit também fica restrita às ativas. Com isso, o histórico de assinaturas invalidadas do DDS é preservado em ambos os caminhos (edição e reassinatura). Não há mais `delete` físico de assinaturas no `SignaturesService`.

O padrão `findOne` → `Object.assign(entity, dto)` → `save(entity)` aparece em 23 serviços (`audits`, `trainings`, `medical-exams`, `sites`, `activities`, `dids`, `pts`, `aprs`, `rdos`, `cats`, `users`, `companies`, ...). O `save` do TypeORM (0.3.31, `persistence/SubjectChangedColumnsComputer.js:49-150`) compara a entidade com uma leitura nova do banco e inclui no `UPDATE` **toda** coluna cujo valor difere, inclusive `null`. Logo, uma coluna alterada por outra requisição entre o `findOne` e o `save` é revertida ao valor lido antes, mesmo que o DTO não a toque. Exemplo concreto: `audits.update` lê a auditoria sem PDF; `attachPdf` confirma o PDF final (`pdf_file_key`, hash, registry); o `save` do `update` grava `pdf_file_key = null` de volta. O registry fica com a entrada e a auditoria sem ponteiro, e a reemissão é barrada pelo índice único. O mesmo vale para `status`/campos de workflow alterados por outros fluxos. Só `nonconformities` (lease/`expectedUpdatedAt`) e `dds` (`@VersionColumn`) têm controle de concorrência; os demais não.
**Não reproduzi** a corrida (só a semântica do `save`, lida no código instalado); a janela é de milissegundos a segundos por requisição.
**Correção proposta (incremental):** nas entidades com ponteiro de documento final ou workflow (`audits`, `trainings`, `dids`, `pts`, `aprs`, `rdos`, `cats`), usar `repository.update(id, apenasOsCamposDoDto)` ou adicionar `@VersionColumn` e conferir a versão no `save`.

### F21 — P2 — Numeração automática vista só pelas obras do usuário (RLS por obra)
**Status: corrigido (código, sem migration, 2026-11-25).** `shared/tenant/read-across-company-sites.ts` executa só a leitura com `siteScope: 'all'` na mesma empresa (`isSuperAdmin: false`, sem bypass; a chave de contexto do pool inclui o escopo, então a conexão é reconfigurada e restaurada). Usado em `rdos.generateNumero`, `service-orders.generateNumero`, `cats.generateCatNumber` e `cats.ensureUniqueNumber` (que agora devolve "Já existe uma CAT com este número." também para número de outra obra). A gravação continua no escopo do usuário, então o `WITH CHECK` por obra segue valendo. Nenhuma linha de outra obra é devolvida ao usuário. Testes: o utilitário com o `TenantDbContextService` real e pool falso (parâmetros do `set_config` antes, durante e depois) e um teste por serviço imitando a RLS. **Não testado contra PostgreSQL.** Alternativa não adotada: função `SECURITY DEFINER` ou contador próprio (mais restrito no banco, exige migration).
**Observação relacionada, corrigida (2026-11-25):** `rdos.create` não preenchia a obra do usuário restrito e a tela deixa a obra opcional, então um TST/Supervisor sem obra escolhida seria barrado pelo `WITH CHECK` com erro genérico (não reproduzido). Agora `rdos.resolveWritableSiteId` preenche a primeira obra do escopo (a mesma regra de `service-orders`) e recusa com 403 uma obra fora de **todas** as obras autorizadas; outra obra autorizada continua aceita (a OS só aceita a primeira, ver F24). Usuário com acesso à empresa inteira não muda. "Primeira" é a vinculação mais antiga em `user_sites` (`find_user_bridge`), que pode não ser a `users.site_id`. `rdos.update` não foi alterado (a tela não envia obra nula).

**Achado original.** Perfis diferentes de `ADMIN_GERAL`/`ADMIN_EMPRESA` recebem `siteScope: 'single'` (`tenant.middleware.ts`, `resolveSiteScope`), e a policy **restritiva** `site_scope_isolation_policy` (`0367`, aplicada a toda tabela com `company_id` e `site_id`, o que inclui `rdos`, `service_orders` e `cats`) esconde as linhas de outras obras. Os geradores de número leem só o que a conexão enxerga, mas o índice único é por empresa. Efeito previsto: numa empresa com mais de uma obra, um TST ou Supervisor (que podem criar RDO) calcula um número já usado por outra obra; RDO e OS tentam 3 vezes com o mesmo resultado e falham, e a CAT devolve 409. **Não reproduzido** (não há PostgreSQL nesta máquina) e depende de `0367` aplicada e `sgs_app` sem bypass. O `.withDeleted()` do F14 não resolve nem piora.
**Correção proposta na época:** calcular a sequência com visão da empresa inteira, sem ampliar o que o usuário lê.

### F22 — P2 — Código documental de treinamento repete entre registros com `nr_codigo`
**Status: corrigido (2026-11-26); migration `1709000000427` escrita, NÃO aplicada em nenhum banco.** (1) O código do certificado passou a ser `TRN-<ano>-<12 primeiros caracteres do id>`; certificados já registrados mantêm o código emitido (`getValidationContext` lê o registry primeiro). (2) A `0427` torna o código único por empresa, porque o código de alguns documentos é um número que só é único dentro dela (a PT usa o próprio `numero`): ela cria o índice novo ao lado do antigo e só depois assume o nome. A primeira versão da `0427` (commit `2e3417e4`) reescreveu a `0412`, que passava a falhar com `found a conflicting definition` e interrompia o `migration:run`; a `0412` voltou à definição original e aceita também a definição por empresa, para poder rodar antes ou depois da `0427`.

### F23 — P3 — Com réplica de leitura, a numeração é calculada sobre dados atrasados
**Status: corrigido (código, 2026-11-26).** Os geradores de RDO, OS e CAT leem no primary (`readFromMasterAcrossCompanySites`). Não testado com réplica real.
**Correção proposta:** forçar o `master` nessas leituras.

### F24 — P3 — Ordem de serviço ignora as demais obras de quem tem mais de uma
**Status: corrigido (código, 2026-11-26).** Criação, listagem, leitura e exportação usam `scope.siteIds`. A primeira versão fazia o `update` sem `site_id` mover a OS para a obra principal do usuário; agora ela permanece na obra em que está.
**Correção proposta:** usar `scope.siteIds` (como o `rdos`).

### Exclusão de obra com colaboradores vinculados
**Status: corrigido (código, 2026-11-26).** `sites.remove` recusa com 409 enquanto houver colaborador ativo ligado à obra (`users.site_id` ou `user_sites`), contando a empresa inteira. Documentos vinculados não impedem a exclusão (continua sendo soft delete). A tela mostra a mensagem do servidor.

### Outras correções de 2026-11-26
- **CAT:** a retentativa de número não vale para número informado pelo usuário e só reconhece a violação de `UQ_cats_company_numero_active`; esgotadas as tentativas, 409.
- **Relatórios fotográficos:** toda mutação que passa por `withReportMutationLock` grava `audit_logs` na mesma transação; em `remove()` os arquivos só são apagados depois do commit.
- **PT:** `removeEvidencePhoto` e `attachChecklistItemAttachment` passaram a gravar `audit_logs` na transação.
- **DDS:** `remove()` trava a linha e confere a versão antes do soft delete.
- **`pg_stat_statements`:** `runtime_privileged_memberships` chegava como texto (`name[]`) e era ignorado; o check agora funciona e pode reprovar um ambiente que antes passava.

### F8 — P2 — Falha ao gravar a interação da IA descarta uma resposta válida
**Status: corrigido (código, sem migration) — opção (b): falha explícita.** Quando a IA responde mas a interação não pode ser gravada, a operação responde **503** (`AiInteractionPersistenceException`, mensagem "Não foi possível registrar a interação da IA para auditoria") em vez do fallback de "IA indisponível". Os `catch` que tratam falha do provedor relançam essa exceção antes de montar o fallback, e não tentam regravar a interação como `ERROR`. Aplicado nos 6 métodos de `ai.service.ts` e também em `SstAgentService.chat()` e `analyzeImageRisk()`, que tinham o mesmo defeito. Os caminhos `stub` (só dev) e `queueMonthlyReport` continuam best-effort de propósito. Implementação em `modules/ai/ai-interaction-persistence.ts`; o log traz `event`, operação, id da interação, status e tipo do erro, sem pergunta, resposta nem mensagem do driver. Efeito operacional: uma indisponibilidade do banco passa a aparecer como 503 nesses endpoints (e em métrica de erro HTTP), não como fallback silencioso.

`ai.service.ts` (`getInsights` `:1238`, `analyzeApr` `:1299`, `analyzePt` `:1373`, `analyzeChecklist` `:1486`, `generateDds` `:1574`, `generateChecklist` `:1671`): o `interactionRepo.save` do caminho de sucesso está dentro do mesmo `try` da chamada à IA. Se só a gravação falhar, o `catch` a trata como queda da IA: marca a interação como `ERROR`, tenta gravar de novo e devolve o texto de fallback ("indisponibilidade temporária da API de IA").
- O usuário perde uma resposta que já foi paga em tokens, e a telemetria passa a mostrar erro de IA quando o problema foi o banco.
- Em `analyzeChecklist` o estado fica inconsistente: `tryAutoOpenNcFromChecklist` já criou a NC (`:1453`), mas o fallback devolve `ncAutoOpened: false` com o motivo "Sem automação de NC devido indisponibilidade da IA".

**Decisão de produto necessária antes de corrigir:** devolver a resposta mesmo sem o registro de auditoria enfraquece a rastreabilidade de `ai_interactions` (revisão humana, LGPD). Alternativas: (a) gravar em best-effort, logar `error` e responder; (b) falhar de forma explícita (503) sem fingir que a IA caiu, preservando a exigência de auditoria; (c) retentar a gravação uma vez. Recomendação: (b) ou (a) com métrica/alerta, mas a escolha é sua.

### F9 — P3 — NC automática já existente é reportada como falha
**Status: corrigido (código, sem migration).** `NonConformitiesService` agora lança `DuplicateCodigoNcException` (subclasse de `BadRequestException`: mesmo 400 e mesma mensagem para a API) nos **três** pontos de código duplicado: a verificação prévia `ensureUniqueCodigoNc` (o caminho mais comum, que consulta a empresa inteira) e as duas violações do índice único em `create`/`update`. `tryAutoOpenNcFromChecklist` reconhece o tipo e responde "NC automática já existente para este checklist", sem `logger.error`. Falhas reais continuam reportadas e logadas.

`ai.service.ts:972-1083` (`tryAutoOpenNcFromChecklist`): a deduplicação lista só as 500 NCs mais recentes visíveis ao escopo do usuário (`findAll({ take: 500 })`). Com mais de 500 NCs, ou com usuário restrito a uma obra, a NC `NC-AUTO-CHK-<id>` pode não aparecer. Aí `create` esbarra no índice único `UQ_nonconformities_company_codigo_nc_active` e lança `BadRequestException`, que o `catch` genérico transforma em "Falha ao abrir NC automática. Necessária ação manual." e `logger.error`. Os dados ficam íntegros (o índice impede duplicata), mas a mensagem é falsa e gera ruído de erro. Duas análises concorrentes do mesmo checklist produzem o mesmo efeito.
**Correção proposta:** tratar a rejeição por código duplicado como "já existente" (retornando `ncAutoOpened: false` com o motivo correto), em vez de depender da varredura de 500.

### F10 — P3 — `recoverInteraction` repete a chamada à IA se só a gravação falhar
**Status: corrigido (código, sem migration).** A chamada à IA e a gravação são etapas separadas: erro da IA continua gravando `ERROR` e relançando; depois da resposta, os tokens são contabilizados **antes** de gravar e a gravação é tentada 3 vezes (espera de 250 ms × tentativa).

**Resultado guardado fora do banco (decisão do usuário em 2026-11-28).** Só quando as 3 gravações falham, `AiRecoveryResultStore` guarda a resposta no Redis de cache para a retentativa da fila gravá-la sem chamar o LLM. Proteções: cifrada com a mesma AES-256-GCM das colunas (sem cifragem disponível nada é guardado, e texto puro na chave é ignorado); empresa e interação vão dentro do conteúdo cifrado e são conferidas na leitura; expira em 15 minutos, sem renovação; é apagada quando a gravação funciona, quando o consentimento foi revogado, quando a interação já foi concluída e quando ela não existe mais. Os logs trazem só ação, id da interação e tipo do erro.

**Limites:** é "melhor esforço" — com o Redis indisponível, com a chave descartada por pressão de memória (política `allkeys-lru`) ou se o processo morrer entre a resposta e o guardar, a IA é chamada de novo, como antes. A exclusão LGPD de um titular não apaga a chave ativamente; ela expira no prazo. Não testado contra Redis real.

`sst-agent.service.ts:668`: o `save` do sucesso está no mesmo `try` do agente. Falha de gravação cai no `catch` (`:673-679`), que grava `ERROR` e relança; o job de recovery é retentado e **chama o LLM de novo**, gastando tokens duas vezes, sem `recordTokenUsage` do primeiro gasto. Correção: separar a persistência do resultado da chamada à IA, ou tornar a retentativa idempotente.
