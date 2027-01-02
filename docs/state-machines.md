# State Machines — SGS Segurança

> Máquinas de estado de todas as entidades do sistema.
> Status, transições, guardas, permissões e endpoints.

---

## APR — Análise Preliminar de Risco

```
                    ┌─────────┐
                    │PENDENTE │
                    └────┬────┘
                  ┌──────┼──────┐
                  ▼      ▼      ▼
             ┌────────┐ ┌──────────┐
             │APROVADA│ │CANCELADA │ (terminal)
             └───┬────┘ └──────────┘
           ┌─────┼─────┐
           ▼     ▼     ▼
      ┌────────┐ ┌──────────┐
      │ENCERRADA│ │CANCELADA │ (terminal)
      └─────────┘ └──────────┘
```

| Transição | Endpoint | Permissão | Condições |
|-----------|----------|-----------|-----------|
| Pendente → Aprovada | `PATCH :id/approve` | `can_approve_apr` | ≥1 participante, ≥1 risk item com atividade/agente/medidas; workflow steps aprovados sequencialmente |
| Pendente → Cancelada | `PATCH :id/reject` | `can_reject_apr` | Motivo ≥10 caracteres |
| Aprovada → Encerrada | `PATCH :id/finalize` | `can_finalize_apr` | Status deve ser Aprovada |
| Aprovada → Cancelada | `PATCH :id/reject` | `can_reject_apr` | Mesmas regras de rejeição |
| Qualquer → edição | `PATCH :id` | — | Só permitido em Pendente e sem workflow iniciado |

### Sub-status: AprApprovalStep
```
PENDING → [APPROVED, REJECTED, SKIPPED]
```
3 níveis default: TST → Supervisor → Admin Empresa. Sequencial: se um rejeita, próximos são SKIPPED.

---

## DDS — Diálogo Diário de Segurança

```
                    ┌─────────┐
                    │RASCUNHO │
                    └────┬────┘
                  ┌──────┼──────┐
                  ▼      ▼      ▼
             ┌────────┐ ┌──────────┐
             │PUBLICADO│ │ARQUIVADO│ (terminal)
             └───┬────┘ └──────────┘
                 │
                 ▼
             ┌────────┐
             │AUDITADO│
             └───┬────┘
                 ▼
             ┌──────────┐
             │ARQUIVADO │ (terminal)
             └──────────┘
```

| Transição | Endpoint | Condições |
|-----------|----------|-----------|
| Rascunho → Publicado | `PATCH :id/status` | Modelos não podem ser publicados |
| Rascunho → Arquivado | `PATCH :id/status` | — |
| Publicado → Arquivado | `PATCH :id/status` | — |
| Publicado → Auditado | `PATCH :id/audit` | Aprovação concluída + auditado_por + resultado preenchidos |
| Auditado → Arquivado | `PATCH :id/status` | — |

### Sub-status: DDS Approval Record
```
PENDING → [APPROVED, REJECTED, CANCELED, REOPENED]
```
Multi-ciclo com hash chain (`event_hash` + `previous_event_hash`).

### Emissão de PDF oficial do DDS
- **`POST /dds/:id/generate-final-pdf`:** gera o PDF final no servidor (`backend/src/modules/dds/dds-official-pdf.ts`) com código, QR e token de validação pública. Exige DDS operacional (não modelo), status `auditado`, aprovação concluída, participantes com assinatura e justificativa em caso de foto reutilizada. É idempotente (`generated: false` se já existir PDF ou em corrida concorrente) e carrega todas as imagens e assinaturas **antes** de emitir o token (`503` se faltar arquivo, sem emitir token).
- **`GET /dds/:id/draft-pdf`:** prévia em rascunho gerada pelo servidor com marca d'água `RASCUNHO` (sem gravação nem QR); retorna `409` se já houver PDF final emitido.
- **`POST /dds/:id/file` e `POST /dds/with-file`:** respondem `410 Gone` apontando para `POST /dds/:id/generate-final-pdf`.

---

## PT — Permissão de Trabalho

```
                    ┌─────────┐
                    │PENDENTE │
                    └────┬────┘
                  ┌──────┼──────┐
                  ▼      ▼      ▼
             ┌────────┐ ┌──────────┐
             │APROVADA│ │CANCELADA │ (terminal)
             └───┬────┘ └──────────┘
           ┌─────┼─────┐
           ▼     ▼     ▼
      ┌────────┐ ┌──────────┐
      │ENCERRADA│ │CANCELADA │ (terminal)
      └─────────┘ └──────────┘
           ▲
           │
      ┌────────┐
      │EXPIRADA│
      └────────┘
```

| Transição | Endpoint | Condições |
|-----------|----------|-----------|
| Pendente → Aprovada | `POST :id/approve` | Respostas obrigatórias de análise rápida, recomendações gerais e checklists das categorias ativas aprovadas pelo motor de regras no servidor (`control`/`conditional` com `Sim`/`Ciente` ou `Não aplicável` justificado, `hazard` com `Não` ou `Sim` com medida de controle no próprio item, `informative` respondido, sem itens legados do modelo anterior, trabalho a quente em espaço confinado com categoria marcada e desligamento NR-10 respondido quando há proximidade de energia); janela de validade aberta; risco residual crítico exige evidência; ≥1 executante (se exigido); assinaturas dos executantes; sem treinamentos vencidos bloqueantes; para PT comum, regras NR-33 opt-in. Para **PET (`espaco_confinado = true`, NR-33)**: todas as regras NR-33 são obrigatórias; jornada inicial ≤ jornada configurada (padrão 8h, 1–24h); identificação do espaço confinado e objetivo da entrada; perigos/controles da APR ou da própria PET; ≥1 supervisor de entrada, ≥1 vigia (não cumulativo com executante) e ≥1 executante, todos assinados; medição atmosférica inicial dentro dos limites NR-33/NR-15 por supervisor de entrada dentro da validade configurada (padrão 30 min) e calibração vigente; última leitura dentro dos limites; ASO com resultado `apto`, data de vencimento informada e válido até o término da permissão e treinamento `NR-33` válido até `data_hora_fim` para todos da PET |
| Aprovada → Aprovada (Prorrogação PET) | `POST :id/extend` | Exclusivo para PET `Aprovada` antes do vencimento e sem ordem de `abandono`, por um dos supervisores de entrada da PET; estende `data_hora_fim` respeitando teto máximo total de 24h a partir do início (NR-33 33.5.12.1.1); exige confirmação das alíneas `a–g`, nova medição atmosférica dentro dos limites no momento da prorrogação e registra histórico append-only em `pt_prorrogacoes` |
| Pendente → Cancelada | `POST :id/reject` | Motivo obrigatório |
| Aprovada → Encerrada | `POST :id/finalize` | Para PT comum: condição da área. Para **PET**: exclusivo de supervisor de entrada da PET, exige contagem igual a zero (`headcount = 0` em `pt_acessos`) e motivo de encerramento NR-33 (`Atividades concluídas`, `Condição não prevista`, `Saída de todos os trabalhadores do espaço confinado` ou `Substituição de vigia por outro não relacionado na PET`); se houver ordem de `abandono`, exige `"Condição não prevista"` (NR-33 33.5.11 b) |
| Aprovada → Aprovada (Controle do vigia PET) | `POST :id/acessos` | Registro append-only em `pt_acessos` exclusivo dos **vigias listados na PET** (NR-33 33.3.3 g; supervisor que atuar como vigia deve constar também em `vigias`). `entrada`/`saida` só de executantes autorizados (não permite dupla entrada nem saída sem entrada); `parada` bloqueia novas entradas até `retomada`; após `abandono`, não permite `retomada`, nova `parada` nem anulação por `correcao` — somente saídas e encerramento da PET (NR-33 33.5.11 b). Após `data_hora_fim`/status `Expirada`, aceita `saida`, `correcao` e `abandono` enquanto houver trabalhador dentro |
| Aprovada → Cancelada | `POST :id/reject` | Em **PET**, recusado enquanto houver trabalhador dentro do espaço confinado (`headcount > 0` em `pt_acessos`) |
| Expirada → Encerrada | `POST :id/finalize` (PET) ou sistema | Nenhuma PET é encerrada automaticamente: quando `Expirada`, deve ser encerrada formalmente por um supervisor de entrada com contagem zerada (saídas, correções e `abandono` com gente dentro continuam permitidos para reconciliação) e motivo NR-33 (`"Condição não prevista"` se houve `abandono`) antes de permitir emissão do PDF final |

**Emissão do PDF final (`POST :id/generate-final-pdf`):** PTs comuns permitem `Aprovada`, `Encerrada` ou `Expirada`; **PETs (`espaco_confinado = true`) permitem emitir o PDF final somente após `Encerrada`**, pois o documento oficial deve registrar emissão, prorrogações, encerramento e motivo NR-33.

---

## ARR — Análise de Risco de Rotina

```
RASCUNHO → ANALISADA → TRATADA → ARQUIVADA
    │          │          │
    └──────────┴──────────┘
              (qualquer → ARQUIVADA)
```

---

## DID — Diálogo Inicial de Desenvolvimento

```
RASCUNHO → ALINHADO → EXECUTADO → ARQUIVADO
    │         │           │
    └─────────┴───────────┘
```

A emissão do PDF final oficial exige status `ALINHADO`, `EXECUTADO` ou `ARQUIVADO` e ao menos um participante, sendo feita exclusivamente no servidor por `POST /dids/:id/generate-final-pdf` (idempotente; carrega o logo antes de emitir o token; promove `ALINHADO` para `EXECUTADO` ao emitir). Prévia em rascunho com marca d'água: `GET /dids/:id/draft-pdf`. A rota legada `POST /dids/:id/file` retorna `410 Gone`.

---

## RDO — Relatório Diário de Obras

```
RASCUNHO → ENVIADO → APROVADO
    │        │
    └────────┴──────→ CANCELADO
```

Cancelável de qualquer estado (rascunho, enviado, aprovado → cancelado).
A emissão do PDF final oficial exige `APROVADO` e assinaturas completas (`responsavel` e `engenheiro`), sendo feita exclusivamente no servidor por `POST /rdos/:id/generate-final-pdf` (idempotente; carrega imagens antes de emitir o token de validação). RDO em `rascunho`/`enviado` sem PDF final pode gerar prévia com marca d'água via `GET /rdos/:id/draft-pdf`. As rotas legadas `POST /rdos/:id/file` e `POST /rdos/:id/save-pdf` retornam `410 Gone`.

---

## NonConformities

```
ABERTA ←─────────────┐
   │                  │
   ▼                  │
EM_ANDAMENTO          │
   │                  │
   ▼                  │
AGUARDANDO_VALIDACAO  │
   │                  │
   ▼                  │
ENCERRADA ────────────┘
(ENCERRADA pode reabrir para ABERTA)
```

---

## CAT — Comunicação de Acidente de Trabalho

```
ABERTA → INVESTIGACAO → FECHADA
   │                    ▲
   └────────────────────┘
```

---

## Corrective Actions

```
OPEN → IN_PROGRESS → DONE
  │        │
  ▼        ▼
OVERDUE (automático se due_date passou)
  │
  ▼
CANCELLED
```

Escalação automática: `escalation_level` incrementa quando overdue.

---

## Service Orders

```
ATIVO → CONCLUIDO
   │
   ▼
CANCELADO
```

---

## Photographic Reports

```
RASCUNHO → AGUARDANDO_FOTOS → AGUARDANDO_ANALISE → ANALISADO → FINALIZADO → EXPORTADO
   │           │                  │                   │
   └───────────┴──────────────────┴───────────────────┘
CANCELADO (qualquer estado)
EM_EDICAO (retorna do ANALISADO para edição)
```

---

## EPI Assignments

```
ENTREGUE → DEVOLVIDO
   │
   ▼
SUBSTITUIDO
```

Toda ficha nasce com a assinatura de entrega. Devolução e substituição são
eventos novos e valem também para ficha assinada ou com PDF final: gravam só
status, data (`devolvido_em`), motivo (`motivo_devolucao`) e, na devolução, a
assinatura própria (`assinatura_devolucao`). A entrega assinada e o PDF emitido
não mudam. A edição dos dados da entrega continua bloqueada depois da assinatura.

---

## Document Import Pipeline

```
UPLOADED → QUEUED → PROCESSING → INTERPRETING → VALIDATING → COMPLETED
                                                             → FAILED
                                                             → DEAD_LETTER
```

---

## Privacy Requests (LGPD)

```
OPEN → IN_REVIEW → WAITING_CONTROLLER → FULFILLED
  │                                    → REJECTED
  └──→ CANCELLED
```

---

## Company Account

```
TRIALING → ACTIVE → SUSPENDED → CANCELLED
   │         │         │
   ▼         ▼         ▼
TRIAL_EXPIRED
```

---

## Checklist

Status computado dos itens:
- `Pendente` — nenhum item respondido
- `Conforme` — todos itens conformes
- `Não Conforme` — qualquer item não conforme

Barriers por tópico: `integra` → `degradada` → `rompida`

Emissão oficial de PDF (no servidor):
- Prévia sem PDF final: `GET /checklists/:id/draft-pdf` (marca d'água `RASCUNHO`, sem QR oficial nem gravação; retorna `409` se o PDF final já existir).
- Emissão final: `POST /checklists/:id/generate-final-pdf` (exige não ser modelo, obra e inspetor vinculados e ao menos uma assinatura; pré-carrega fotos governadas e assinaturas antes de emitir o token de validação e falha com `503` sem emitir token se alguma mídia estiver indisponível; idempotente com `generated: false`; após emitido, edição e exclusão ficam bloqueadas).
- Rotas legadas `POST /checklists/:id/file` e `POST /checklists/:id/save-pdf` retornam `410 Gone`.

---

## Auditoria

Emissão oficial de PDF (no servidor):
- Prévia sem PDF final: `GET /audits/:id/draft-pdf` (`Cache-Control: no-store`, marca d'água `RASCUNHO`, sem QR oficial nem gravação; retorna `409` se o PDF final já existir).
- Emissão final: `POST /audits/:id/generate-final-pdf` (exige obra/setor vinculado; pré-carrega logo da empresa e valida evidências fotográficas do checklist antes de emitir o token de validação, falhando com `503` sem emitir token se algum arquivo estiver indisponível; preserva `row_version` renderizado via `lockAndAssertRowVersion` e retorna `409` se o registro mudou; idempotente com `generated: false`, inclusive em corrida concorrente; código usa ano e semana ISO `AUD-AAAA-SS-ID8` alinhado ao registry; após emitido, edição e exclusão ficam bloqueadas).
- Rota legada `POST /audits/:id/file` retorna `410 Gone` apontando para `generate-final-pdf`.
