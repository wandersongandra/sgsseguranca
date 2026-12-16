# Suboperadores e transferencias de dados

## Escopo e evidencias

Este inventario combina o registro implementado em backend/src/modules/privacy-governance/subprocessors.registry.ts, adaptadores e contratos no codigo com a topologia-alvo aprovada para o pacote Phase G. O registro do repositorio e uma declaracao de configuracao, nao prova de que cada conta, contrato ou integracao esteja ativo hoje. A situacao em producao nao foi consultada neste trabalho.

Antes de atualizar o aviso de privacidade ou ativar um fornecedor, o responsavel deve confirmar fornecedor efetivo, entidade contratante, regiao de processamento e backup, DPA, retencao, suboperadores e controles de exclusao. Esta tabela nao e conclusao juridica.

| Fornecedor/servico | Finalidade e dados que pode processar | Estado no codigo ou no pacote | Regiao/transferencia | Confirmacoes antes da ativacao |
|---|---|---|---|---|
| Hostinger VPS | Hospedagem proposta da API, frontend, worker, banco, Redis e observabilidade; contas, documentos SST, identificadores, logs e trafego operacional | Alvo aprovado para producao e staging; contrato e VPS ainda nao foram verificados neste pacote | Sao Paulo conforme decisao do proprietario; confirmar localizacao real de backup e suporte | Entidade contratante, DPA, localizacao, acesso de suporte, logs, backup e descarte |
| Cloudflare Tunnel e Turnstile | Tunel de entrada, protecao anti-bot; IP, metadados de requisicao e token de desafio | Tunnel e alvo aprovado; Turnstile e integracao presente no codigo | Rede global; transferencia e retencao dependem da conta/configuracao | DPA, zona, logs, retencao, regras de acesso e configuracao do desafio |
| Cloudflare R2 | Storage S3 compativel de transicao indicado pelo plano operacional; arquivos, PDFs, assinaturas e metadados de objeto | Transicao indicada pelo proprietario; uso efetivo nao foi revalidado nesta fase | Confirmar regiao e localizacao de replicas/backups | Conta, bucket de origem, DPA, lifecycle, retencao e procedimento de checksum |
| Backblaze B2 | Adaptador S3 compativel para documentos, PDFs, anexos e videos | Declarado no registro de privacidade e suportado pelo codigo; uso atual nao verificado neste pacote | Registro aponta EUA; confirmar regiao real e transferencias | Conta ativa, DPA, regiao, lifecycle, criptografia e credenciais dedicadas |
| Storage S3 compativel de destino | Arquivos do SGS e bucket distinto de backups; chaves de objeto, assinaturas e metadados | Magalu Cloud ou Akamai Sao Paulo, ainda sem escolha do proprietario | Brasil e a preferencia aprovada; precisa ser confirmada pelo produto contratado | Fornecedor e regiao, DPA, criptografia, lifecycle, imutabilidade e duas credenciais separadas |
| Neon PostgreSQL | Banco multi-tenant: usuarios, dados de SST, documentos, consentimentos e auditoria | Registro do repositorio declara ativo; o pacote Phase G propoe PostgreSQL local na VPS | Registro declara Sao Paulo; confirmar conta, backups e localizacao efetiva | Confirmar cutover, exportacao, DPA, retencao e encerramento do provedor antigo |
| Upstash Redis | Cache, filas, rate limiting e metadados de jobs | Registro declara configurado quando habilitado; o pacote Phase G propoe Redis local | Depende do provedor e da regiao configurada | Confirmar uso, dados/TTL e exclusao apos migracao |
| Vercel | Hospedagem e entrega do frontend, metadados de requisicao, IP e logs de edge | Registro declara ativo; a decisao Phase G e hospedar o frontend na VPS e retirar Vercel no go-live | Localizacao depende da conta e do plano; nao confirmada | Confirmar data de desligamento, logs, dados de build e eliminacao de variaveis antigas |
| Resend ou provedor SMTP escolhido | Envio de notificacoes, links e mensagens; endereco de e-mail, nome e conteudo minimo necessario | Resend aparece no registro; codigo tambem aceita SMTP generico; provedor efetivo nao confirmado | Resend e declarado nos EUA; SMTP depende do fornecedor selecionado | Selecionar fornecedor, DPA, regiao, retencao e evitar dados/documentos em conteudo desnecessario |
| OpenAI | Recursos de IA/Sophie; prompts, contexto operacional minimizado e metadados de uso | Integracao opcional/configuravel no registro e no codigo | Registro declara EUA; confirmar termos e retencao da conta | Consentimento e opt-in, minimizacao, DPA/API data terms, retencao e RIPD quando aplicavel |
| NVIDIA NIM | Runtime OpenAI-compatible alternativo para recursos de IA; mesmos tipos de contexto enviados pelo recurso | Suportado por configuracao/documentacao de IA; uso efetivo nao confirmado no registro | Depende do endpoint/conta escolhidos; nao confirmado | Confirmar operador, regiao, termos, retencao e opt-in antes de habilitar |
| Sentry | Erros, stack traces, metadados de navegador e identificador pseudonimizado | Opcional/configurado no registro | EUA ou Uniao Europeia conforme conta | DPA, regiao, scrubbing de PII, retencao e filtros de eventos |
| New Relic | APM, metricas e traces que podem incluir rotas e metadados tecnicos | Opcional/configurado no registro; configuracao efetiva nao verificada | EUA ou Uniao Europeia conforme conta | Confirmar agente ativo, DPA, redacao de atributos e retencao |
| GitHub Actions | CI do pacote de deploy; codigo e fixtures sinteticas dos testes | Workflow novo e nao-obrigatorio proposto; deve usar apenas segredos sinteticos e S3Mock | Infraestrutura GitHub; regiao da conta/runner nao fixada pelo workflow | Manter permissoes read-only, sem secrets de repositorio e sem dados reais |

## Servicos locais e exclusoes

PostgreSQL, Redis, Caddy, ClamAV, S3Mock e pgBackRest sao definidos para execucao local na VPS ou na rede descartavel de CI; nao sao fornecedores externos por si. Google Calendar nao e integracao externa: o modulo agrega entidades do proprio SGS. Docker Hub fornece imagens de base ao build, mas o workflow Phase G nao deve enviar imagens nem dados de clientes ao registry.

## Revisao antes do go-live

1. Preencher nome legal, contrato, DPA, regiao, retencao e cadeia de suboperadores do fornecedor efetivamente escolhido.
2. Confirmar se R2 ou B2 e a origem real e executar a migracao apenas com checksum e janela aprovada.
3. Atualizar a lista publica de subprocessadores depois da confirmacao do responsavel juridico e do proprietario do produto.
4. Revalidar a lista apos trocar email, IA, observabilidade, storage, hospedagem ou regiao.
