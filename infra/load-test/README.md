# SGS load-test isolado

> **DESATIVADO (set/2026).** A VPS `83.229.115.37` descrita neste documento foi
> desligada pelo dono do produto por custo — não existe mais um ambiente de
> load-test isolado. Este diretório fica como referência de arquitetura (guard
> de ambiente, separação de containers, padrão de compose) para quando uma VPS
> de produção dedicada for comprada no futuro. Testes de carga atuais rodam
> direto na VPS de produção (`179.198.107.5`), sem isolamento, com autorização
> explícita do dono do produto — ver
> [`docs/deploy/INFRAESTRUTURA-ATUAL.md`](../../docs/deploy/INFRAESTRUTURA-ATUAL.md)
> e os scripts em `backend/test/load/`.

Ambiente exclusivo para testes do SGS. O alvo atual é a VPS `sgs-loadtest`
(`83.229.115.37`), em Ubuntu 24.04, com 6 vCPU, 16 GB RAM e 60 GB SSD.
O acesso operacional usa o usuário `sgsops` e a chave local dedicada
`C:\Users\User\.ssh\sgs-loadtest-vps_ed25519`.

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
- `edge-loadtest`: Caddy separado para o hostname exclusivo
  `api-loadtest.sgsseguranca.com.br`, TLS automático e chave
  `X-Loadtest-Key`. O segredo fica apenas no `.env.loadtest` da VPS.

### Limites de corpo para uploads

Os proxies aplicam teto padrão de 55 MiB. `POST /dds/{id}/videos` tem teto de
90 MiB para acomodar o limite governado de 75 MiB mais o envelope multipart;
`POST /admin/tenants/{id}/restore` tem teto de 210 MiB para o arquivo de backup
de até 200 MiB. Ambos os caminhos ainda exigem `X-Loadtest-Key` na borda. Os
limites da aplicação permanecem independentes e são a autoridade final.

O frontend de QA que fizer upload DDS direto deve compilar com
`NEXT_PUBLIC_DIRECT_UPLOAD_API_ORIGINS=https://api-loadtest.sgsseguranca.com.br`.
É uma allowlist pública de origens HTTPS exatas, não um segredo; não use curingas
e nunca coloque `X-Loadtest-Key` em variável `NEXT_PUBLIC_*`, bundle, cookie ou
requisição do navegador. A origem do frontend também precisa constar exatamente
em `CORS_ALLOWED_ORIGINS` do backend efêmero.

Frontend, Grafana, Prometheus, Loki, Kubernetes e MinIO não fazem parte do
runtime P0. O worker só deve ser habilitado depois da medição de RAM com API,
banco e Redis estáveis; nesta validação ele foi habilitado com limite próprio e
healthcheck por heartbeat. O storage documental inicial é local, em volume
exclusivo do ambiente.

O Redis deste perfil é compartilhado por autenticação, cache, rate limit,
idempotência e BullMQ. Por isso o `maxmemory-policy` deve permanecer em
`noeviction`: políticas de eviction podem remover chaves de filas e produzir
perda silenciosa de jobs. Se a carga exigir eviction, separar o Redis de filas
antes de alterar a política.

`FRONTEND_URL` permanece opcional enquanto não existir frontend de loadtest.
Com `MAIL_ENABLED=false`, a ausência gera apenas o warning de links DDS e não
habilita envio; nunca apontar esse ambiente para `app.sgsseguranca.com.br`.

`VALIDATION_TOKEN_SECRET` também é obrigatório no load-test. Gere na VPS um
segredo sintético com pelo menos 32 caracteres e nunca reutilize segredo de
produção.

## Guardas obrigatórios

Todos os jobs e a API executam `scripts/guard-environment.mjs`. Ele recusa:

- `NODE_ENV=production`;
- qualquer banco que não seja exatamente `sgs_loadtest`;
- API/app de produção, Neon, Upstash, Backblaze ou endpoints externos não
  permitidos;
- buckets que não comecem por `sgs-loadtest-`;
- ausência de `APP_ENV=loadtest` e `APP_LOADTEST_MARKER=sgs-loadtest`.

Os scripts k6 repetem a proteção antes de enviar a primeira requisição. Os
testes average, stress, spike e soak ficam preparados, mas não devem ser
executados nesta primeira implantação.

## Operação local/SSH

```powershell
Copy-Item .env.loadtest.example .env.loadtest
# Preencha os valores sintéticos no arquivo local; nunca o versione.

docker compose --env-file .env.loadtest -f compose.yml config
docker compose --env-file .env.loadtest -f compose.yml up -d
docker compose --env-file .env.loadtest -f compose.yml ps
docker stats --no-stream

# Acesso funcional somente por túnel SSH na primeira fase:
ssh -N -L 8088:127.0.0.1:8088 <usuario>@<ip-da-vps>

# Em outro terminal local:
$env:BASE_URL='http://127.0.0.1:8088'
$env:TEST_USER='<cpf-sintetico>'
$env:TEST_PASSWORD='<senha-sintetica>'
$env:TENANT_ID='00000000-0000-4000-8000-000000000001'
$env:MAX_VUS='5'
$env:TEST_DURATION='40s'
k6 run tests/load/smoke.js
```

Antes do primeiro `up`, registrar no host:

```bash
docker version
docker compose version
free -h
df -h
nproc
uname -m
swapon --show
ss -lntup
```

## Reset seguro

O reset remove somente os volumes nomeados do ambiente `sgs-loadtest` e exige
uma confirmação explícita:

```powershell
$env:APP_ENV='loadtest'
./scripts/reset-loadtest.ps1 -ConfirmLoadTestReset
```

Não usar `docker system prune`, `docker volume prune`, `cloudcli server
terminate` ou qualquer comando que possa atingir outros ambientes.

## Limites e próximos gates

O compose geral usa limites dimensionados para esta VPS de 16 GB (API 1,5 GB,
PostgreSQL 1 GB, Redis 256 MB, proxy 128 MB, com heap Node de 1 GB). O perfil
`compose.low-memory.yml` existe apenas como fallback para uma máquina menor e
não foi usado nesta implantação.

O primeiro smoke cobre somente health público, login sintético e `/auth/me`.
Não usar produção, credenciais reais, dados reais, storage real ou os domínios
`api.sgsseguranca.com.br`/`app.sgsseguranca.com.br`.

## Publicação controlada

O edge público usa somente 80/443 para o hostname exclusivo. HTTP é redirecionado
para HTTPS; `/health/public` é a única rota sem chave; todas as demais exigem
`X-Loadtest-Key`. O acesso por IP cai no virtual host de descarte e não alcança
a API. PostgreSQL, Redis e `127.0.0.1:8088` permanecem sem publicação pública.

Antes de subir o edge, gerar a chave diretamente na VPS e gravá-la somente no
arquivo secreto, sem imprimir o valor:

```bash
umask 077
openssl rand -hex 32
# salvar o resultado como LOADTEST_PROXY_KEY em infra/load-test/.env.loadtest
docker compose --env-file .env.loadtest -f compose.yml config --quiet
docker compose --env-file .env.loadtest -f compose.yml up -d edge-loadtest
```

Caddy gerencia a emissão e renovação do certificado ACME. Os logs Docker têm
rotação de 10 MB por 3 arquivos; o edge limita o corpo a 20 MB, mantém
timeouts defensivos e o proxy interno recupera a origem encaminhada pelo edge
para limitar a 200 req/s por cliente, burst 400 e 100 conexões simultâneas por
cliente.

## Prova automatizada de RLS da trilha forense

Depois do boot, execute o script dentro da rede Docker isolada:

```bash
docker compose --env-file .env.loadtest -f compose.yml run --rm --no-deps \
  --user root \
  -v "$PWD/.env.loadtest:/run/secrets/loadtest.env:ro" \
  --entrypoint sh api-loadtest \
  -lc 'set -a; . /run/secrets/loadtest.env; set +a; exec node /opt/load-test/scripts/forensic-rls-proof.cjs'
```

O `.env.loadtest` é montado somente no container descartável porque as variáveis
de login sintético são necessárias pela prova, mas não devem ser injetadas no
processo permanente da API. `--no-deps` evita repetir os jobs de migration e
seed; não use `--remove-orphans` neste diagnóstico.

Ele valida o role `sgs_app`, `rolbypassrls = false`, persistência do
`LOGIN_SUCCESS`, insert/select do tenant correto, bloqueio de leitura por
outro tenant e rejeição de INSERT sem contexto.

O repositório possui 297 migrations antes desta correção; a migration
`1709000000376` passa a ser a 298ª e torna a policy de INSERT tenant-bound.
Em um banco novo, a execução deve terminar com todas as migrations registradas
na tabela `migrations`; o número “Applied N” representa apenas o lote pendente
daquela execução, não o total histórico.

## Evidência da primeira rodada

- `docker compose config --quiet`: passou na VPS.
- `/health/public`, `/health/ready` e `/health`: HTTP 200.
- Smoke k6: 5 VUs, 5 iterações, 21/21 checks, 0% falhas, p95 aproximado de
  302 ms.
- Proxy disponível somente em `127.0.0.1:8088`; PostgreSQL e Redis sem portas
  publicadas.
- O login sintético revelou um gap do baseline: a persistência de
  `forensic_trail_events` é rejeitada pela política RLS durante o login. A
  autenticação e `/auth/me` continuam funcionais, mas esse erro deve ser
  corrigido antes de tratar a aplicação como completamente limpa.
