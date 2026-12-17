# SGS — Fluxograma Completo do Sistema

**Atualizado em:** 2026-12-14, conferido contra o código da `main` e o pacote `deploy/`.

> **Estado atual:** não há produção no ar. A VPS anterior (Hostinger + Coolify, com banco no
> Neon e frontend na Vercel) foi apagada em dezembro de 2026. O caminho de produção passa a ser
> o pacote [`deploy/`](../../deploy/README.md): uma VPS com Docker Compose que roda frontend,
> API, worker, PostgreSQL, Redis e ClamAV, validada de ponta a ponta pelo workflow
> `Disposable Deployment Validation`.

## Visão geral em uma imagem

Painel único com os 54 módulos, o pipeline de governança e os controles, para apresentação,
auditoria e onboarding.

![Fluxograma do sistema SGS](./assets/sgs-fluxograma-sistema.png)

[PNG 4000×3246](./assets/sgs-fluxograma-sistema.png) ·
[PDF vetorial](./assets/sgs-fluxograma-sistema.pdf) ·
[fonte HTML](./assets/src/sgs-fluxograma-sistema.html)

```bash
# regerar após editar o HTML (roda da raiz do repositório)
node docs/architecture/assets/src/render.js \
  docs/architecture/assets/src/sgs-fluxograma-sistema.html \
  docs/architecture/assets/sgs-fluxograma-sistema.png 2

node docs/architecture/assets/src/render.js \
  docs/architecture/assets/src/sgs-fluxograma-sistema.html \
  docs/architecture/assets/sgs-fluxograma-sistema.pdf
```

---

## Diagramas por recorte

Fluxogramas do SGS em Mermaid (versionados, renderizam direto no GitHub). Cada diagrama cobre
um recorte; comece pelo macro e desça conforme a dúvida.

1. [Topologia de produção](#1-topologia-de-produção)
2. [Ciclo de vida de um documento governado](#2-ciclo-de-vida-de-um-documento-governado)
3. [Requisição autenticada: pipeline e escopo de tenant](#3-requisição-autenticada-pipeline-e-escopo-de-tenant)
4. [Login, MFA e sessão](#4-login-mfa-e-sessão)
5. [Processamento assíncrono (filas)](#5-processamento-assíncrono-filas)
6. [Validação pública por QR](#6-validação-pública-por-qr)
7. [Backup e recuperação de desastre](#7-backup-e-recuperação-de-desastre)
8. [CI/CD e portões de qualidade](#8-cicd-e-portões-de-qualidade)
9. [Deploy na VPS](#9-deploy-na-vps)

> **Export em imagem** (para apresentação/PDF):
> [`1-topologia`](./assets/sgs-fluxo-1-topologia.svg) ·
> [`2-ciclo-documento`](./assets/sgs-fluxo-2-ciclo-documento.svg) ·
> [`3-request-tenant`](./assets/sgs-fluxo-3-request-tenant.svg) ·
> [`4-login-mfa`](./assets/sgs-fluxo-4-login-mfa.svg) ·
> [`5-filas`](./assets/sgs-fluxo-5-filas.svg) ·
> [`6-validacao-qr`](./assets/sgs-fluxo-6-validacao-qr.svg) ·
> [`7-backup-dr`](./assets/sgs-fluxo-7-backup-dr.svg) ·
> [`8-ci-cd`](./assets/sgs-fluxo-8-ci-cd.svg) ·
> [`9-deploy`](./assets/sgs-fluxo-9-deploy.svg)
>
> Os SVGs são **gerados a partir do Mermaid abaixo**, que é a fonte de verdade. Para regerar
> depois de editar um diagrama, veja [Como regerar os SVGs](#como-regerar-os-svgs).

---

## 1. Topologia de produção

Uma VPS por ambiente (Hostinger KVM 4 em produção, KVM 2 em staging). Nenhum container publica
porta no host: a entrada é só o Cloudflare Tunnel, e o firewall libera apenas SSH.

```mermaid
flowchart LR
    USER[Usuário autenticado]
    EXT[Qualquer pessoa<br/>com o QR ou link]

    subgraph CF[Cloudflare]
        TUNNEL[Tunnel<br/>cloudflared]
    end

    subgraph VPS[VPS · Docker Compose]
        CADDY[Caddy<br/>proxy interno<br/>limite de upload por rota]
        FE[Frontend<br/>Next.js 16 standalone<br/>/validar · /assinar]
        API[API<br/>NestJS 12 · :3001]
        WORKER[Worker<br/>node dist/worker.js · :8080]
        PG[(PostgreSQL 17<br/>RLS · TLS interno)]
        REDIS[(Redis 7<br/>ACL sgs_app<br/>auth · cache · fila)]
        AV[ClamAV<br/>clamd :3310]
    end

    subgraph STORE[Storage S3 compatível]
        FILES[Bucket de arquivos<br/>PDFs, anexos, vídeos]
        BKP[Bucket de backups<br/>credencial separada]
    end

    subgraph EXTINT[Integrações externas]
        LLM[OpenAI / NVIDIA<br/>Sophie]
        MAIL[Resend / SMTP]
        OBS[Sentry · OpenTelemetry]
    end

    USER --> TUNNEL
    EXT --> TUNNEL
    TUNNEL --> CADDY
    CADDY --> FE
    CADDY --> API

    API --> PG
    API --> REDIS
    API --> AV
    API --> FILES
    API --> LLM
    API --> OBS

    REDIS -- BullMQ --> WORKER
    WORKER --> PG
    WORKER --> FILES
    WORKER --> MAIL
    WORKER --> OBS

    PG -- WAL · pgBackRest --> BKP
```

| Componente | Imagem / processo | Observação |
|---|---|---|
| Frontend | Next.js 16 standalone | Antes na Vercel; agora no mesmo Compose |
| API | NestJS 12 (`node dist/main.js`) | `NODE_ENV=production`, TLS verificado no banco |
| Worker | NestJS (`node dist/worker.js`) | Só fica pronto com heartbeat ligado |
| PostgreSQL | 17 + pgBackRest | Migrations rodam como comando separado, nunca no boot |
| Redis | 7, ACL com usuário `default` desligado | Rede interna, `REDIS_ALLOW_INSECURE_INTERNAL=true` |
| ClamAV | clamd | Fail-closed: sem resposta, o upload não entra |

---

## 2. Ciclo de vida de um documento governado

O coração do SGS. Vale para APR, PT, DDS, DID, ARR, RDO, Checklist, Auditoria, CAT e NC: muda
o nome dos estados, não a espinha. Os estados exatos de cada entidade estão em
[`../state-machines.md`](../state-machines.md).

```mermaid
flowchart TD
    START([Usuário cria o documento]) --> DRAFT[Rascunho / Pendente<br/>editável]
    DRAFT --> VALID{Regras de<br/>negócio OK?}
    VALID -- não --> DRAFT
    VALID -- sim --> APPROVAL[Fluxo de aprovação<br/>sequencial por papel]

    APPROVAL --> REJ{Decisão}
    REJ -- reprovado<br/>motivo ≥ 10 caracteres --> CANCEL[Cancelada<br/>terminal]
    REJ -- aprovado --> APPROVED[Aprovada]

    APPROVED --> SIGN[Assinaturas<br/>PIN · desenho · upload · ciência]
    SIGN --> PDF[PDF final gerado no servidor<br/>HTML + Puppeteer]
    PDF --> STORE[Gravado no storage<br/>pdf_file_key + SHA-256]

    EVID([Anexos, fotos e vídeos]) --> PRESIGN[URL assinada para<br/>a área de quarentena]
    PRESIGN --> CHECK{Conclusão do upload<br/>tamanho · magic bytes<br/>ClamAV · SHA-256}
    CHECK -- reprovado ou<br/>antivírus indisponível --> BLOCK[Bloqueado<br/>fail-closed]
    CHECK -- aprovado --> PROMOTE[Promovido para<br/>a chave final]
    PROMOTE -.-> DRAFT

    STORE --> REGISTRY[(document_registry<br/>document_code + file_hash)]
    REGISTRY --> LOCK[Documento travado<br/>edição e exclusão bloqueadas]
    LOCK --> QRCODE[QR + token HMAC<br/>impressos no PDF]
    QRCODE --> DONE([Validável publicamente])

    LOCK -.->|nova versão| DRAFT
```

**Travas que valem citar em auditoria:**

- **Fail-closed no antivírus:** se o ClamAV não responde, o arquivo **não** entra.
- **Documento emitido não muda:** com `pdf_file_key` preenchido, `remove()` e a edição são
  bloqueados. O PDF guardado é o que vale; um visual novo de PDF só afeta as próximas emissões.
- **Soft delete, nunca hard delete:** `deleted_at`; o registro fica para trilha.
- **Hash amarrado:** o `file_hash` (SHA-256) e o `document_code` vão para o registry, e o QR
  aponta para o mesmo código.

---

## 3. Requisição autenticada: pipeline e escopo de tenant

Ordem real, de `backend/src/main.ts` (camada Express) e `AppModule.configure()` (camada Nest).

```mermaid
flowchart TD
    REQ([Request via Caddy]) --> PROXY[Proxy confiável autenticado<br/>cabeçalho assinado pelo Caddy]
    PROXY --> EXPRESS[Compression · Helmet com CSP por nonce<br/>cookie-parser · body até 5 MB<br/>bloqueio de prototype pollution<br/>e de body com mais de 32 níveis]
    EXPRESS --> CSRF{CSRF válido?}
    CSRF -- não --> R403[403]
    CSRF -- sim --> CTX[RequestContext · SentryTrace<br/>PaginationClamp]
    CTX --> TENANT[TenantMiddleware<br/>x-company-id → AsyncLocalStorage]
    TENANT --> ADMIN{Rota /admin?}
    ADMIN -- sim --> ALLOW{IP na<br/>ADMIN_IP_ALLOWLIST?}
    ALLOW -- não --> R403
    ALLOW -- sim --> GUARDS
    ADMIN -- não --> GUARDS

    GUARDS[Guards globais<br/>JwtAuth → IpThrottler → Tenant<br/>→ AuthorizationContract<br/>→ TenantRateLimit → UserRateLimit]
    GUARDS --> OK{Token válido, não revogado,<br/>permissão e cota OK?}
    OK -- não --> R4XX[401 · 403 · 429]
    OK -- sim --> INTER[Interceptors<br/>métricas · log · idempotência · timeout<br/>ação de segurança · auditoria de leitura]
    INTER --> PIPE{DTO válido?<br/>ValidationPipe estrita}
    PIPE -- não --> R400[400 · campo fora do DTO<br/>ou tipo trocado]
    PIPE -- sim --> SVC[Service]
    SVC --> RLSSET[SET LOCAL<br/>app.current_company_id]
    RLSSET --> DB[(PostgreSQL<br/>RLS filtra por tenant)]
    DB --> RESP([Response<br/>erros passam pelo AllExceptionsFilter])
```

**Duas camadas independentes de isolamento:** a aplicação filtra por `company_id` **e** o
PostgreSQL aplica RLS via `SET LOCAL app.current_company_id`. Uma falha na aplicação não vaza
dados de outra empresa: o banco ainda barra.

**RLS é fail-closed:** sem contexto de tenant, a query retorna **zero linhas**, não todas. Jobs
e crons entre empresas usam a conexão privilegiada (`DATABASE_ADMIN_URL`, role `sgs_admin`).

**Roles do banco:**

| Role | Uso | Postura |
|---|---|---|
| `sgs_app` | Runtime da API e do worker | Sem superusuário, sem BYPASSRLS, sem escrita no ledger de migrations |
| `sgs_admin` | Conexão privilegiada (jobs entre empresas, LGPD) | Membro de `sgs_rls_bypass` |
| `sgs_migrator` | Migrations e pgBackRest | Superusuário, só no env das migrations e do Postgres |
| `sgs_backup` | Backup lógico do DR | Somente leitura, sem membership em outras roles |
| `sgs_function_owner` | Dono das funções `SECURITY DEFINER` | Criado pela migration 0392 |

---

## 4. Login, MFA e sessão

```mermaid
sequenceDiagram
    autonumber
    participant U as Usuário
    participant FE as Frontend
    participant API as API
    participant R as Redis
    participant DB as PostgreSQL

    FE->>API: GET /auth/csrf
    API-->>FE: token CSRF (cookie + header)
    U->>FE: CPF + senha
    FE->>API: POST /auth/login
    API->>R: limite por IP e por CPF (força bruta)
    API->>DB: find_login_user (hash do CPF) · Argon2id
    alt MFA exigido (ADMIN_GERAL em produção)
        API-->>FE: desafio MFA (token assinado com MFA_JWT_SECRET)
        U->>FE: código TOTP
        FE->>API: POST /auth/login/mfa/verify
        API->>DB: confere TOTP e o último passo usado (anti-replay)
    end
    API->>R: registra a sessão
    API-->>FE: access token (15 min) + refresh em cookie httpOnly (30 dias)
    Note over FE,API: chamadas seguintes: Bearer + x-company-id
    FE->>API: POST /auth/refresh (cookie + CSRF + Origin)
    API->>R: confere a sessão e a revogação
    API-->>FE: novo access token
    FE->>API: POST /auth/logout
    API->>R: revoga a sessão
```

- Senhas em Argon2id via `PasswordService`; nunca bcrypt direto.
- O CPF fica criptografado (AES-256-GCM, `FIELD_ENCRYPTION_KEY`) e o login usa um hash
  (`FIELD_ENCRYPTION_HASH_KEY`). Os segredos TOTP usam `MFA_TOTP_ENCRYPTION_KEY`.
- Ações sensíveis pedem nova confirmação (`/auth/confirm-password`, `/auth/step-up/verify`).

---

## 5. Processamento assíncrono (filas)

```mermaid
flowchart LR
    API[API] -- enfileira --> REDIS[(Redis · BullMQ)]
    REDIS --> WORKER[Worker]

    subgraph FILAS[13 filas]
        direction TB
        Q1[mail → mail-dlq]
        Q2[pdf-generation → pdf-generation-dlq]
        Q3[document-import → document-import-dlq]
        Q4[expiry-notifications]
        Q5[sla-escalation]
        Q6[document-retention]
        Q7[tenant-backup]
        Q8[dashboard-revalidate]
        Q9[business-metrics-refresh]
        Q10[ai-recovery]
    end

    WORKER --- FILAS
    WORKER --> PG[(PostgreSQL)]
    WORKER --> FILES[Storage de arquivos]
    WORKER --> MAIL[Resend / SMTP]
    WORKER -- heartbeat --> REDIS
```

As três **DLQs** (`mail-dlq`, `pdf-generation-dlq`, `document-import-dlq`) recebem o que
estourou o retry: é onde olhar quando "o e-mail não chegou" ou "o PDF não gerou". O Bull Board
fica em `/admin/queues`, com Basic Auth (`BULL_BOARD_PASS`) e a allowlist de IP de admin.

---

## 6. Validação pública por QR

Sem login. É o que um fiscal ou auditor faz em campo apontando a câmera.

```mermaid
sequenceDiagram
    autonumber
    participant P as Pessoa com o QR
    participant FE as /validar/:code
    participant API as API
    participant REG as document_registry
    participant S3 as Storage de arquivos

    P->>FE: escaneia o QR do PDF
    FE->>API: GET /validation/:code?token=HMAC
    API->>API: valida o token HMAC<br/>(assinado, com escopo)
    alt token inválido ou expirado
        API-->>FE: 403
    else token ok
        API->>REG: busca por document_code
        alt não encontrado
            API-->>FE: valid=false
        else encontrado
            REG-->>API: file_hash · status · metadados
            API->>S3: confere o artefato
            API-->>FE: valid=true + dados mínimos
            FE-->>P: documento autêntico<br/>emissor · data · hash
        end
    end
```

O payload público é **mínimo por design** (LGPD): confirma a autenticidade sem expor o conteúdo
do documento nem dados pessoais além do necessário.

---

## 7. Backup e recuperação de desastre

Duas camadas independentes, com credenciais e buckets separados dos arquivos do sistema.

```mermaid
flowchart TB
    subgraph L1[Camada 1 · pgBackRest na VPS]
        PG[(PostgreSQL 17)] -- WAL contínuo --> REPO1[repo1 · diário<br/>30 backups completos]
        PG -- backup mensal --> REPO2[repo2 · mensal<br/>12 backups completos]
        REPO1 --> DRILL[restore-drill.sh<br/>restaura em volume vazio<br/>e confere]
    end

    subgraph L2[Camada 2 · GitHub Actions]
        SCHED([Agendado ou manual]) --> DUMP[Backup em modo manifesto<br/>role sgs_backup · pg_dump TLS]
        DUMP --> PROTECT[Proteção do storage<br/>copia os documentos para a réplica<br/>e grava o manifesto com hashes]
        PROTECT --> REPLICA[(Bucket réplica)]
        MANUAL([Restore manual do owner]) --> RESTORE[PostgreSQL efêmero isolado<br/>recria schema e extensões]
        RESTORE --> SCAN[dr:scan<br/>confere registry e hashes]
    end

    REPO1 -.-> BKP[(Bucket de backups)]
    REPO2 -.-> BKP
```

Runbooks: [`../DR-BACKUP-GITHUB-ACTIONS-RUNBOOK.md`](../DR-BACKUP-GITHUB-ACTIONS-RUNBOOK.md) e
[`../../deploy/README.md`](../../deploy/README.md).

---

## 8. CI/CD e portões de qualidade

```mermaid
flowchart LR
    PR([Pull request]) --> TITLE[Título semântico<br/>labeler]
    PR --> CI

    subgraph CI[ci.yml]
        direction TB
        BE[Backend: lint · tipos<br/>3.700+ testes · build]
        FEJ[Frontend: lint · tipos<br/>testes · build]
        MIG[Schema reconstruído pelas migrations<br/>e integração no PostgreSQL 17]
        E2E[E2E de fluxos críticos]
        BROWSER[Operabilidade no navegador<br/>4 shards]
        DDS[DDS-DOS-001<br/>uploads concorrentes]
        DR[DR: backup e restore<br/>com Postgres e MinIO]
    end

    PR --> SEC[Varredura de segurança<br/>CodeQL · Semgrep · Trivy · npm audit<br/>Gitleaks · TruffleHog no diff e no histórico]
    PR --> DEPLOYV[Validação descartável do deploy<br/>Compose completo · migrations<br/>smoke · backup · restore]
    PR --> REVIEW[Revisão automática<br/>conversas resolvidas]

    CI --> GATE{Required checks<br/>e branch atualizada}
    SEC --> GATE
    REVIEW --> GATE
    GATE --> MERGE([Squash merge na main])
    MERGE --> MAINCI[CI e varreduras<br/>de novo na main]
```

O deploy **não** é automático: depois do merge, a VPS recebe as imagens novas e as migrations
pelo procedimento da seção 9.

---

## 9. Deploy na VPS

```mermaid
flowchart TD
    A([VPS nova · Ubuntu 24.04]) --> B[deploy/bootstrap.sh<br/>usuário deploy · SSH só com chave<br/>UFW só SSH · fail2ban · swap]
    B --> C[Arquivos de ambiente em /etc/sgs/AMBIENTE<br/>0600, fora do Git]
    C --> D[generate-postgres-tls.sh<br/>CA interna + certificado do host postgres]
    D --> E[Imagens imutáveis por digest<br/>API · worker · frontend · postgres]
    E --> F[compose up postgres · redis · clamav]
    F --> G[compose run migrations<br/>cadeia completa em banco novo<br/>checagem de postura das roles]
    G --> H[compose up api · worker · frontend · caddy]
    H --> I[Healthchecks e smoke]
    I --> J[compose --profile ingress<br/>Cloudflare Tunnel aponta para o Caddy]
    J --> K[Backup manual conferido<br/>systemctl enable dos timers<br/>backup diário · full mensal · monitor]
```

Passo a passo, variáveis obrigatórias e limites de memória: [`../../deploy/README.md`](../../deploy/README.md).

---

## Onde aprofundar

| Dúvida | Documento |
|---|---|
| Estados e transições de cada entidade | [`../state-machines.md`](../state-machines.md) |
| Tabelas, colunas e relacionamentos | [`../database-schema.md`](../database-schema.md) · [`./diagrama-banco.md`](./diagrama-banco.md) |
| Endpoints REST e rotas do frontend | [`./rotas-e-endpoints.md`](./rotas-e-endpoints.md) · [`../api-reference.md`](../api-reference.md) |
| Fluxos documentais (PDF, lock, registry, vídeos) | [`./fluxos-documentais.md`](./fluxos-documentais.md) |
| Deploy na VPS | [`../../deploy/README.md`](../../deploy/README.md) |
| Backup e restore | [`../DR-BACKUP-GITHUB-ACTIONS-RUNBOOK.md`](../DR-BACKUP-GITHUB-ACTIONS-RUNBOOK.md) |
| Assistente Sophie | [`../sophie-ai.md`](../sophie-ai.md) |

## Como regerar os SVGs

Os SVGs em `docs/architecture/assets/sgs-fluxo-*.svg` são gerados a partir dos blocos Mermaid
deste arquivo. Depois de editar um diagrama, regere para não deixar imagem e fonte
dessincronizadas.

```bash
# 1. extrair os blocos mermaid deste md para arquivos .mmd
node -e "
const fs=require('fs');
const md=fs.readFileSync('docs/architecture/SGS-FLUXOGRAMA-COMPLETO.md','utf8');
const blocks=[...md.matchAll(/\`\`\`mermaid\n([\s\S]*?)\`\`\`/g)].map(m=>m[1]);
const names=['1-topologia','2-ciclo-documento','3-request-tenant','4-login-mfa','5-filas',
  '6-validacao-qr','7-backup-dr','8-ci-cd','9-deploy'];
blocks.forEach((b,i)=>fs.writeFileSync('/tmp/d'+names[i]+'.mmd',b));
"

# 2. gerar os SVGs com um Chrome já instalado
#    puppeteer-config.json: {"executablePath":"<caminho do chrome>","args":["--no-sandbox"]}
for n in 1-topologia 2-ciclo-documento 3-request-tenant 4-login-mfa 5-filas \
         6-validacao-qr 7-backup-dr 8-ci-cd 9-deploy; do
  PUPPETEER_SKIP_DOWNLOAD=true npx -y @mermaid-js/mermaid-cli@11 \
    -i "/tmp/d$n.mmd" \
    -o "docs/architecture/assets/sgs-fluxo-$n.svg" \
    -p puppeteer-config.json -b white
done
```

## Fontes de verdade

Diagramas conferidos contra o código, não contra documentação anterior:

- `backend/src/main.ts` · `backend/src/app.module.ts` · `backend/src/worker.module.ts`
- `backend/src/infra/config/modules.config.ts`
- `backend/src/modules/auth/auth.controller.ts`
- `backend/src/shared/tenant/` · `shared/guards/` · `shared/middleware/`
- `backend/src/modules/document-registry/`
- Filas: `grep -r "registerQueue" backend/src`
- Deploy: `deploy/compose.yml` · `deploy/postgres/init/` · `deploy/README.md`
- CI: `.github/workflows/`

Correções desta revisão (2026-12-14):

- **Topologia:** saem Vercel, Hostinger/Coolify e Neon; entra a VPS com Docker Compose do
  pacote `deploy/`, com Cloudflare Tunnel, Caddy, PostgreSQL 17 com TLS interno e pgBackRest,
  Redis com ACL e ClamAV.
- **Pipeline da requisição** refeito na ordem real: autenticação do proxy, CSP por nonce,
  bloqueio de prototype pollution, os seis guards globais e os interceptors.
- **Novos diagramas:** login e MFA, backup e DR, CI/CD e deploy.
- **PDF final e uploads:** o PDF oficial é gerado no servidor (HTML + Puppeteer) e gravado com
  SHA-256; o gerador do navegador serve para visualização e download. Anexos, fotos e vídeos
  vão por URL assinada para a quarentena e só são promovidos depois das checagens de tamanho,
  magic bytes, ClamAV e SHA-256.
