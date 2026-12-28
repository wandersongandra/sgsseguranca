# SGS — Governança Documental

**Para quem:** cliente, auditor, certificadora, área de SST e jurídico.
**O que é:** como o SGS garante que um documento de segurança do trabalho é autêntico,
rastreável e não pode ser alterado ou apagado depois de emitido.

Não é documentação técnica — não exige saber programar. Para arquitetura e código, veja
[`architecture/SGS-FLUXOGRAMA-COMPLETO.md`](./architecture/SGS-FLUXOGRAMA-COMPLETO.md).

> **Diagramas em imagem** (para anexar em apresentação/PDF de auditoria):
> [ciclo do documento](./architecture/assets/sgs-gov-1-ciclo.svg) ·
> [validação por QR](./architecture/assets/sgs-gov-2-validacao.svg) ·
> [isolamento entre empresas](./architecture/assets/sgs-gov-3-isolamento.svg)

---

## 1. O que o sistema garante (e o que não garante)

Ser explícito sobre os limites é parte da governança. Um controle que promete mais do que
entrega é pior que a ausência do controle.

| Garantia | Como | Limite honesto |
|---|---|---|
| **Autenticidade** | Todo PDF final tem código único + hash SHA-256 registrados no servidor no momento da emissão | O hash é calculado no servidor sobre o arquivo emitido |
| **Verificação por terceiro** | QR no PDF abre página pública que confirma o documento contra o registro | Confirma autenticidade e origem; não expõe o conteúdo |
| **Imutabilidade após emissão** | Documento com PDF final não pode ser excluído nem editado; correção exige nova versão | Versão anterior permanece registrada |
| **Rastreabilidade** | Trilha forense registra emissão, assinatura, cancelamento, expiração e acesso a vídeo | — |
| **Isolamento entre empresas** | Duas camadas independentes: aplicação + banco de dados (RLS) | — |
| **Antivírus em anexos** | Todo upload é varrido; se o antivírus não responde, o anexo **é recusado** | Proteção contra arquivo malicioso, não contra conteúdo incorreto |

### O que o SGS **não** é

> **As assinaturas do SGS não são assinatura digital qualificada (ICP-Brasil).**
> O sistema declara isso internamente (`legal_assurance: not_legal_strong`) e o PDF é rotulado
> de forma honesta conforme o tipo de prova realmente coletada.

Isso é uma decisão de projeto, não uma lacuna escondida. O SGS registra **prova operacional**:
quem assinou, quando, de qual dispositivo, sobre qual versão do documento. Para atos que exijam
assinatura qualificada, use certificado ICP-Brasil em paralelo.

---

## 2. Tipos de prova de assinatura

O rótulo impresso no PDF corresponde **exatamente** ao que foi coletado. Não existe rótulo
mais forte do que a prova.

| Tipo | O que é | Verificado pelo servidor? |
|---|---|---|
| **PIN (`hmac`)** | Signatário digita um PIN pessoal, validado no servidor (PBKDF2/HMAC-SHA256) | **Sim** — única prova verificada criptograficamente |
| **Desenhada (`drawn`)** | Imagem da assinatura feita na tela do dispositivo | Não — é captura de evidência |
| **Enviada (`upload`)** | Imagem de assinatura enviada como arquivo | Não — é captura de evidência |
| **Aceite (`acknowledgement`)** | Registro de ciência/aceite operacional, sem imagem | Não — é registro de ato |

**Por que isso importa:** antes de um endurecimento feito no sistema, era possível registrar
uma assinatura com o rótulo `digital` (impresso como "Assinatura Digital") **sem que nenhuma
verificação criptográfica tivesse ocorrido**. Hoje há uma allowlist: os rótulos legados
(`digital`, `facial`, `simple`, `cpf_pin`) são aceitos apenas para leitura de dados históricos
e **não podem ser usados em novas assinaturas**.

---

## 3. Ciclo de vida de um documento

Vale para APR, PT, DDS, DID, ARR, RDO, Checklist, Auditoria, CAT e Não Conformidade.
Muda o nome dos estados; a espinha é a mesma.

```mermaid
flowchart TD
    A([Elaboração]) --> B[Rascunho / Pendente<br/>editável livremente]
    B --> C{Regras da<br/>norma atendidas?}
    C -- não --> B
    C -- sim --> D[Aprovação por papel<br/>ex: TST → Supervisor → Admin]

    D --> E{Decisão}
    E -- reprovado<br/>exige motivo --> F[Cancelado<br/>estado final]
    E -- aprovado --> G[Aprovado]

    G --> H[Coleta de assinaturas]
    H --> I[Emissão do PDF final]
    I --> J{Antivírus}
    J -- falha --> K[Bloqueado<br/>anexo recusado]
    J -- ok --> L[Arquivo guardado<br/>+ código e hash registrados]

    L --> M[🔒 Documento travado<br/>não pode ser excluído nem editado]
    M --> N[QR de validação impresso no PDF]
    N --> O([Verificável por qualquer pessoa])

    M -.->|correção| B
```

**Ponto-chave para auditoria:** o cadeado no passo `M` é técnico, não uma convenção. A
tentativa de excluir um documento com PDF final é **recusada pelo sistema** — não depende de
disciplina do usuário nem de permissão de perfil.

### Quem saiu da empresa continua no documento

Remover uma pessoa do cadastro não mexe nos documentos dela:

- quem assinou, participou, elaborou ou respondeu pelo documento continua com o nome nele, na
  tela e no PDF;
- na APR, na PT e no DDS, quem saiu **sem assinar** não participou: deixa a lista e não trava a
  aprovação nem o PDF;
- o documento em aberto pode ser editado sem trocar quem já estava nele. Só quem entra agora
  precisa estar no cadastro;
- treinamento e exame de quem saiu não contam como pendência.

Se a pessoa pedir a exclusão dos dados pela LGPD, vale a regra da seção 6.

---

## 4. Como validar um documento sem acesso ao sistema

É o que um fiscal ou auditor faz em campo, sem login e sem conta:

1. Aponta a câmera para o **QR impresso no PDF**.
2. Abre a página pública de validação (`/validar/<código>`).
3. O sistema confirma, contra o registro do servidor:
   - se o documento **existe** e é autêntico;
   - **quem** emitiu e **quando**;
   - o **hash** do arquivo oficial.

```mermaid
sequenceDiagram
    autonumber
    participant F as Fiscal / Auditor
    participant P as Página pública
    participant S as SGS

    F->>P: escaneia o QR do PDF
    P->>S: consulta código + token assinado
    alt link adulterado ou expirado
        S-->>P: acesso negado
        P-->>F: não foi possível validar
    else link íntegro
        S->>S: procura o código no registro
        alt documento não existe
            S-->>F: ⚠️ documento NÃO reconhecido
        else documento existe
            S-->>F: ✅ autêntico<br/>emissor · data · hash
        end
    end
```

O link do QR é **assinado**: alterar o código na URL invalida o acesso. E o retorno é
**mínimo por design** (LGPD): confirma a autenticidade sem expor o conteúdo do documento nem
dados pessoais além do necessário.

### Por quanto tempo o QR funciona

**Enquanto o SGS guarda o documento oficial.** A NR-1 (1.6.4) pede que a validade do documento
digital possa ser verificada a qualquer tempo, e o QR impresso não pode ser trocado depois.

| Documento | Guarda, contada da data do documento | Base |
|---|---|---|
| Ficha de EPI | 20 anos | Comprova a troca de EPI declarada no PPP, que a empresa guarda por 20 anos (IN INSS 128/2022, art. 284, § 9º) |
| Certificado de treinamento | 20 anos | A NR-1 (1.7.3) manda arquivar sem fixar prazo; segue o da ficha de EPI |
| APR, ARR e PT | 5 anos | NR-35, 35.3.1 "j" (trabalho em altura) |
| DDS e DID | 2 anos | Nenhuma NR fixa prazo |
| Demais documentos | 5 anos | Padrão do sistema |

Vencido o prazo, uma rotina diária apaga o PDF, registra `DOCUMENT_EXPIRED` na trilha e o QR
para de funcionar. Documento marcado com `litigation_hold` não é apagado. O QR de um rascunho,
antes da emissão, vale de 7 a 30 dias.

---

## 5. Trilha forense

Eventos gravados de forma permanente, além do log de auditoria comum:

| Evento | Quando |
|---|---|
| `FINAL_DOCUMENT_REGISTERED` | PDF final emitido e registrado |
| `SIGNATURE_RECORDED` | Assinatura coletada |
| `DOCUMENT_CANCELED` | Documento cancelado |
| `DOCUMENT_EXPIRED` | Prazo de guarda vencido: o PDF foi apagado |
| `FINAL_DOCUMENT_REMOVED` / `DOCUMENT_HARD_REMOVED` | Remoção (casos excepcionais, ex.: direito de exclusão LGPD) |
| `VIDEO_ATTACHMENT_UPLOADED` / `_ACCESSED` / `_REMOVED` | Anexo de vídeo enviado, **acessado** ou removido |

O acesso a vídeo ser registrado permite responder "quem viu esta gravação e quando" — pergunta
comum em investigação de acidente.

---

## 6. Proteção de dados pessoais (LGPD)

| Tema | Como funciona |
|---|---|
| **CPF e dados médicos** | Criptografados em repouso (AES-256-GCM). O CPF é buscado por hash, nunca por texto aberto |
| **Consentimento para IA** | A assistente Sophie só processa dados com consentimento ativo e versionado. Sem consentimento, o acesso é bloqueado |
| **Direito de exclusão** | Anonimiza os dados pessoais do titular preservando os documentos de SST exigidos por norma. O nome fica só nos documentos que a norma manda arquivar, pelo prazo da tabela abaixo (LGPD, art. 16, I) |
| **Transferência internacional** | Declarada no registro de subprocessadores, com finalidade e categorias de dados |
| **Retenção** | O PDF é apagado quando vence o prazo de guarda (seção 4) |
| **Exclusão em cascata** | Registros anonimizados somem de listagens, contagens e exportações. A entrega de EPI só some depois dos 20 anos |

**Onde o nome fica depois do pedido de exclusão**

| Documento | Como a pessoa aparece | Até quando |
|---|---|---|
| Exame médico (NR-7 e Anexo V) | Nome no registro do exame (prontuário da pessoa segue o maior prazo da empresa) | 20 anos após o desligamento; 40 para substâncias químicas cancerígenas; 30 para radiação ionizante |
| Entrega de EPI | Nome e assinatura | 20 anos a partir da entrega |
| Treinamento | Nome e assinatura do trabalhador e do responsável técnico (NR-1, 1.7.1.1) | 20 anos a partir da conclusão |
| APR, PT e ARR | Nome e, na APR e na PT, a assinatura | 5 anos a partir da data do documento |
| DDS, DID e os demais | "Titular excluído (LGPD)", sem a imagem da assinatura | Desde o pedido |

- Base legal da guarda do nome nos documentos acima: cumprimento de obrigação legal e
  regulatória (LGPD, art. 16, I; no caso dos exames ocupacionais, NR-7 e seu Anexo V).
- Nos exames médicos, a contagem inicia na data de desligamento (`users.deleted_at`, ou na data
  do pedido quando a pessoa ainda estiver ativa), e todos os exames da pessoa na empresa seguem
  a exposição de maior prazo registrada para ela.
- No fim do prazo, a limpeza diária apaga o nome e a pessoa passa a aparecer como excluída.
- Quem saiu da APR ou da PT sem assinar não participou, então o nome não fica guardado.
- O pedido vale também para quem já foi removido do cadastro.
- PDF já emitido não muda: ele é imutável e sai no fim do próprio prazo de guarda.
- Nome digitado à mão no documento (assinatura do RDO, não conformidade, relatório fotográfico) não
  tem vínculo com o cadastro e precisa ser tratado no próprio documento.

> **Tensão real, resolvida explicitamente:** o direito de exclusão (LGPD Art. 18) conflita com a
> obrigação de guardar documentos de SST. O SGS resolve **anonimizando o titular** e mantendo o
> documento — atende a LGPD sem destruir a prova exigida por norma trabalhista.

---

## 7. Isolamento entre empresas (multi-tenant)

Uma instalação do SGS atende várias empresas. O isolamento tem **duas camadas independentes**:

```mermaid
flowchart LR
    REQ[Requisição<br/>da Empresa A] --> APP[Camada 1 · Aplicação<br/>filtra por empresa]
    APP --> DB[Camada 2 · Banco de dados<br/>RLS bloqueia no motor]
    DB --> OK[Somente dados<br/>da Empresa A]

    FALHA[Falha na camada 1] -.->|banco ainda barra| DB
```

A segunda camada é **RLS** (Row Level Security), aplicada pelo próprio PostgreSQL. Uma falha de
programação na aplicação **não** vaza dados de outra empresa: o banco recusa.

E o padrão é **negar**: sem identificação da empresa, a consulta retorna **zero registros** —
nunca "todos". O erro seguro é não ver nada, não ver demais.

---

## 8. Perguntas frequentes de auditoria

**O documento pode ser alterado depois de emitido?**
Não. Após a emissão do PDF final, edição e exclusão são recusadas pelo sistema. Correção exige
nova versão, e a anterior fica registrada.

**Como sei que o PDF que tenho em mãos é o original?**
Pelo QR: a página pública mostra o hash do arquivo oficial registrado na emissão.

**Vocês usam certificado ICP-Brasil?**
Não. As assinaturas são prova operacional (quem, quando, sobre qual versão), não assinatura
qualificada. O PDF é rotulado conforme a prova real coletada — ver seção 2.

**Se o antivírus estiver fora do ar, o anexo passa?**
Não. O comportamento é *fail-closed*: sem confirmação de que o arquivo está limpo, o anexo é
recusado.

**O que acontece com os documentos se um colaborador pedir exclusão dos dados (LGPD)?**
Os dados pessoais dele são anonimizados; os documentos de SST permanecem, como exige a norma
trabalhista. O nome continua só em EPI, treinamento, exame médico, APR, PT e ARR, até o fim do
prazo de cada um. Ver seção 6.

**Uma empresa consegue ver dados de outra?**
Não. São duas camadas independentes (aplicação + RLS no banco), e o padrão é negar. Ver seção 7.

---

## Onde aprofundar

| Assunto | Documento |
|---|---|
| Estados e transições de cada documento | [`state-machines.md`](./state-machines.md) |
| Arquitetura e diagramas técnicos | [`architecture/SGS-FLUXOGRAMA-COMPLETO.md`](./architecture/SGS-FLUXOGRAMA-COMPLETO.md) |
| Segurança e governança (visão técnica) | [`consulta-rapida/seguranca-e-governanca.md`](./consulta-rapida/seguranca-e-governanca.md) |
| PDFs finais e storage | [`consulta-rapida/pdfs-finais-e-storage.md`](./consulta-rapida/pdfs-finais-e-storage.md) |
| Backup e continuidade | [`consulta-rapida/disaster-recovery-e-backup.md`](./consulta-rapida/disaster-recovery-e-backup.md) |

## Fontes

Este documento foi escrito a partir do código, não de material de marketing:

- `backend/src/modules/signatures/signature-proof.util.ts` — tipos de prova e `legal_assurance`
- `backend/src/modules/forensic-trail/forensic-trail.constants.ts` — eventos da trilha
- `backend/src/modules/document-registry/` — código, hash e registro
- `backend/src/shared/security/file-inspection.service.ts` — antivírus fail-closed
- `backend/src/shared/tenant/` — isolamento e RLS
- `backend/src/modules/privacy-governance/subprocessors.registry.ts` — subprocessadores
