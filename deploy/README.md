# Pacote de infraestrutura SGS: producao e staging

Status: proposta Phase G em branch draft. Nada deste pacote foi aplicado em VPS, staging ou producao. O Docker Engine nao esta instalado nesta estacao, entao os builds e a integracao aguardam o workflow de validacao.

## Arquitetura e limites

- Hostinger KVM 4 em Sao Paulo para producao e KVM 2 para staging; a compra e configuracao continuam sendo etapas manuais do proprietario.
- Cloudflare Tunnel conecta somente a Caddy na rede interna. Nenhum container publica porta no host; UFW libera apenas SSH.
- Frontend Next standalone, API, worker, PostgreSQL 17, Redis 7, ClamAV e pgBackRest ficam no mesmo Compose; migrations sao um comando de deploy separado.
- Storage de arquivos e backup usam buckets e credenciais diferentes. O provedor de destino ainda precisa ser escolhido.
- Imagens de runtime devem ser imutaveis por digest. O workflow construi imagens apenas no runner efemero e nao executa push para registry.
- Limites configurados totalizam 13.696 MiB em producao incluindo o redis-cache e a migration one-shot, e 6.624 MiB em staging incluindo o redis-cache e a migration one-shot. Sao limites de container, nao medicao de RSS. Nao execute restore enquanto os processos do app estiverem ativos.
- Caddy aplica 76 MiB a uploads de video, 51 MiB a PDF, 21 MiB a uploads medios e 11 MiB ao restante. A rota maior preserva o contrato atual de video e inclui margem de multipart.
- O sistema armazena e processa datas em UTC (`TZ=UTC` nos processos e `timezone=UTC` no PostgreSQL). A interface e os relatorios devem apresentar o horario do Brasil (`America/Sao_Paulo`) por conversao explicita; nao use o fuso do host como fonte de verdade.

O PostgreSQL registra consultas com duracao igual ou superior a 500 ms, esperas de lock e deadlocks, com `pg_stat_statements` carregado. Depois da cadeia de migrations, o job one-shot recria a extensao removida pela migration 0199, concede leitura a `sgs_admin` e confirma que `sgs_app` nao consegue ler as relacoes de observabilidade. `log_parameter_max_length=0` evita que valores de parametros pessoais sejam gravados no log. O monitor do host exige `BACKUP_ALERT_WEBHOOK_URL` no arquivo privado de alertas e falha quando o canal nao responde; o canal definitivo (e-mail, Telegram ou WhatsApp) ainda precisa ser escolhido pelo responsavel antes do staging.

## Preparacao do host

Use uma VPS nova com Ubuntu 24.04. A inicializacao deve ser revisada pelo proprietario e executada como root no host correto; este pacote nao executou esses comandos.

    sudo bash deploy/bootstrap.sh

O bootstrap configura usuario deploy com chave SSH, bloqueia login root e senha, limita UFW a SSH, aplica atualizacoes automaticas, fail2ban, horario do host America/Sao_Paulo, NTP, swap de 4 GiB e limites de log do Docker. Esse horario e apenas do host para operacao humana; os containers e o PostgreSQL continuam em UTC. Reiniciar o daemon Docker fica deliberadamente para uma etapa manual depois da revisao do arquivo de configuracao. Associar deploy ao grupo docker equivale a conceder controle de root.

Apos instalar o codigo em /opt/sgs, manter compose.env e arquivos de ambiente fora do checkout, por exemplo em /etc/sgs/production e /etc/sgs/staging. Copiar somente os nomes dos modelos correspondentes e preencher os valores num gestor seguro. Os arquivos reais devem ter dono root/deploy apropriado e permissao 0600. Nunca colocar um .env real no Git.

    install -d -m 0750 /etc/sgs/production /etc/sgs/staging
    install -m 0600 deploy/.env.production.example /etc/sgs/production/compose.env

O arquivo `deploy/.env.example` é um catálogo names-only: suas atribuições ficam vazias de propósito e não é um arquivo executável. Os overlays de produção e staging mantêm valores seguros para topologia/capacidade, mas deixam vazios os segredos, textos legais e dados específicos do provedor. Preencha esses vazios somente nos arquivos privados com as fontes indicadas no contrato abaixo; os marcadores `REPLACE_WITH_*` de imagem/SHA também precisam ser trocados por digests reais antes do deploy.

## Contrato de variaveis do Compose

`deploy/.env.example` e os overlays de produção/staging são contratos legíveis e completos. O arquivo genérico é explicitamente names-only; nos overlays, o contrato permite vazios somente para a lista explícita validada por `check-deploy-env-contract.cjs`. Segredos devem ser gerados ou obtidos no gestor de segredos/provedor correspondente; limites, endereços e imagens devem vir do plano de capacidade, DNS/rede aprovada e workflow de CI.

| Grupo                                   | Variaveis                                                                                                                                                                                                                                    | Onde obter/preencher                                                                                             | Segredo?                               |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Topologia publica e rede interna        | `APP_DOMAIN`, `API_DOMAIN`, `APP_ORIGIN`, `API_ORIGIN`, `PUBLIC_SCHEME`, `APP_NETWORK_SUBNET`, `CADDY_APP_IP`, `API_APP_IP`, `FRONTEND_APP_IP`, `WORKER_APP_IP`, `TRUSTED_FORWARDED_HOP_CIDRS`                                               | DNS aprovado e plano de enderecamento da VPS/Compose                                                             | Nao                                    |
| Identidade e caminhos do Compose        | `COMPOSE_PROJECT_NAME`, `SGS_ENVIRONMENT`, `API_ENV_FILE`, `WORKER_ENV_FILE`, `FRONTEND_ENV_FILE`, `POSTGRES_ENV_FILE`, `REDIS_ENV_FILE`, `MIGRATIONS_ENV_FILE`, `POSTGRES_TLS_DIR`, `CLOUDFLARE_TUNNEL_TOKEN_FILE`                          | Operador cria os caminhos protegidos em `/etc/sgs`; o arquivo de token vem do Tunnel autorizado                  | Caminho nao; conteudo dos arquivos sim |
| Imagens                                 | `API_IMAGE`, `WORKER_IMAGE`, `FRONTEND_IMAGE`, `POSTGRES_IMAGE`, `CADDY_IMAGE`, `CLAMAV_IMAGE`, `CLOUDFLARED_IMAGE`, `REDIS_IMAGE`                                                                                                           | Digest imutavel produzido/revisado pelo CI e pelo fornecedor da imagem                                           | Nao                                    |
| API, worker e migration: capacidade     | `API_CPUS`, `API_MEMORY_LIMIT`, `API_NODE_HEAP_MB`, `API_UV_THREADPOOL_SIZE`, `WORKER_CPUS`, `WORKER_MEMORY_LIMIT`, `WORKER_NODE_HEAP_MB`, `WORKER_UV_THREADPOOL_SIZE`, `MIGRATION_CPUS`, `MIGRATION_MEMORY_LIMIT`, `MIGRATION_NODE_HEAP_MB` | Plano de capacidade da VPS e limites definidos no Compose                                                        | Nao                                    |
| Frontend, proxy e antivírus: capacidade | `FRONTEND_CPUS`, `FRONTEND_MEMORY_LIMIT`, `CADDY_CPUS`, `CADDY_MEMORY_LIMIT`, `CLAMAV_CPUS`, `CLAMAV_MEMORY_LIMIT`, `CLOUDFLARED_CPUS`, `CLOUDFLARED_MEMORY_LIMIT`                                                                           | Plano de capacidade da VPS; revisar junto com os limites de upload                                               | Nao                                    |
| PostgreSQL: capacidade                  | `POSTGRES_CPUS`, `POSTGRES_MEMORY_LIMIT`, `POSTGRES_MAX_CONNECTIONS`, `POSTGRES_SHARED_BUFFERS`, `POSTGRES_WORK_MEM`, `POSTGRES_MAINTENANCE_WORK_MEM`, `POSTGRES_EFFECTIVE_CACHE_SIZE`, `POSTGRES_MAX_WAL_SIZE`                              | Plano de capacidade e revisão do responsável por banco                                                           | Nao                                    |
| Redis e restore: capacidade             | `REDIS_CPUS`, `REDIS_MEMORY_LIMIT`, `REDIS_MAXMEMORY`, `RESTORE_CPUS`, `RESTORE_MEMORY_LIMIT`, `RESTORE_VERIFY_CPUS`, `RESTORE_VERIFY_MEMORY_LIMIT`                                                                                          | Plano de capacidade; restore usa volume isolado                                                                  | Nao                                    |
| Identidade de banco e backup            | `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_MIGRATOR_USER`, `DATABASE_USER`, `DATABASE_ADMIN_USER`, `PGBACKREST_STANZA`, `BACKUP_BUCKET`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_PORT`, `BACKUP_S3_VERIFY_TLS`, `BACKUP_S3_REGION`                   | Contrato fixo do pacote; bucket, endpoint e regiao sao fornecidos pelo provedor de backup                        | Nao                                    |
| Credenciais de banco e migration        | `POSTGRES_BOOTSTRAP_PASSWORD`, `POSTGRES_MIGRATOR_PASSWORD`, `DATABASE_PASSWORD`, `DATABASE_ADMIN_PASSWORD`, `DATABASE_MIGRATION_URL`                                                                                                        | Gerar no gestor de segredos; a URL de migration usa o endpoint interno e a credencial do `sgs_migrator`          | Sim                                    |
| Credenciais de backup                   | `BACKUP_ACCESS_KEY_ID`, `BACKUP_SECRET_ACCESS_KEY`, `BACKUP_CIPHER_PASSPHRASE`                                                                                                                                                               | Criar credencial dedicada e passphrase no provedor/gestor de segredos; nunca reutilizar a credencial de arquivos | Sim                                    |
| Redis e proxy                           | `REDIS_USERNAME`, `REDIS_PASSWORD`, `TRUSTED_PROXY_AUTH_SECRET`                                                                                                                                                                              | Username fixo do ACL; senha e segredo de autenticação devem ser gerados no gestor de segredos                    | Username nao; os demais sim            |

O overlay `deploy/compose.ci.yml` acrescenta somente dados descartaveis do runner: `FIELD_ENCRYPTION_KEY`, `FIELD_ENCRYPTION_HASH_KEY`, `LOADTEST_ADMIN_CPF`, `LOADTEST_ADMIN_PASSWORD`, `LOADTEST_COLLABORATOR_CPF`, `LOADTEST_COLLABORATOR_PASSWORD`, `LOADTEST_COMPANY_ID`, `LOADTEST_COMPANY_TWO_ADMIN_CPF`, `LOADTEST_COMPANY_TWO_ADMIN_PASSWORD`, `LOADTEST_SITE_ID`, `LOADTEST_USER_ID`, `RELEASE_BUILD_ID`, `S3_CI_BOOTSTRAP_BACKUP_ACCESS_KEY`, `S3_CI_BOOTSTRAP_BACKUP_SECRET_KEY`, `S3_CI_BOOTSTRAP_FILES_ACCESS_KEY` e `S3_CI_BOOTSTRAP_FILES_SECRET_KEY`. O workflow gera esses valores de forma sintetica; eles nao devem ser copiados para staging/producao.

## TLS do PostgreSQL, roles e variaveis obrigatorias

API, worker e migrations rodam com NODE_ENV=production, e o codigo exige TLS verificado no banco. Gere uma vez, por ambiente, a CA interna e o certificado do host `postgres`, num diretorio vazio:

    sudo bash deploy/scripts/generate-postgres-tls.sh /etc/sgs/production/postgres-tls

Aponte POSTGRES_TLS_DIR para esse diretorio no compose.env. O PostgreSQL recebe o certificado e a chave; API, worker e migrations recebem apenas o ca.crt, via NODE_EXTRA_CA_CERTS. A chave da CA e descartada: para renovar (validade de 10 anos), gere de novo em outro diretorio vazio, aponte POSTGRES_TLS_DIR para ele e reinicie postgres, api e worker.

O sgs_migrator e superusuario, como no CI, unico caminho em que as migrations rodam do zero: as migrations de hardening criam e ajustam roles (0346, 0392, 0428, 0432) e movem dados em tabelas com RLS forcada. A senha dele fica so no env das migrations e no env do PostgreSQL, para o pgBackRest. Em banco novo, o runner aplica a cadeia completa de migrations; o adiamento obrigatorio de producao vale apenas para a linhagem legada que nasceu sem a 0086. Redis fica so na rede interna do Compose, com ACL, e por isso API e worker usam REDIS_ALLOW_INSECURE_INTERNAL=true.

O Redis principal usa noeviction e AOF para sessoes, rate limit, idempotencia, locks, quotas, heartbeat e filas; o redis-cache e separado, usa allkeys-lru, sem AOF, e sua indisponibilidade e tratada como miss enquanto o cliente real tenta reconectar. Nao ha fallback em memoria em producao. REDIS_COMMAND_TIMEOUT_MS limita comandos Redis comuns; BullMQ permanece sem timeout de comando para nao interromper jobs longos.

Alem dos segredos dos modelos, os arquivos privados precisam de:

- API: SECURITY_AUDIT_HMAC_KEY, BULL_BOARD_PASS, TENANT_BACKUP_ENCRYPTION_KEY, ADMIN_IP_ALLOWLIST (IP de onde o owner acessa /admin) e WORKER_HEARTBEAT_ENABLED=true.
- Worker: os mesmos SECURITY_AUDIT_HMAC_KEY e TENANT_BACKUP_ENCRYPTION_KEY da API e WORKER_HEARTBEAT_ENABLED=true; sem o heartbeat o worker nunca fica pronto.
- Migrations: FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED=true, junto com as chaves FIELD_ENCRYPTION_*.

## Build e primeiro deploy

Imagens de API, worker, frontend e PostgreSQL precisam ser construidas em CI e publicadas somente depois de o repositorio deixar de ser publico e o proprietario autorizar a publicacao. Registre o digest imutavel de cada imagem no arquivo compose.env. Este pacote nao publicou imagens.

## Validacao descartavel no GitHub Actions

O workflow nao obrigatorio `.github/workflows/deploy-validation.yml` monta a stack com secrets gerados no runner, PostgreSQL e Redis locais, ClamAV e S3Mock. Ele roda migrations, semeia somente o tenant sintetico de load-test, autentica com bootstrap MFA, cria uma APR, gera o PDF, faz o PUT pela URL assinada sem alteracao da URL e valida o SHA-256 na promocao do arquivo. Tambem executa backup e restore em volume vazio usando o S3Mock.

O workflow nao usa secrets do repositorio, nao publica imagens, nao inicia Cloudflare Tunnel e remove apenas o projeto Compose e o diretorio exclusivo sob `RUNNER_TEMP`. O overlay de CI isola as redes Docker do host; os checks verificam bindings publicados e tentam conexao a partir do host para cada IP de PostgreSQL e Redis. Todo esse caminho permanece `NOT VERIFIED` ate o workflow concluir com sucesso no GitHub Actions.

Validar interpolacao sem iniciar containers:

    docker compose --env-file /etc/sgs/production/compose.env -f deploy/compose.yml config --quiet

Antes do primeiro comando, conferir o compose.env preenchido. A verificacao recusa segredo vazio e qualquer `REPLACE_WITH` ou digest zerado esquecido, sem mostrar os valores. Nao siga enquanto ela recusar. O host nao tem Node, por isso ela roda num container sem rede, com a mesma imagem base da API:

    docker run --rm --network none -v /etc/sgs/production/compose.env:/compose.env:ro -v /opt/sgs/deploy/scripts/check-secrets.cjs:/check-secrets.cjs:ro node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb node /check-secrets.cjs --compose-env-file /compose.env

Executar migrations como etapa isolada, com credencial sgs_migrator. A API e o worker nao executam migration no boot.

    docker compose --env-file /etc/sgs/production/compose.env --profile migration -f deploy/compose.yml run --rm migrations

Depois da migration aprovada, iniciar os servicos do pacote. O secret preflight bloqueia ausencia, fraqueza ou igualdade dos secrets JWT, refresh e MFA; nao contorne uma falha de preflight. O perfil `ingress` inclui o cloudflared, a unica entrada externa da stack: sem ele os servicos sobem saudaveis, mas a aplicacao fica inacessivel de fora.

    docker compose --env-file /etc/sgs/production/compose.env --profile ingress -f deploy/compose.yml up -d

Valide /health/public externamente pelo monitor autorizado e /health/ready antes de liberar trafego. O endpoint /ready do cloudflared usa metricas internas na porta 20241; a imagem distroless nao tem um healthcheck shell/wget confiavel configurado neste compose, entao monitore-o de fora da rede privada. Nunca publique essa porta na internet.

## Ativar backups e monitoramento

O bootstrap instala os timers de backup e de monitoramento, mas nao os ativa: eles dependem de /etc/sgs/production/backup-alert.env e da stack ja migrada. Com a stack saudavel e esse arquivo preenchido, rode um backup manual, confira o resultado e so entao ative os tres timers.

    sudo systemctl start sgs-backup-daily.service
    sudo journalctl -u sgs-backup-daily.service --no-pager -n 50
    sudo systemctl enable --now sgs-backup-daily.timer sgs-backup-monthly.timer sgs-monitor.timer
    systemctl list-timers 'sgs-*'

Sem esse passo nao ha backup diario, full mensal nem o monitor que alerta backup ausente.

## Atualizacao e rollback

Para atualizar, registre um novo conjunto de digests, revise notas de migracao, rode o mesmo gate de CI do candidato, aplique migration one-shot e entao troque as imagens. Rollback de aplicacao significa restaurar os digests anteriores e reiniciar os servicos; nao reverta migrations automaticamente. Se uma migration nao for compativel com a imagem anterior, siga um plano corretivo testado, nao um downgrade improvisado.

    docker compose --env-file /etc/sgs/production/compose.env --profile ingress -f deploy/compose.yml pull
    docker compose --env-file /etc/sgs/production/compose.env --profile ingress -f deploy/compose.yml up -d

Registre o SHA de origem, os digests ativos e resultado dos health checks. Esses comandos sao documentacao, nao foram executados.

## Backup e restore

pgBackRest grava backups cifrados no bucket de backup usando credenciais distintas das de arquivos. O plano define backup full diario, WAL continuo com PITR de 30 dias e full mensal com retencao de 12 ciclos. Os timers systemd usam repo 1 diariamente e repo 2 mensalmente. Confirme no provedor a politica de lifecycle e que o usuario de arquivos nao consegue escrever no bucket de backup.

O backup semanal do Hostinger nao substitui WAL continuo nem teste de restore. O primeiro restore deve ocorrer apenas em staging, em volume vazio. O script recusa ambiente diferente de staging e exige a confirmacao literal prevista no proprio script.

    sudo SGS_COMPOSE_ENV_FILE=/etc/sgs/staging/compose.env SGS_COMPOSE_FILE=/opt/sgs/deploy/compose.yml SGS_PROJECT_ROOT=/opt/sgs RESTORE_CONFIRMATION=RESTORE_TO_EMPTY_VALIDATION_VOLUME bash /opt/sgs/deploy/scripts/restore-drill.sh

A duracao real do restore ainda nao foi medida porque Docker nao existe nesta estacao; o workflow disposable deve registrar o tempo de restore sem imprimir configuracao. Registre a duracao do primeiro restore staging antes de fechar o runbook operacional. O monitor do host alerta falha de backup, disco acima de 80%, loops de restart e taxa de 5xx; o endpoint de alerta e configurado apenas em arquivo privado.

## Migracao do storage atual

Nenhuma copia de objeto foi feita. Confirme primeiro se a origem real e Cloudflare R2 ou Backblaze B2 e qual bucket/conta deve permanecer ativo. Teste o procedimento em staging com dados sinteticos, endpoint e credenciais exclusivos.

1. Ative bucket de destino e credencial dedicada para arquivos; mantenha outra credencial e outro bucket para backup.
2. Gere manifesto de objetos no lado de origem com chave, tamanho e SHA-256 do conteudo. Copie sem sobrescrever silenciosamente objetos diferentes.
3. Calcule manifesto equivalente no destino e compare conjunto de chaves, tamanhos, SHA-256, content-type e metadados necessarios. Nao use ETag multipart como prova de checksum.
4. Verifique download por tenant, ACL e URLs assinadas novas usando apenas staging sintetico.
5. Em janela aprovada, suspenda novos uploads, execute a ultima sincronizacao e compare manifestos. Troque a configuracao do backend somente apos o gate; mantenha a origem read-only durante a janela de rollback.
6. Retire a origem apenas depois da confirmacao de integridade, retencao e autorizacao do proprietario.

## Vercel e DNS

O frontend passa a rodar na VPS e usa BACKEND_PROXY_URL apontando para o servico interno api. Vercel so pode ser desligado no go-live, depois de frontend, autenticacao, tenant switch, upload, PDF e rollback verificados em staging. DNS e Tunnel so mudam depois da compra das VPS, criacao da zona/rotas e autorizacao do proprietario. Preview da Vercel nao deve ser reabilitado por este pacote.

## Ordem manual antes do primeiro deploy

1. Comprar e validar duas VPS KVM na regiao aprovada; revisar acesso SSH, firewall, discos e limites.
2. Criar o Tunnel da Cloudflare e token least-privilege para o ambiente; confirmar dominio, hostname e origem interna Caddy.
3. Escolher provedor S3 em regiao brasileira, criar bucket de arquivos e bucket de backups, credenciais distintas, lifecycle e criptografia.
4. Configurar DNS/Tunnel sem expor portas 80/443 ou banco/Redis; validar rota de staging.
5. Gerar todos os secrets fortes, unicos e privados; preencher arquivos separados e validar permissoes sem os imprimir. Guardar uma copia do `VALIDATION_TOKEN_SECRET` fora da VPS: ele continua necessario para validar QR codes ja impressos (JWTs legados) e para os convites de assinatura de DDS (`/assinar/dds/:token`), e uma chave nova invalida esses QR legados e convites em aberto.
6. Construir imagens em workflow autorizado, revisar SBOM/scans e registrar digests; nunca publicar enquanto o repositorio estiver publico.
7. Fazer deploy apenas em staging com dados sinteticos; rodar migrations separadas, smoke de login/MFA, tenant switch, APR/PDF, assinatura DDS e limites de upload.
8. Executar backup, restore e reconciliacao por checksum em staging, registrar tempos e confirmar alertas.
9. Aprovar cutover, rotacao/invalidaçao de sessoes, retirada de Vercel e migracao de storage separadamente; nenhum item e aprovado por este documento.
