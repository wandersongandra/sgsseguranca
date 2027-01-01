# SGS — Operação Canônica

Status: documento operacional único do repositório. Atualizado em 2026-12-10.

Este é o guia que deve ser seguido para analisar, corrigir, testar e promover mudanças no SGS. Ele define a ordem do trabalho e a autoridade de cada tipo de informação; não substitui as evidências detalhadas nem os contratos do código.

## 1. Hierarquia de verdade

1. Código, testes e migrações versionados definem o comportamento real.
2. Este documento define o processo operacional e os gates.
3. [`deploy/INFRAESTRUTURA-ATUAL.md`](./deploy/INFRAESTRUTURA-ATUAL.md) define ambientes, topologia e alvos autorizados.
4. [`testing/README.md`](./testing/README.md) define o formato mínimo da evidência de testes.
5. [`audits/`](./audits/) contém evidências históricas e decisões de auditoria; não é um manual para inventar um novo fluxo.
6. [`MEMORY.md`](../MEMORY.md) contém continuidade curta. Não usar memória para afirmar que um teste, deploy ou gate passou.

Quando houver conflito, confirmar no código e no ambiente autorizado; registrar a divergência antes de prosseguir.

## 2. Regra absoluta de ambientes

Para esta rodada e para a suíte automatizada, validações integradas e pesadas rodam exclusivamente nos ambientes descartáveis do GitHub Actions. Não execute essa suíte na estação local, em VPS ou em produção. O workflow deve gerar credenciais temporárias, usar somente fixtures sintéticas e destruir os recursos isolados ao terminar.

Não alterar nem consultar produção durante a validação. Não usar credenciais, banco, bucket, domínio ou dados de produção em testes. Um teste em staging/VPS exige autorização operacional separada e não é implicitamente autorizado por este processo. A promoção só pode ocorrer depois de todos os gates verdes e de autorização explícita do usuário para a publicação.

Os dados do ambiente de teste devem ser sintéticos. Tokens, cookies, senhas, chaves, CPF, URLs presigned e valores de ambiente nunca entram em logs, commits, relatórios ou mensagens.

## 3. Fluxo obrigatório

### Fase A — Preparar e proteger

- Confirmar branch, SHA, worktree e ambiente-alvo.
- Ler este guia, a infraestrutura atual e o README de testes.
- Verificar se há mudanças do usuário; preservá-las.
- Conferir que o alvo é um runner GitHub descartável e que há guardrail contra endpoints externos e produção.
- Criar um `run-id` e uma pasta de evidência fora do Git, conforme o contrato de testes.
- Nunca exibir ou copiar valores de `.env`; relatórios devem ser redigidos.

### Fase B — Corrigir localmente

- Reproduzir o erro com teste ou evidência mínima.
- Corrigir na camada correta, mantendo tenant, site, RBAC, LGPD e compatibilidade.
- Alteração de schema exige migration TypeORM reversível/compatível.
- Não remover filtros de tenant nem confiar em autorização somente no frontend.
- Executar localmente somente checks leves que caibam na estação. Typecheck amplo, build, suites integradas, browser e carga ficam no GitHub Actions.

### Fase C — Validar no GitHub Actions

Executar nos workflows aplicáveis, em runners e serviços efêmeros com dados sintéticos:

1. conferir SHA, checks requeridos e resultado terminal do workflow;
2. autenticação, CSRF, sessão e `/auth/me` nos fluxos cobertos;
3. isolamento cross-tenant e cross-site com role runtime não privilegiada e RLS;
4. permissões, fluxos de negócio, concorrência e locks;
5. upload, limites HTTP, hash, download autorizado, storage e cleanup;
6. geração, registry, integridade e renderização de PDF quando cobertos;
7. E2E autenticado, browser e viewports cobertos pelo workflow;
8. backup, restore e carga somente quando houver workflow descartável dedicado.

Cada resultado deve registrar comando, ambiente, SHA, perfil, resultado e evidência redigida. Um teste não executado é `INCOMPLETE` ou `BLOCKED`, nunca `PASS` por inferência.

### Fase D — Segurança e release

- Rodar scan de secrets no source, diff, worktree e histórico.
- Classificar cada finding; qualquer credencial plausível deve ser revogada/rotacionada pelo owner.
- Repetir o scan após a correção e guardar apenas relatório redigido.
- Confirmar worktree limpo ou separar explicitamente mudanças não relacionadas.
- Executar CI e revisar os checks terminais.
- Atualizar o relatório de evidências e o veredito. `NO-GO` permanece se qualquer gate obrigatório estiver incompleto.

### Fase E — Promoção controlada

Somente com gates verdes e autorização explícita:

- confirmar que o commit publicado é o SHA aprovado nos gates de CI e, quando separado e autorizado, nos gates de staging;
- executar migrations antes da aplicação, quando houver pendências;
- publicar web e worker sequencialmente, nunca em deploy concorrente;
- confirmar deploy concluído, health, readiness, versão, logs e heartbeat;
- executar smoke pós-deploy sem dados reais desnecessários;
- registrar rollback conhecido e parar diante de qualquer regressão.

Este guia não autoriza produção por si só. A decisão final precisa estar documentada no relatório da rodada.

## 4. Estados dos gates

- `PASS`: evidência executada e reproduzível na camada correta.
- `FAIL`: controle executado e falhou.
- `INCOMPLETE`: começou, mas não cobriu o escopo exigido.
- `BLOCKED`: depende de acesso, infraestrutura, owner ou condição externa ausente.
- `NO-GO`: não promover enquanto houver gate obrigatório diferente de `PASS`.

## 5. Organização de documentos

- Processo único: este arquivo.
- Infraestrutura e alvos: [`deploy/INFRAESTRUTURA-ATUAL.md`](./deploy/INFRAESTRUTURA-ATUAL.md) e [`deploy/hostinger-coolify-infra-atual.md`](./deploy/hostinger-coolify-infra-atual.md).
- Testes e evidências: [`testing/README.md`](./testing/README.md), `backend/test/`, `frontend/e2e/`, `ops/test/` e `artifacts/test-runs/` fora do Git.
- Deploy/rollback: [`deploy/COMO-COLOCAR-EM-PRODUCAO.md`](./deploy/COMO-COLOCAR-EM-PRODUCAO.md).
- Auditorias: `docs/audits/`; preservar para rastreabilidade e superseder por addendum, não apagar só por repetição textual.
- Histórico de implementação: [`consulta-rapida/implementacoes-recentes.md`](./consulta-rapida/implementacoes-recentes.md); consultar apenas para contexto, não como autorização operacional.
- Prompts, skills e checklists especializados: manter em suas pastas e usar somente quando o escopo exigir.

## 6. Checklist curto antes de responder “está pronto”

- [ ] CI descartável foi o alvo das validações integradas e pesadas; qualquer staging foi autorizado separadamente.
- [ ] Código, migration, testes e build foram verificados conforme o risco.
- [ ] Auth, tenant/site, RBAC, storage, PDF, accessibility e DR foram cobertos quando aplicáveis.
- [ ] Nenhum segredo ou dado pessoal foi exposto na evidência.
- [ ] Findings de secrets foram classificados e credenciais plausíveis revogadas/rotacionadas.
- [ ] Worktree, SHA e checks finais foram confirmados.
- [ ] Relatório contém lacunas explícitas; não há `INCOMPLETE`/`BLOCKED` escondido como `PASS`.
- [ ] Produção só será tocada após autorização explícita do usuário.

## 7. Cache de permissões e escala da API

`RbacService` mantém cache local por padrão por 60 segundos (`RBAC_ACCESS_LOCAL_CACHE_TTL_SECONDS`, limitado a 60) e cache Redis por padrão por 120 segundos (`RBAC_ACCESS_CACHE_TTL_SECONDS`). Uma leitura atendida pelo Redis pode preencher o cache local, mas não renova o TTL Redis. Somente um resultado recalculado a partir das consultas persistidas pode gravar o bundle no Redis; um resultado obtido apenas pelo hint de perfil da sessão não é persistido lá.

Alterações de role/permissão devem chamar a invalidação de acesso existente. Na mesma instância, a invalidação remove o cache local imediatamente; após sucesso do `DEL`, outras instâncias deixam de ler a chave Redis, mas podem conservar a cópia local anterior por até `RBAC_ACCESS_LOCAL_CACHE_TTL_SECONDS`. Com mais de uma instância da API, vale a tabela abaixo; para ficar imediato em todas, é preciso invalidação por pub/sub, que não existe hoje.

Se uma mudança for feita diretamente no banco sem chamar a invalidação, ou se o `DEL` Redis falhar, a aplicação fica sujeita à expiração dos caches; não declarar revogação imediata nesse cenário. A duração observável pode incluir a expiração Redis e uma nova janela do cache local quando uma instância relê a chave perto de sua expiração. Para mudanças administrativas, preferir o fluxo de serviço que invalida o usuário.

| O que muda | Quando deixa de valer em todas as instâncias |
|---|---|
| Logout, sessão encerrada na lista de sessões, troca ou redefinição de senha, refresh token reutilizado | na hora (corte no Redis AUTH) |
| Usuário desativado ou excluído, perfil, permissões, obra | até 60 s |
| Empresa suspensa ou com o teste vencido | até 60 s, somando as duas camadas de cache |

Os tetos estão no código: uma variável maior não os ultrapassa. Com o Redis AUTH fora, rotas comuns seguem funcionando sem consultar a revogação; administradores e rotas sensíveis recebem 503 até ele voltar. Quem prova isso com duas instâncias é `backend/test/flows/access-revocation.flow.e2e-spec.ts`.

O teste de regressão de cache exige que hit Redis não chame `SETEX`, que resultado de banco continue sendo persistido e que lookup iniciado antes da invalidação não volte a publicar acesso obsoleto.

## 8. Runbook de backup e restore

O inventário dos 15 nomes DR, seus formatos, fontes autorizadas, SQL restrito para `pg_dump` e critérios de evidência está em [`DR-BACKUP-GITHUB-ACTIONS-RUNBOOK.md`](./DR-BACKUP-GITHUB-ACTIONS-RUNBOOK.md). O workflow atual é de backup/replicação; sua verificação por listagem e tamanho não comprova restore. Um restore só é `PASS` após recuperação isolada a partir do artefato e validação de integridade.
