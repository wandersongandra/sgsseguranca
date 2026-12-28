"use client";

import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { use, useCallback, useEffect, useState } from "react";
import { CircleCheck, CircleX, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { buildApiUrl } from "@/lib/api";

type PublicDocument = {
  type_label: string;
  title: string;
  code: string;
  company_name: string | null;
  site_name: string | null;
  document_date: string | null;
  emitted_at: string | null;
  valid_until: string | null;
  status_label: string | null;
  superseded_by: string | null;
  cancelled: boolean;
  file_hash: string | null;
  details?: Array<{ label: string; value: string }>;
  approvals?: Array<{ title: string; name: string; at: string }>;
};

type State =
  | { kind: "loading" }
  | { kind: "valid"; document: PublicDocument }
  | { kind: "invalid" }
  | { kind: "incomplete" }
  | { kind: "busy" }
  | { kind: "offline" };

const DATE = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" });
const DATE_TIME = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function format(value: string | null, formatter: Intl.DateTimeFormat): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : formatter.format(parsed).replace(",", "");
}

function isPast(value: string | null): boolean {
  return Boolean(value) && new Date(value as string).getTime() < Date.now();
}

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div className="flex flex-col gap-0.5 border-t border-[var(--ds-color-border-subtle)] py-2.5 sm:flex-row sm:gap-4">
      <dt className="text-[13px] text-[var(--ds-color-text-muted)] sm:w-40 sm:shrink-0">{label}</dt>
      <dd className="min-w-0 break-words text-[15px] font-medium text-[var(--ds-color-text-primary)]">{value}</dd>
    </div>
  );
}

const MESSAGES = {
  invalid: {
    title: "Documento não confirmado",
    text: "Este endereço não corresponde a um documento emitido pelo SGS. Leia o QR Code de novo ou peça outra via a quem emitiu.",
  },
  incomplete: {
    title: "Link incompleto",
    text: "Leia o QR Code do documento ou abra o link inteiro que está impresso nele. Só o código não basta.",
  },
  busy: {
    title: "Muitas consultas seguidas",
    text: "Espere um minuto e tente de novo.",
  },
  offline: {
    title: "Não foi possível consultar agora",
    text: "Verifique a internet e tente de novo.",
  },
} as const;

/** Um aviso só, e o mais grave manda: verde é só para documento que vale hoje. */
function resolveStatus(document: PublicDocument) {
  const warning = { tone: "warning", icon: Clock, color: "text-[var(--ds-color-warning)]" } as const;
  if (document.cancelled) {
    return {
      tone: "danger",
      icon: CircleX,
      color: "text-[var(--ds-color-danger)]",
      title: "Documento cancelado",
      text: "Foi emitido pelo SGS, mas está cancelado e não vale mais.",
    } as const;
  }
  if (document.superseded_by) {
    return {
      ...warning,
      title: "Versão antiga",
      text: `Foi emitido pelo SGS, mas a versão que vale agora é ${document.superseded_by}.`,
    };
  }
  if (isPast(document.valid_until)) {
    return {
      ...warning,
      title: "Documento vencido",
      text: `Foi emitido pelo SGS, mas valia até ${format(document.valid_until, DATE_TIME)}.`,
    };
  }
  return {
    tone: "success",
    icon: CircleCheck,
    color: "text-[var(--ds-color-success)]",
    title: "Documento autêntico",
    text: "Emitido pelo SGS. Confira se os dados abaixo são os mesmos do documento que você tem em mãos.",
  } as const;
}

function DocumentCard({ document }: { document: PublicDocument }) {
  const status = resolveStatus(document);
  const StatusIcon = status.icon;
  return (
    <>
      <Card tone={status.tone} padding="md">
        <div className="flex items-start gap-3">
          <StatusIcon className={`mt-0.5 h-7 w-7 shrink-0 ${status.color}`} aria-hidden />
          <div>
            <h1 className="text-xl font-bold text-[var(--ds-color-text-primary)]">{status.title}</h1>
            <p className="mt-1 text-[14px] text-[var(--ds-color-text-secondary)]">{status.text}</p>
          </div>
        </div>
      </Card>

      <Card padding="md">
        <p className="text-[13px] font-semibold uppercase tracking-wide text-[var(--ds-color-text-muted)]">
          {document.type_label}
        </p>
        <h2 className="mt-1 text-lg font-bold leading-snug text-[var(--ds-color-text-primary)]">{document.title}</h2>
        <dl className="mt-3">
          <Row label="Código" value={document.code} />
          <Row label="Empresa" value={document.company_name} />
          <Row label="Obra ou unidade" value={document.site_name} />
          <Row label="Data do documento" value={format(document.document_date, DATE)} />
          <Row label="Emitido em" value={format(document.emitted_at, DATE_TIME)} />
          <Row label="Válido até" value={format(document.valid_until, DATE_TIME)} />
          <Row label="Situação" value={document.status_label} />
          {document.details?.map((detail) => (
            <Row key={detail.label} label={detail.label} value={detail.value} />
          ))}
        </dl>
      </Card>

      {document.approvals?.length ? (
        <Card padding="md">
          <h2 className="text-[15px] font-bold text-[var(--ds-color-text-primary)]">Aprovações</h2>
          <dl className="mt-2">
            {document.approvals.map((approval) => (
              <Row
                key={approval.title}
                label={approval.title}
                value={`${approval.name}, ${format(approval.at, DATE_TIME) ?? "-"}`}
              />
            ))}
          </dl>
        </Card>
      ) : null}

      {document.file_hash ? (
        <details className="rounded-[var(--ds-radius-lg)] border border-[var(--component-card-border)] bg-[color:var(--component-card-bg)] px-5 py-3">
          <summary className="cursor-pointer text-[14px] font-medium text-[var(--ds-color-text-secondary)]">
            Conferir o arquivo PDF
          </summary>
          <p className="mt-2 text-[13px] text-[var(--ds-color-text-secondary)]">
            Código SHA-256 do arquivo original. Se o seu PDF tiver outro código, ele foi alterado.
          </p>
          <p className="mt-1 break-all font-mono text-[12px] text-[var(--ds-color-text-primary)]">
            {document.file_hash}
          </p>
        </details>
      ) : null}
    </>
  );
}

export default function ValidarPage({ params }: { params: Promise<{ code?: string }> }) {
  const { code: routeCode } = use(params);
  const code = decodeURIComponent(routeCode || "").trim();
  const token = useSearchParams().get("token")?.trim() || "";
  const [state, setState] = useState<State>({ kind: "loading" });

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!code || !token) {
        setState({ kind: "incomplete" });
        return;
      }
      setState({ kind: "loading" });
      try {
        const url = buildApiUrl(`/public/documents/validate?${new URLSearchParams({ code, token })}`);
        const response = await fetch(url || "", { cache: "no-store", signal });
        if (response.status === 429) return setState({ kind: "busy" });
        if (response.status >= 500) return setState({ kind: "offline" });
        const data = (await response.json()) as { valid?: boolean; document?: PublicDocument };
        setState(data.valid && data.document ? { kind: "valid", document: data.document } : { kind: "invalid" });
      } catch {
        if (!signal?.aborted) setState({ kind: "offline" });
      }
    },
    [code, token],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const message = state.kind === "valid" || state.kind === "loading" ? null : MESSAGES[state.kind];
  const Icon = state.kind === "invalid" ? CircleX : Clock;

  return (
    <main className="min-h-screen bg-[var(--ds-color-bg-subtle)] px-4 py-6">
      <div className="mx-auto max-w-xl space-y-4">
        <header className="flex items-center gap-3 pb-1">
          <Image src="/logo-sgs-mark.svg" alt="SGS" width={32} height={32} />
          <p className="text-[15px] font-semibold text-[var(--ds-color-text-primary)]">Validação de documento</p>
        </header>
        <div aria-live="polite" className="space-y-4">
          {state.kind === "loading" ? (
            <Card padding="md">
              <p className="text-[14px] text-[var(--ds-color-text-secondary)]">Consultando...</p>
            </Card>
          ) : null}
          {state.kind === "valid" ? <DocumentCard document={state.document} /> : null}
          {message ? (
            <Card tone={state.kind === "invalid" ? "danger" : "warning"} padding="md">
              <div className="flex items-start gap-3">
                <Icon className="mt-0.5 h-7 w-7 shrink-0" aria-hidden />
                <div>
                  <h1 className="text-xl font-bold text-[var(--ds-color-text-primary)]">{message.title}</h1>
                  <p className="mt-1 text-[14px] text-[var(--ds-color-text-secondary)]">{message.text}</p>
                  {state.kind === "busy" || state.kind === "offline" ? (
                    <Button className="mt-3" onClick={() => void load()}>
                      Tentar de novo
                    </Button>
                  ) : null}
                </div>
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </main>
  );
}
