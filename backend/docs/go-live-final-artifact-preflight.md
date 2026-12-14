# Preflight de PDFs finais armazenados

## Objetivo e escopo

O preflight conta, por tipo, identidades documentais com histórico marcado como finalizado ou assinado que não têm uma referência não vazia para o artefato final. O escopo segue os 15 tipos do F5: APR, DDS, PT, DID, ARR, RDO, Checklist, Audit, CAT, NC, Training, relatório fotográfico, dossiê de colaborador, dossiê de unidade e EPI.

O SQL inclui apenas `document_type` `pdf`, `employee_pdf` e `site_pdf`, que correspondem aos PDFs finais emitidos pelos módulos do F5. Os candidatos vêm do histórico `document_registry_versions` (`finalized_at` ou `signed_at`) e do evento append-only `FINAL_DOCUMENT_REGISTERED`; outros tipos assinados, como anexos de assinatura, ficam fora da contagem. O módulo é resolvido pelo registro atual ou pela tabela de origem. O relatório apresenta somente contagens agregadas; nunca mostra IDs, chaves ou dados pessoais.

O critério de artefato é uma chave não vazia em `document_registry.file_key` ou no `pdf_file_key` da entidade. Dossiês usam apenas o registro atual. Isso comprova uma referência relacional, não a existência física do objeto no S3/R2. Uma verificação de objetos no storage deve ser planejada separadamente, em staging, antes do go-live.

A migration 0212 adiciona `finalized_at` e copia o valor existente, mas não atribui uma data aos registros antigos já existentes. Eventos forenses cobrem parte desse período, porém o código não prova cobertura histórica completa para todas as emissões anteriores. Por isso, nesta versão o SQL mantém `LEGACY_HISTORY_COVERAGE` em `BLOCKED`; o runner sai com código 2 mesmo quando as contagens conhecidas estão zeradas. No estado atual, `exit 0` é intencionalmente inalcançável. Só uma reconciliação histórica separada, com decisão auditada do owner, pode liberar esse gate; a comprovação deverá ser representada por uma alteração auditada do SQL. Não remova nem altere essa linha apenas para obter PASS.

`UNMAPPED_OR_OUT_OF_F5` e `AMBIGUOUS_MAPPING` não são zeros aprovadores: qualquer contagem maior que zero bloqueia o script. `RLS_VISIBILITY` também bloqueia se a role não puder ver todos os tenants. `service_orders` possui `pdf_file_key`, mas está fora dos 15 tipos F5; o relatório não afirma cobertura desse módulo.

## Pré-requisitos de segurança

- Executar somente depois da autorização operacional para o ambiente alvo; nenhuma consulta foi executada durante a preparação deste arquivo.
- Usar conexão aprovada de staging ou, no gate de go-live, de produção, com uma role dedicada somente leitura. A versão corrente da migration 0212 força RLS em `document_registry_versions`; para contagem completa entre tenants, a role precisa de `BYPASSRLS` e somente permissões `CONNECT`, `USAGE` e `SELECT` nas tabelas necessárias. Esse acesso revela dados de todos os tenants e deve ser temporário, auditado e aprovado pelo owner. Não usar superuser como atalho.
- A transação é iniciada com `BEGIN READ ONLY` e tem `statement_timeout` local de 30 segundos. O script verifica `transaction_read_only` e a capacidade de visibilidade global antes de aceitar o resultado.
- Disponibilizar `SGS_PREFLIGHT_DATABASE_URL` ao processo via mecanismo aprovado de secrets. Não passar a URL como argumento, não usar `echo`, `Write-Host`, logs ou arquivos persistidos para exibi-la.
- O runner usa o pacote `pg` já declarado no backend e não chama o storage, endpoints HTTP ou produção por conta própria.

## Execução futura

No diretório `backend`, com a variável fornecida de forma segura e após autorização para o ambiente exato:

```powershell
node scripts/preflight-finalized-pdf-artifacts.cjs
```

Saídas:

- exit 0: todas as linhas retornaram `PASS`. Na versão atual, esse resultado é intencionalmente inalcançável enquanto `LEGACY_HISTORY_COVERAGE` permanecer bloqueado; após a reconciliação auditada, o SQL deverá expressar essa comprovação e passar por revisão;
- exit 2: bloqueio por role/RLS, artefato ausente, identidade não mapeada ou mapeamento ambíguo;
- exit 1: conexão, SQL ou erro operacional; o código do erro é impresso, sem mensagem que possa conter dados da conexão ou linhas.

A saída contém timestamp UTC, nomes dos tipos e contagens agregadas. Não arquivar a URL nem capturar saída com dados de linhas.

## SQL manual

O arquivo `scripts/sql/preflight-finalized-pdf-artifacts.sql` é somente `SELECT`. Se um DBA executar manualmente com cliente SQL, deve abrir transação read-only, definir timeout local, executar o arquivo e finalizar com rollback:

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
```

Depois de executar o arquivo SQL, finalizar a sessão com:

```sql
ROLLBACK;
```

Não executar este SQL no banco local, staging ou produção durante a preparação da Phase H. A primeira execução futura deve ser revisada e acompanhada pelo responsável pelo banco.
