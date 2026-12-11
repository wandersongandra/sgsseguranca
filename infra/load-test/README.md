# SGS load-test isolado

> **Política vigente (10/12/2026):** a validação automatizada usa exclusivamente os ambientes descartáveis do GitHub Actions. Não execute a suíte pesada na estação local, em VPS ou em produção.
> Este diretório fornece a stack consumida pelo workflow; dados e credenciais são sintéticos e efêmeros.

## Arquitetura

- `postgres-loadtest`: PostgreSQL 16, apenas na rede Docker interna.
- `redis-loadtest`: Redis 7, apenas na rede Docker interna.
- `migrations-loadtest`: job de execução única com a credencial de DDL.
- `seed-loadtest`: job de execução única com dados sintéticos e determinísticos.
- `api-loadtest`: backend NestJS com o papel `sgs_app`, sem credencial de DDL.
- `worker-loadtest`: processo NestJS separado, construído com `Dockerfile.worker`,
  heartbeat obrigatório no Redis e sem porta publicada.
- `proxy-loadtest`: Nginx leve, somente na rede Docker; aplica limites de
  requisição/conexão e encaminha para a API.
- A API, proxy e storage de teste são acessados somente dentro da rede
  descartável do runner. Nenhum endpoint público é necessário.

### Limites de corpo para uploads

O workflow de módulos testa os limites de upload via proxy descartável. A
allowlist do frontend e o CORS usam somente origens HTTPS de loopback. Chaves,
URLs assinadas e valores de runtime não devem aparecer em artefatos ou logs.

O storage S3Mock, o banco, Redis, API e worker são efêmeros e privados à rede
Docker daquele run. O worker usa heartbeat obrigatório no Redis.

O Redis deste perfil é compartilhado por autenticação, cache, rate limit,
idempotência e BullMQ. Por isso o `maxmemory-policy` deve permanecer em
`noeviction`: políticas de eviction podem remover chaves de filas e produzir
perda silenciosa de jobs. Se a carga exigir eviction, separar o Redis de filas
antes de alterar a política.

As variáveis de runtime, inclusive `VALIDATION_TOKEN_SECRET`, são geradas pelo
script `create-modules-runtime-env.sh` dentro do runner. Não reutilize nem copie
configuração de qualquer ambiente persistente.

## Guardas obrigatórios

Os serviços de aplicação, worker, migration e seed executam
`scripts/guard-environment.mjs`. Ele recusa:

- `NODE_ENV=production`;
- qualquer banco que não seja exatamente `sgs_loadtest`;
- API/app de produção, Neon, Upstash, Backblaze ou endpoints externos não
  permitidos;
- buckets que não comecem por `sgs-loadtest-`;
- ausência de `APP_ENV=loadtest` e `APP_LOADTEST_MARKER=sgs-loadtest`.

Os scripts k6 repetem a proteção antes de enviar a primeira requisição. Perfis
de carga não cobertos por um workflow descartável devem permanecer inativos.

## Execução automatizada

Abra uma execução por meio de um Pull Request que altere backend, frontend ou esta stack. O workflow `module-operability.yml` cria nomes de projeto exclusivos, redes internas e serviços descartáveis para PostgreSQL, Redis, S3Mock, Mailpit, API, worker e proxy.

O workflow gera credenciais temporárias mascaradas e semeia somente dados sintéticos. Ele publica relatórios sanitizados de curta retenção e executa a remoção da stack em etapa `always()`.

Não rode Compose localmente para esta validação, não use SSH nem `.env.loadtest` e não direcione testes para qualquer ambiente externo.

## Descarte dos recursos

O workflow chama `cleanup-modules-stack.sh` em etapa `always()` e remove somente
o projeto exclusivo daquela execução, junto aos volumes descartáveis.

A limpeza manual da stack compartilhada e a execução de `reset-loadtest.ps1` não fazem parte do fluxo de validação atual. Se a etapa de limpeza falhar, registre o run e trate o runner efêmero pela interface do GitHub; não remova volumes de outros projetos.

## Medição de memória

O cenário DDS-DOS-001 registra RSS do processo backend via
`/proc/<pid>/status` (`VmRSS`) e memória do container via cgroup
`memory.current`, com `memory.stat` reportado separadamente para file cache.
Coleta baseline por mediana de três amostras antes da carga, pico pelo máximo
das amostras durante a carga (intervalo de 500 ms) e estado final pela mediana
de três amostras. O limite de 300 MiB aplica-se a
`max(0, RSS_pico - RSS_baseline)`, em MiB binários; cgroup é informativo e não é
rotulado como RSS do processo.

## Prova automatizada de isolamento TST/RLS

A verificação roda no workflow descartável `module-operability.yml`: o job
reconstrói o schema por migrations, conecta a aplicação como role sem
`SUPERUSER`/`BYPASSRLS` e testa a política, o contexto e operações TST sobre
`sites` no PostgreSQL efêmero.

Não execute o script de prova manualmente nem use `.env.loadtest`; consulte o resumo sanitizado do job e marque como `INCOMPLETE` qualquer execução ausente ou não terminal.
