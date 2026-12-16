# Runbook de backup e restore DR no GitHub Actions

Este runbook descreve o fluxo de disaster recovery executado pelo owner. O fluxo manifest usa uma conexão PostgreSQL somente leitura com `sgs_backup`; não inicializa o módulo Nest no backup, não grava em `disaster_recovery_executions` e não habilita `app.is_super_admin`. O backup e a proteção do storage escrevem apenas objetos e manifestos no storage S3 compatível primário e na réplica B2.

Os workflows de produção não foram executados durante a implementação. Os testes de CI usam PostgreSQL, objetos e credenciais sintéticos em serviços efêmeros do runner. CI verde comprova somente esse cenário sintético.

## 1. Segredos do repositório

Cadastre os nomes abaixo em **Settings → Secrets and variables → Actions → Repository secrets**. O workflow não referencia um GitHub Environment. Não inclua URLs, senhas, chaves ou valores reais em issues, comentários, logs ou arquivos do repositório.

| Secret | Conteúdo esperado | Origem |
|---|---|---|
| `DR_BACKUP_DATABASE_URL` | URL PostgreSQL da role `sgs_backup`; username obrigatório `sgs_backup`, TLS obrigatório | Neon, depois de ativar LOGIN e definir a senha da role |
| `DR_BACKUP_DATABASE_SSL` | `true` para TLS | Configuração TLS do Neon |
| `DR_BACKUP_DATABASE_SSL_ALLOW_INSECURE` | `false`; não desabilitar verificação TLS | Definição operacional do owner |
| `DR_PLACEHOLDER_JWT_SECRET` | Valor aleatório de placeholder com pelo menos 64 caracteres para inicialização do contexto de proteção de storage; não reutilizar segredo JWT da aplicação | Gerenciador de segredos aprovado pelo owner |
| `DR_PLACEHOLDER_JWT_REFRESH_SECRET` | Placeholder independente com pelo menos 64 caracteres; não reutilizar segredo JWT da aplicação | Gerenciador de segredos aprovado pelo owner |
| `DR_BACKUP_AWS_ACCESS_KEY_ID` | Identificador da chave do bucket primário no B2, com `listFiles`, `readFiles` e `writeFiles` no bucket inteiro e sem `deleteFiles`. Não restrinja ao prefixo de DR: a proteção de storage lê os documentos originais, fora desse prefixo | Backblaze B2, Application Key do primário |
| `DR_BACKUP_AWS_SECRET_ACCESS_KEY` | Chave correspondente do primário, sem permissão administrativa | Backblaze B2 |
| `DR_BACKUP_AWS_BUCKET_NAME` | Nome do bucket primário já provisionado no B2 | Backblaze B2 |
| `DR_BACKUP_AWS_REGION` | Região do bucket primário | Backblaze B2 |
| `DR_BACKUP_AWS_ENDPOINT` | Endpoint S3 HTTPS obrigatório do primário | Backblaze B2 |
| `DR_STORAGE_REPLICA_ACCESS_KEY_ID` | Identificador independente para a réplica B2, restrito ao bucket/prefixo DR | Backblaze B2, credencial S3 da réplica |
| `DR_STORAGE_REPLICA_SECRET_ACCESS_KEY` | Segredo correspondente da credencial da réplica | Backblaze B2 |
| `DR_STORAGE_REPLICA_BUCKET` | Nome do bucket de réplica B2 | Backblaze B2 |
| `DR_STORAGE_REPLICA_REGION` | Região S3 da réplica | Backblaze B2 |
| `DR_STORAGE_REPLICA_ENDPOINT` | Endpoint S3 HTTPS da réplica B2 | Backblaze B2 |

As variáveis `DR_BACKUP_RETENTION_DAYS`, `DR_STORAGE_BACKUP_PREFIX`, `DR_STORAGE_REPLICA_FORCE_PATH_STYLE` e `DR_STORAGE_PROTECTION_LIMIT_PER_SOURCE` ficam em **Actions variables**, não em secrets. Não use o mesmo bucket ou as mesmas credenciais no primário e na réplica.

O backup agendado (diário, 04:00 UTC) só roda quando a Actions variable `DR_BACKUP_ENABLED` vale `true`. Cadastre-a depois que os secrets estiverem completos e o primeiro backup manual (seção 4) terminar verde; antes disso a execução agendada aparece como *skipped*.

## 2. Criar e habilitar `sgs_backup` no Neon

A migration `1709000000432-create-sgs-backup-read-role` cria `sgs_backup` como `NOLOGIN`, sem senha, sem associação a outros papéis, sem `BYPASSRLS` e sem privilégios de escrita. Ela concede `SELECT` e cria uma policy explícita `FOR SELECT TO sgs_backup USING (true)` para cada tabela que já tenha RLS ativo. O gate do CI reprova qualquer tabela RLS sem essa policy; o preflight de cada backup repete a verificação antes de chamar `pg_dump`.

Depois da migration 0432 estar aplicada no banco que será protegido:

1. No **Neon SQL Editor**, confirme o papel e habilite somente o login:

   ```sql
   SELECT rolname, rolcanlogin, rolinherit, rolsuper, rolcreatedb,
          rolcreaterole, rolreplication, rolbypassrls
   FROM pg_catalog.pg_roles
   WHERE rolname = 'sgs_backup';

   ALTER ROLE sgs_backup LOGIN;
   ```

2. Defina a senha da role no painel seguro de gerenciamento de roles do Neon. Não cole a senha em SQL Editor, shell, ticket, chat ou log: histórico do editor e histórico de comandos não são locais de armazenamento de credenciais.
3. Monte `DR_BACKUP_DATABASE_URL` com essa role e `sslmode=require`; cadastre-o nos Repository secrets. O `pg_dump` do backup valida o certificado do banco (`verify-full`) com os CAs do sistema do runner (`sslrootcert=system`), que já cobrem o Neon; não é preciso cadastrar CA.
4. Confirme que a role não tem atributos elevados, associação a papéis e escrita:

   ```sql
   SELECT r.rolcanlogin, r.rolinherit, r.rolsuper, r.rolcreatedb,
          r.rolcreaterole, r.rolreplication, r.rolbypassrls,
          has_database_privilege('sgs_backup', current_database(), 'CREATE') AS can_create_schemas,
          EXISTS (
            SELECT 1 FROM pg_catalog.pg_auth_members m
            WHERE m.roleid = r.oid OR m.member = r.oid
          ) AS has_membership
   FROM pg_catalog.pg_roles r
   WHERE r.rolname = 'sgs_backup';

   SELECT format('%I.%I', n.nspname, c.relname) AS table_name
   FROM pg_catalog.pg_class c
   JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
     AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
     AND (
       NOT has_table_privilege('sgs_backup', c.oid, 'SELECT') OR
       NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_policy p
         WHERE p.polrelid = c.oid AND p.polcmd = 'r'
           AND p.polpermissive
           AND (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'sgs_backup') = ANY(p.polroles)
           AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = 'true'
       )
       OR EXISTS (
         SELECT 1 FROM pg_catalog.pg_policy p
         WHERE p.polrelid = c.oid AND NOT p.polpermissive
           AND p.polcmd IN ('r', '*')
           AND (0 = ANY(p.polroles) OR
                (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'sgs_backup') = ANY(p.polroles))
           AND COALESCE(pg_catalog.pg_get_expr(p.polqual, p.polrelid), 'true') <> 'true'
       )
     )
   ORDER BY n.nspname, c.relname;

   SELECT format('%I.%I', n.nspname, c.relname) AS table_name
   FROM pg_catalog.pg_class c
   JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
     AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
     AND (has_table_privilege('sgs_backup', c.oid, 'INSERT')
       OR has_table_privilege('sgs_backup', c.oid, 'UPDATE')
       OR has_table_privilege('sgs_backup', c.oid, 'DELETE')
       OR has_table_privilege('sgs_backup', c.oid, 'TRUNCATE')
       OR has_table_privilege('sgs_backup', c.oid, 'REFERENCES')
       OR has_table_privilege('sgs_backup', c.oid, 'TRIGGER'))
   ORDER BY n.nspname, c.relname;

   SELECT n.nspname AS schema_name
   FROM pg_catalog.pg_namespace n
   WHERE n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
     AND has_schema_privilege('sgs_backup', n.oid, 'CREATE')
   UNION ALL
   SELECT format('%I.%I', n.nspname, c.relname)
   FROM pg_catalog.pg_class c
   JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind = 'S'
     AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
     AND (has_sequence_privilege('sgs_backup', c.oid, 'USAGE')
       OR has_sequence_privilege('sgs_backup', c.oid, 'UPDATE'));
   ```

   As duas consultas de objetos graváveis devem retornar zero linhas; a consulta de atributos deve mostrar `rolcanlogin=true`, `can_create_schemas=false`, todos os atributos elevados e `has_membership=false`. Se faltar policy, aplique a migration corretiva revisada como owner de cada tabela; não conceda `BYPASSRLS` e não altere a policy para liberar outra role.
5. Em uma base descartável, valide que uma tentativa de escrita como `sgs_backup` falha por falta de privilégio. Não faça esse teste com dados reais nem contorne o erro.

O `pg_dump` usa `--enable-row-security` em SQL texto com `INSERT` (`--inserts`): a opção de RLS é ignorada para arquivos de formato archive/custom. O restore executa esse SQL com `psql --single-transaction` no banco efêmero. Uma policy ausente, política restritiva que filtre linhas, privilégio de escrita, associação a outro papel, função `SECURITY DEFINER` executável ou role fora do escopo bloqueia o backup antes do dump. A proteção do storage valida a mesma role/TLS antes de iniciar o contexto Nest em modo `test`; esse contexto não recebe URLs administrativas, e a role não consegue gravar trilha no banco. Nenhum fallback usa `DATABASE_ADMIN_URL`, `PrivilegedDbService` ou flag de superadmin. Consulte [`pg_dump` do PostgreSQL 17](https://www.postgresql.org/docs/17/app-pgdump.html#PG-DUMP-OPTIONS-ENABLE-ROW-SECURITY) para a limitação de formato.

## 3. Storage primário e réplica B2

Use buckets previamente criados e credenciais independentes. A credencial primária precisa ler os documentos originais do bucket inteiro, porque a proteção de storage os copia para a réplica, e gravar e ler o prefixo DR, onde ficam o dump e os manifestos. O B2 aplica o mesmo escopo a todas as capacidades de uma chave, então ela não pode ficar restrita ao prefixo DR; como o fluxo nunca apaga objetos, deixe a chave sem `deleteFiles`. A da réplica precisa gravar e ler o bucket/prefixo de réplica. Não conceda administração de conta ou criação de bucket. A proteção de storage lê o inventário sob `sgs_backup`, obtém os documentos referenciados e copia para a réplica; para cada objeto verifica SHA-256 e tamanho após download de volta. Objetos existentes também são comparados antes de serem preservados.

O manifesto de banco contém nome lógico do backup, SHA-256, tamanho, horários, commit e resultado da conferência primária/réplica. O manifesto de proteção contém somente status, horários, commit e contagens. Nenhum manifesto ou resumo contém bucket, endpoint, caminho ou chave de objeto. Logs não mostram credenciais nem dados dos documentos.

## 4. Executar backup manual

1. Confirme que a migration 0432 foi aplicada, que `sgs_backup` está habilitada e que os 15 Repository secrets e as Actions variables necessárias estão cadastrados.
2. No GitHub, abra **Actions → Disaster Recovery Backup → Run workflow** e selecione `main`. O job não usa Environment secrets. A execução agenda uma cópia do banco e a replicação do storage governado.
3. No resumo do job, confirme `status=success`, tamanho maior que zero, SHA-256 verificado no primário e na réplica, e status/counts da proteção de storage. Confirme que ambos os passos terminaram sem valores de configuração ausentes.
4. Copie o `Backup` exibido no resumo do passo do backup. Esse identificador é a entrada do workflow de restore. Não copie logs completos nem baixe objetos para a estação local.

Uma execução só comprova o backup se o job terminar verde e ambos os checksums remotos corresponderem ao manifesto. Um resultado local ou o CI sintético não comprova a execução de backup neste banco.

## 5. Executar restore isolado manual

O workflow **Disaster Recovery Restore** aceita somente `workflow_dispatch`, somente a branch `main` e o owner do repositório. Ele lê o objeto do storage primário, valida SHA e tamanho contra o manifesto, restaura em um PostgreSQL efêmero do runner e executa `dr:scan --trail=manifest`. A role de restore exige banco vazio, PostgreSQL local efêmero e nome `sgs_dr_restore`; nunca aceita o Neon como destino. O job não publica artifacts e não faz upload ao storage.

1. Faça backup aprovado no passo anterior e copie o identificador lógico `Backup` do resumo.
2. Abra **Actions → Disaster Recovery Restore → Run workflow**, selecione `main` e informe somente esse nome no input `backup_name`.
3. Confirme no resumo `status=success`, checksum e tamanho verificados antes do restore, integridade sem issues críticos/altos e contagens por tabela. O workflow não mostra linhas, conteúdo de documentos, URLs, hashes, chaves ou nomes de buckets.
4. Se a entrada ou a integridade falhar, trate o restore como não comprovado. Não repita em um destino não efêmero e não aprove um scan incompleto.

O CI com PostgreSQL e MinIO prova upload, download, comparação dos hashes no primário/réplica, restore e `dr:scan` usando apenas fixtures sintéticas. Isso é uma prova de integração de software, não uma comprovação de restore de um backup real.
