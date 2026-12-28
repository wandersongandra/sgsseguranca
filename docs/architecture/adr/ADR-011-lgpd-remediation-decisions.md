# ADR-011: Decisões de Remediação LGPD — Fase 1 a Fase 3
Status: Accepted | Date: 2026-04-23

## Contexto

Auditoria completa de privacidade identificou 25 achados (A1–A25) cobrindo ausência de prova material de consentimento, falhas de fail-fast em variáveis críticas, GDPR deletion em memória, ai_interactions fora do escopo LGPD, inconsistência de retenção e ausência de modal de primeiro acesso. Este ADR registra as decisões arquiteturais tomadas para remediar os achados prioritários.

---

## Decisão 1 — Consentimento versioned, event-sourced (A1, A3)

**Problema:** o campo `users.ai_processing_consent` era um boolean sem registro de IP, user-agent, timestamp nem versão do texto aceito. Sem prova material, o consentimento seria inválido perante a ANPD.

**Decisão:** substituir pela tabela `user_consents` (event-sourced) e `consent_versions` (imutável).

- Cada aceite/revogação gera uma linha nova — nunca sobrescreve.
- O hash SHA-256 do corpo do documento é armazenado na `consent_versions` (`body_hash`) e verificado na publicação de versões.
- A tabela `user_consents` armazena `accepted_ip`, `accepted_user_agent`, `accepted_at` e `version_id` (FK para o texto aceito).
- `ConsentsService.hasActiveConsent(userId, type)` verifica se a versão aceita coincide com a versão vigente. Se o texto mudar, o usuário é forçado a re-aceitar.

**Alternativas descartadas:**
- Flag booleana versionada (sem IP/UA — insuficiente para prova).
- Armazenar consentimento no JWT (violaria princípio da necessidade e não permitiria revogação em tempo real).

---

## Decisão 2 — AiConsentGuard delegado ao ConsentsService (A3)

**Problema:** `AiConsentGuard` lia `users.ai_processing_consent` diretamente — não detectava versão desatualizada do consentimento.

**Decisão:** o guard injeta `ConsentsService` e chama `hasActiveConsent(userId, 'ai_processing')`. Se a versão do texto mudou desde o último aceite, o guard bloqueia com 403 e o usuário é direcionado a re-aceitar.

---

## Decisão 3 — Fail-fast em produção para variáveis críticas (A7, A8)

**Problema:** `FIELD_ENCRYPTION_HASH_KEY` ausente em produção levava a fallback `'sgs-dev-field-hash-key'`, criando risco de rainbow-table attack em CPFs. Variáveis legais (`DPO_EMAIL`, `POLICY_VERSION`, etc.) podiam estar vazias sem erro.

**Decisão:** throws explícitos durante bootstrap do módulo/runtime:

- `field-encryption.util.ts`: lança se `NODE_ENV=production`, `FIELD_ENCRYPTION_ENABLED=true` e a chave está ausente.
- `legal.ts` (frontend): lança se `NEXT_PUBLIC_APP_ENV=production` e qualquer campo legal obrigatório está vazio.

**Fail-safe:** em desenvolvimento os erros são logados/sinalizados mas não bloqueiam.

---

## Decisão 4 — GDPR deletion requests persistidos em banco (A11)

**Problema:** `GDPRDeletionService` usava `Map<string, GDPRDeleteRequest>` em memória — dados perdidos em restart, auditoria impossível.

**Decisão:** criar tabela `gdpr_deletion_requests` (migration 1709000000144) com status, tabelas processadas, timestamp e mensagem de erro. O service injeta `Repository<GdprDeletionRequest>` e persiste cada requisição antes de executar a função SQL.

**Comportamento:** a linha é criada com `status = 'in_progress'` antes da execução e atualizada para `completed` ou `failed` no `finally`. Falhas ficam auditáveis.

---

## Decisão 5 — validateUserConsent corrigido (A12)

**Problema original:** `validateUserConsent` checava `ai_processing_consent` para decidir se o usuário "pode ser deletado" — semanticamente errado. LGPD Art. 18 VI é um direito incondicional, não condicionado a AI consent.

**Decisão:** o método agora verifica (1) usuário existe e (2) não há requisição `pending/in_progress` para o mesmo usuário, prevenindo duplicatas. Retorna `can_delete: false` apenas nesses dois casos.

---

## Decisão 6 — ai_interactions cobertos por GDPR e TTL (A13)

**Problema:** `gdpr_delete_user_data()` e `cleanup_expired_data()` não cobriam `ai_interactions`. Dados de perguntas/respostas permaneciam vinculados ao usuário após pedido de erasure.

**Decisão (migration 1709000000145):**

- Adicionar `deleted_at TIMESTAMPTZ` à tabela `ai_interactions`.
- `gdpr_delete_user_data()` anonimiza: `question = '[LGPD: dado apagado]'`, `response = NULL`, `user_id = NULL`, `deleted_at = NOW()`.
- `cleanup_expired_data()` hard-deleta `ai_interactions` com `deleted_at < NOW() - INTERVAL '1 year'`.
- `AiInteraction` entity recebe `@DeleteDateColumn() deleted_at`.

---

## Decisão 7 — audit_logs retention alinhada (A14)

**Problema:** `cleanup_expired_data()` deletava `audit_logs` após 1 ano, mas `data_retention_policies` registrava 730 dias (2 anos). Código e política divergentes.

**Decisão:** a migration 1709000000145 altera o intervalo para `INTERVAL '2 years'` e atualiza o registro em `data_retention_policies` (`retention_days = 730`). A fonte de verdade é a tabela + a função, alinhadas.

---

## Decisão 8 — Modal de primeiro acesso para consentimentos base (A2)

**Problema:** usuários podiam entrar no dashboard sem nunca ter sido expostos à Política de Privacidade ou Termos de Uso vigentes.

**Decisão:** implementar `FirstAccessConsentModal` integrado ao `DashboardLayout`:

- Hook `useRequiredConsents` chama `GET /users/me/consents` uma vez por sessão.
- Se `privacy` ou `terms` não estiverem ativos na versão vigente, o modal é exibido de forma bloqueante (sem botão de fechar).
- O modal oferece `privacy` e `terms` como obrigatórios e `ai_processing` como opcional.
- Ao aceitar, chama `POST /users/me/consents` para cada tipo selecionado.
- **Fail open:** se o endpoint `/users/me/consents` retornar erro, o modal não é exibido para não bloquear o acesso indevidamente.

**Nota sobre AiConsentModal:** o modal de IA específico (`AiConsentModal` + `useAiConsent`) continua operando para o fluxo pontual de habilitação da Sophie, pois é exibido no momento de uso do AIButton, não no login.

> **Estado atual (código real, revisado em 2026-07):** o `FirstAccessConsentModal` / `useRequiredConsents` descritos acima **não estão presentes no frontend atual** — não há, hoje, modal bloqueante de primeiro acesso para `privacy`/`terms`, e portanto **não existe o comportamento fail-open descrito**. O status de consentimentos é exposto via `consentsService.getStatus()` (`GET /users/me/consents` — modelo versionado, com `needsReacceptance` e labels de versão aceita vs vigente) e gerido nas telas de Configurações/Privacidade. O único gate de consentimento **efetivamente aplicado em runtime** é o backend `AiConsentGuard`, que é **fail-CLOSED** (403 quando não há consentimento ativo de `ai_processing` na versão vigente). A decisão bloqueante de primeiro acesso para `privacy`/`terms` permanece como intenção de design, ainda não materializada — deve ser reimplementada fail-closed (retry/bloqueio), nunca fail-open, para consentimentos obrigatórios.

---

## Decisão 9 — Páginas legais com conteúdo LGPD-compliant (A15–A20)

> **Nota histórica:** O Supabase foi substituído pelo Neon como provedor de banco de dados PostgreSQL. Esta decisão reflete o estado anterior com Supabase.

- **Política de Privacidade** (`/privacidade`): adicionados suboperadores nomeados (OpenAI, Neon [à época, Supabase], Cloudflare, Sentry, New Relic), tabela de transferências internacionais com salvaguardas, seção de dados sensíveis de saúde (Art. 11), tabela de retenção, tabela de cookies, DPO com telefone/e-mail, links para /termos e /cookies.
- **Termos de Uso** (`/termos`): adicionadas cláusula de responsabilidade de IA (lista explícita de não-substituição), compromisso contratual de notificação de incidentes em até 48h (nota: o Art. 48 da LGPD exige comunicação à ANPD e aos titulares em "prazo razoável" — o prazo específico é fixado em regulamentação da ANPD, não pelo próprio artigo), janela de exportação de 30 dias pós-rescisão, teto de responsabilidade de 12 meses.
- **Política de Cookies** (`/cookies`): página nova com tabela de 7 cookies (name, category, purpose, duration, third-party, HttpOnly, Secure), seção sobre localStorage/sessionStorage, instrução de configuração por browser.

---

## Decisão 10 — Entregas de EPI guardadas na exclusão do titular (2026-12)

**Problema:** `gdpr_delete_user_data()` gravava `NULL` em `audit_logs."userId"` e em `epi_assignments.user_id`, que são obrigatórias. A exclusão inteira falhava para quem tinha qualquer registro de auditoria ou entrega de EPI, e nada era anonimizado. Se funcionasse, apagaria a assinatura da entrega, que comprova o fornecimento do EPI.

**Decisão (migration 1709000000435):**

- A entrega de EPI fica com nome e assinatura por 20 anos, o prazo de guarda da ficha. Base: cumprimento de obrigação legal (LGPD, art. 16, I). Só essas duas informações são mantidas; o cadastro é anonimizado por inteiro.
- O nome vai para `epi_assignments.nome_trabalhador`, preenchida só na exclusão. A ficha continua listada e o PDF ainda pode ser emitido.
- `GDPRDeletionService.deleteExpiredData()`, que roda todo dia, apaga nome e assinatura quando vencem os 20 anos.
- O registro do pedido informa quantas entregas foram guardadas (`rows_retained`), separado do que foi anonimizado.
- Em `audit_logs."userId"`, o UUID nulo marca que não há mais titular.

---

## Decisão 11 — Nome guardado só no documento que a norma manda arquivar (2026-12)

**Problema:** o documento sem PDF emitido busca o nome no cadastro, que a exclusão anonimiza. O certificado de treinamento, a APR, a PT e a ARR perdiam o nome de quem participou antes do fim do prazo de guarda.

**Decisão (migration 1709000000436):**

- `gdpr_delete_user_data()` copia o nome para `document_retained_names`, uma linha por pessoa e documento, só para treinamento (20 anos), APR, PT e ARR (5 anos). Base: LGPD, art. 16, I. Para DDS e DID nenhuma NR fixa prazo de guarda, então o nome não fica.
- Na leitura, `restoreRetainedNames()` devolve o nome a esses quatro documentos. A assinatura acompanha o nome: na APR, na PT e no treinamento as duas ficam pelo mesmo prazo. Nos demais, a pessoa aparece como `ERASED_PERSON_NAME` e a imagem da assinatura não é mostrada. O registro da assinatura não é alterado, porque documento assinado não muda.
- `GDPRDeletionService.deleteExpiredData()` apaga o nome quando vence o prazo, contado da data do documento.
- O runtime só lê a tabela. Quem grava e apaga é a conexão privilegiada.
- O prazo é o mínimo da norma. Uma empresa que guarda a APR por mais tempo não estende a guarda do nome.

---

## Decisão 12 — Nome em exames médicos conforme NR-7/Anexo V e triagem de removidos (2026-12)

**Problema:** `gdpr_delete_user_data()` (migration 437) não copiava nomes para `document_retained_names` no módulo de exames médicos (`medical_exams`). Após a anonimização do titular, o exame exibia `"Titular excluído (LGPD)"` apesar da obrigatoriedade de guarda do prontuário médico pela NR-7. Além disso, administradores precisavam localizar colaboradores já desligados da empresa e ainda não anonimizados pela LGPD.

**Decisão (migration 1709000000439):**

- **Base legal:** cumprimento de obrigação legal e regulatória pelo controlador — NR-7 e Anexo V combinados com o art. 16, I, da LGPD.
- **Classificação de exposição no exame:** adicionada a coluna `exposicao_anexo_v` em `medical_exams` (`'nenhuma'`, `'substancia_quimica_cancerigena'`, `'radiacao_ionizante'`, padrão `'nenhuma'`), exposta no formulário, detalhe e exportação do módulo com as mesmas permissões do exame.
- **Contagem do prazo e regra do maior prazo:** a guarda conta a partir da data de desligamento (`users.deleted_at`, ou da data do pedido caso a pessoa ainda esteja ativa na exclusão): 20 anos como regra geral, 30 anos para radiação ionizante e 40 anos para substâncias químicas cancerígenas. Havendo múltiplos exames para o mesmo titular na mesma empresa, todo o conjunto de exames segue o maior prazo encontrado.
- **Limpeza diária e leitura:** `gdpr_delete_user_data()` copia o nome para `document_retained_names` usando um módulo específico por prazo (`medical_exam` com retenção padrão de 7.300 dias, `medical_exam_radiation` com 10.950 dias e `medical_exam_carcinogen` com 14.600 dias) e `document_date = COALESCE(u.deleted_at, NOW())::date`. Repetir a operação nunca grava `ERASED_PERSON_NAME`. Todas as leituras e exportações que exibem o titular de `medical_exams` restauram o nome via `restoreRetainedNames()` até o término do respectivo prazo.
- **Lista de removidos:** criado `GET /users/removed` e filtro `"Removidos"` na tela de usuários (restritos a `can_manage_users`), retornando apenas pessoas desligadas ainda não anonimizadas com nome, função, obra/unidade e data de remoção — sem CPF e sem e-mail, com isolamento por empresa e obra — e ação `"Anonimizar (LGPD)"` com confirmação step-up.

---

## Consequências

- **Positivas:** prova material de consentimento para ANPD; auditoria completa de deleção; ai_interactions cobertas pelo direito ao esquecimento; retenção de dados alinhada em código e política; modal garante que nenhum usuário acesse o dashboard sem ter sido exposto aos documentos legais vigentes.
- **Negativas / trade-offs:** cada login (nova sessão) faz um request adicional a `GET /users/me/consents` — impacto negligenciável pois é uma query simples por índice; `consent_versions` precisa ser populada pelo seeder antes de qualquer aceite.
- **Débito técnico registrado:** `useAiConsent` ainda usa `users.ai_processing_consent` (boolean) para estado otimista. Migrar para `consentsService.getStatus()` eliminaria a dependência do campo legado — pode ser feito após validação do fluxo de consentimento versioned em produção.
