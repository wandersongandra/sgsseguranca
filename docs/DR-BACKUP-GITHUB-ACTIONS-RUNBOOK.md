# Runbook do backup DR pelo GitHub Actions

Status: instrução para o owner; não provisiona segredos, não executa workflow e não autoriza acesso à produção. Atualizado em 2026-12-13.

## 1. Limite de prova e bloqueio atual

O workflow [`disaster-recovery-backup.yml`](../.github/workflows/disaster-recovery-backup.yml) aceita `workflow_dispatch`, mas o job só executa na branch `main` e define `DR_ENVIRONMENT_NAME=production`. Executá-lo com os segredos reais acessa o banco e os buckets configurados. Este runbook não autoriza essa execução; primeiro valide a configuração em ambiente sintético e obtenha autorização operacional do owner.

O workflow lê 15 nomes `DR_*` listados abaixo. O preflight verifica apenas se alguns valores não estão vazios; isso não prova conexão, privilégio mínimo, integridade ou restore. `DR_BACKUP_DATABASE_SSL_ALLOW_INSECURE` deve permanecer `false`; o código de conexão rejeita modo inseguro em produção.

Há um bloqueio estrutural antes de considerar o workflow operacional: `dr:backup` grava o ciclo governado e eventos forenses pelo `DisasterRecoveryExecutionService`, que usa `PrivilegedDbService` e exige `DATABASE_ADMIN_URL`. O workflow atual não fornece essa variável. Não coloque uma credencial administrativa em `DR_BACKUP_DATABASE_URL` nem conceda escrita à role de dump para contornar isso. A solução deve separar a role somente leitura do dump da identidade estritamente necessária à trilha operacional, ou ajustar o contrato do serviço em alteração revisada.

O step `Verify backup exists in S3` confere listagem, quantidade e tamanho mínimo. Ele não baixa o objeto, não compara SHA-256 remoto e não restaura o banco. O workflow de backup sozinho não prova restore. O job `Backend E2E DR Restore (Dedicated Postgres)` do CI é sintético e não demonstra que um objeto arquivado real foi restaurado.

## 2. Segredos usados pelo workflow

Cadastre os valores somente no Environment do GitHub aprovado pelo owner, nunca no repositório, workflow, issue, log ou relatório. Os nomes abaixo são os 15 secrets únicos referenciados pelo workflow. Valores não são exibidos nem incluídos neste documento.

| Nome | Conteúdo esperado | Fonte autorizada / restrição |
|---|---|---|
| `DR_BACKUP_DATABASE_URL` | URI PostgreSQL direta para a role dedicada de dump; não usar pooler em modo transacional. | Secret manager do banco após provisionar `sgs_backup` e validar no banco sintético. Não usar URL de `sgs_admin`, `neondb_owner` ou `sgs_app`. |
| `DR_BACKUP_DATABASE_SSL` | Booleano reconhecido pelo parser do backend; `true` no workflow de produção. | Requisito TLS do endpoint PostgreSQL e contrato de `db-ssl.util.ts`. |
| `DR_BACKUP_DATABASE_SSL_ALLOW_INSECURE` | Booleano `false`. | Valor fixo de configuração segura; não copiar configuração insegura de ambiente local. |
| `DR_PLACEHOLDER_JWT_SECRET` | Chave aleatória exclusiva para satisfazer configuração do processo; nunca a chave de autenticação do SGS. | Gerar no ambiente seguro do owner e cadastrar diretamente no secret manager. Não reutilizar segredo de produção. |
| `DR_PLACEHOLDER_JWT_REFRESH_SECRET` | Outra chave aleatória, distinta da anterior e da chave real de refresh. | Gerar separadamente no ambiente seguro do owner e cadastrar diretamente no secret manager. |
| `DR_BACKUP_AWS_ACCESS_KEY_ID` | Identificador da identidade de serviço do bucket primário de backup. | Console/secret manager do provedor de storage primário; identidade exclusiva e restrita ao bucket/prefixo DR. |
| `DR_BACKUP_AWS_SECRET_ACCESS_KEY` | Chave da mesma identidade de serviço. | Emitir/rotacionar pelo provedor de storage primário; permissões mínimas para upload e verificação exigida pelo fluxo. |
| `DR_BACKUP_AWS_BUCKET_NAME` | Nome do bucket primário de backup. | Configuração do bucket aprovado pelo owner; não inferir de fixtures. |
| `DR_BACKUP_AWS_REGION` | Região S3 do bucket primário. | Configuração do bucket/provedor. |
| `DR_BACKUP_AWS_ENDPOINT` | Endpoint S3 compatível; vazio apenas se o provedor usar endpoint AWS padrão. | Console/documentação do provedor aprovado. Não usar endpoint de produção em validação sintética. |
| `DR_STORAGE_REPLICA_BUCKET` | Nome do bucket secundário da réplica. | Configuração do storage secundário aprovado, distinto do bucket primário. |
| `DR_STORAGE_REPLICA_ENDPOINT` | Endpoint S3 do bucket secundário. | Console/documentação do provedor secundário. |
| `DR_STORAGE_REPLICA_ACCESS_KEY_ID` | Identificador da identidade de serviço da réplica. | Emitir no provedor secundário, restrita ao bucket/prefixo necessário. |
| `DR_STORAGE_REPLICA_SECRET_ACCESS_KEY` | Chave da identidade da réplica. | Emitir/rotacionar no provedor secundário; conceder somente operações requeridas pelo fluxo de proteção. |
| `DR_STORAGE_REPLICA_REGION` | Região S3 do bucket secundário. | Configuração do bucket/provedor secundário. |

Variáveis GitHub `DR_BACKUP_RETENTION_DAYS`, `DR_STORAGE_BACKUP_PREFIX`, `DR_STORAGE_REPLICA_FORCE_PATH_STYLE` e `DR_STORAGE_PROTECTION_LIMIT_PER_SOURCE` não são secrets; definir com valores aprovados pelo owner. O workflow não lê `DATABASE_ADMIN_URL`, certificado CA PostgreSQL nem secret para restore. Não inventar novos nomes de secrets sem alteração revisada do workflow.

## 3. Papel PostgreSQL somente leitura

O exemplo abaixo é para provisionamento e ensaio em banco sintético. Não foi executado. Aplicar DDL apenas por uma identidade proprietária/migration, nunca pela própria role de backup.

```sql
CREATE ROLE sgs_backup
  LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOREPLICATION NOBYPASSRLS;

-- No psql, definir a senha interativamente; não colocar valor no SQL, shell ou log.
\password sgs_backup

SELECT format(
  'GRANT CONNECT ON DATABASE %I TO sgs_backup', current_database()
) \gexec
GRANT USAGE ON SCHEMA public TO sgs_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO sgs_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO sgs_backup;
```

`GRANT SELECT` não ignora RLS. Para um dump integral com `pg_dump --enable-row-security`, cada tabela com RLS deve ter uma policy `FOR SELECT` destinada à role de backup. Exemplo por tabela, aplicado pelo owner da tabela em base sintética e revisado para o inventário real:

```sql
CREATE POLICY sgs_backup_read
  ON public.<tabela_com_rls>
  FOR SELECT TO sgs_backup
  USING (true);
```

Essa policy expõe todas as linhas da tabela à role de backup; por isso a credencial é de alta confidencialidade, apesar de não poder escrever. Não conceder `BYPASSRLS`, associação a `sgs_rls_bypass`, propriedade de tabelas, `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `CREATE` ou privilégios de sequência para escrita. Repita o `GRANT SELECT` e a policy apenas nos schemas/tabelas incluídos no inventário autorizado. Toda nova tabela com RLS precisa entrar no inventário e receber a policy de leitura antes do backup seguinte.

Verificações de catálogo para executar sob uma sessão de auditoria no banco sintético:

```sql
SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole,
       rolreplication, rolbypassrls
FROM pg_roles WHERE rolname = 'sgs_backup';

SELECT pg_has_role('sgs_backup', 'sgs_rls_bypass', 'MEMBER') AS is_rls_bypass_member;

SELECT granted.rolname AS granted_role
FROM pg_auth_members membership
JOIN pg_roles granted ON granted.oid = membership.roleid
JOIN pg_roles member ON member.oid = membership.member
WHERE member.rolname = 'sgs_backup';

SELECT n.nspname, c.relname,
       has_table_privilege('sgs_backup', c.oid, 'SELECT') AS can_select,
       has_table_privilege('sgs_backup', c.oid, 'INSERT') AS can_insert,
       has_table_privilege('sgs_backup', c.oid, 'UPDATE') AS can_update,
       has_table_privilege('sgs_backup', c.oid, 'DELETE') AS can_delete,
       has_table_privilege('sgs_backup', c.oid, 'TRUNCATE') AS can_truncate
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p', 'v', 'm')
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
ORDER BY n.nspname, c.relname;
```

Aceite: role sem atributos elevados, sem associação a bypass, `SELECT` apenas no escopo aprovado e todas as colunas `can_insert/update/delete/truncate = false`. Em banco descartável, execute `pg_dump --enable-row-security` e confira a contagem de linhas sintéticas por tenant. O dump só é completo se todas as tabelas RLS previstas tiverem policy de leitura e o manifesto declarar sucesso. Não use a role de backup para as gravações de `disaster_recovery_executions`/trilha forense.

## 4. Disparo manual pelo owner

Somente depois de resolver o bloqueio `DATABASE_ADMIN_URL`, cadastrar/configurar secrets pelo canal aprovado e validar permissões em infraestrutura sintética:

1. GitHub → **Actions** → **Disaster Recovery Backup** → **Run workflow**.
2. Selecionar `main` somente para uma execução operacional explicitamente aprovada pelo owner. O job tem `if: github.ref == 'refs/heads/main'` e usa rótulo `production`; não disparar enquanto a intenção for apenas teste.
3. Abrir o run e confirmar o SHA executado. Não baixar artefatos com dados reais para a estação local.
4. No log de `Run governed backup`, conferir o resumo JSON sanitizado com `status=success`, `backupName`, `sizeBytes` e `uploaded=true`, sem copiar o log inteiro. Esse step não publica o manifesto como artefato do GitHub; o manifesto permanece no runner efêmero e não fica disponível para auditoria posterior.
5. Exigir os steps de replicação secundária e `Verify backup exists in S3` verdes. O resumo do job contém somente preflight e a quantidade/tamanho dos objetos listados no prefixo do dia. A verificação não compara o SHA-256 do objeto remoto com o manifesto e pode encontrar um objeto do mesmo dia sem provar que é o artefato desta execução.

Qualquer segredo vazio, erro ou step ignorado é `FAIL`/`BLOCKED`, nunca aprovação por inferência. O preflight atual não valida todos os 15 nomes e não testa permissões. Com o contrato atual, resumo verde prova apenas que os comandos terminaram e que objetos acima do tamanho mínimo foram listados; não é suficiente para declarar integridade durável do backup comprovada. Para fechar esse gate, o workflow precisa publicar um resumo sanitizado com SHA-256 do dump, tamanho, status de upload e verificação remota do mesmo objeto por checksum, sem expor bucket/path sensível nem dados.

## 5. Critério separado para restore comprovado

Restore só é comprovado quando um workflow descartável independente:

1. baixa o artefato exato do backup e valida checksum contra manifesto confiável;
2. restaura em um PostgreSQL efêmero isolado, sem endereço ou credencial de produção;
3. executa `pg_restore` e as verificações pós-restore/`dr:scan` esperadas;
4. compara contagens e invariantes sintéticos conhecidos e publica resumo sem dados, URLs ou secrets;
5. destrói o banco efêmero ao final e registra SHA do backup, SHA do workflow e resultado terminal.

O workflow de backup atual não faz esses passos e não existe workflow dedicado de restore remoto entre os workflows versionados observados nesta branch. Portanto, um backup verde não comprova restore; **restore permanece NÃO COMPROVADO** até existir e passar essa validação isolada. Não restaurar backup com dados reais neste fluxo autorizado a usar somente dados sintéticos.
