"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { CheckCircle2, QrCode, Search, ShieldAlert, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/layout";
import { buildApiUrl } from "@/lib/api";

type VerifyMode = "evidence" | "signature";

interface EvidenceVerifyResponse {
  verified: boolean;
  matchedIn?: "original" | "watermarked";
  message?: string;
  evidence?: {
    apr_numero?: string;
    apr_versao?: number;
    risk_item_ordem?: number;
    uploaded_at?: string;
  };
}

interface SignatureVerifyResponse {
  valid: boolean;
  message?: string;
  signature?: {
    hash: string;
    signed_at?: string;
    timestamp_authority?: string;
    document_type?: string;
    type?: string;
    verification_mode?: string;
    legal_assurance?: string;
    proof_scope?: string | null;
  };
}

const DATE_TIME = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatInstant(value?: string | null): string {
  if (!value) return "-";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : DATE_TIME.format(parsed).replace(",", "");
}

function normalizeVerifyMode(value: string | null): VerifyMode | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "evidence") return "evidence";
  if (normalized === "signature" || normalized === "assinatura") {
    return "signature";
  }
  return null;
}

const SIGNATURE_TYPE_LABEL: Record<string, string> = {
  digital: "Assinatura desenhada na tela",
  upload: "Imagem da assinatura",
  facial: "Reconhecimento facial",
  hmac: "Confirmação por PIN",
};

const SIGNATURE_VERIFICATION_MODE_LABEL: Record<string, string> = {
  server_verifiable: "Conferida pelo servidor",
  operational_ack: "Confirmação operacional",
  legacy_client_hash: "Código registrado anteriormente",
};

const SIGNATURE_PROOF_SCOPE_LABEL: Record<string, string> = {
  governed_final_document: "Documento PDF final",
  document_revision: "Revisão do documento",
  document_identity: "Identificação do documento",
  operational_snapshot: "Registro operacional",
};

const SIGNATURE_LEGAL_ASSURANCE_LABEL: Record<string, string> = {
  not_legal_strong: "Comprovação interna (não substitui certificado ICP-Brasil)",
};

const EVIDENCE_MATCH_LABEL: Record<string, string> = {
  original: "Arquivo original",
  watermarked: "Arquivo com marca d'água",
};

const MODE_LABELS: Record<VerifyMode, string> = {
  evidence: "Evidência APR",
  signature: "Assinatura PDF",
};

export default function PublicHashVerifyPage() {
  const router = useRouter();
  const [mode, setMode] = useState<VerifyMode>("evidence");
  const [hash, setHash] = useState("");
  const [loading, setLoading] = useState(false);
  const [evidenceResult, setEvidenceResult] =
    useState<EvidenceVerifyResponse | null>(null);
  const [signatureResult, setSignatureResult] =
    useState<SignatureVerifyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resolvePublicUrl = useCallback((path: string) => {
    const url = buildApiUrl(path);
    if (!url) {
      throw new Error(
        "Serviço de consulta pública indisponível neste ambiente.",
      );
    }
    return url;
  }, []);

  const resetResults = () => {
    setEvidenceResult(null);
    setSignatureResult(null);
    setError(null);
  };

  const runVerify = useCallback(
    async (rawValue: string, targetMode: VerifyMode) => {
      resetResults();

      const normalizedHash = rawValue.trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(normalizedHash)) {
        setError("Informe um código SHA-256 válido com 64 caracteres.");
        return;
      }

      try {
        setLoading(true);
        if (targetMode === "evidence") {
          const response = await fetch(
            resolvePublicUrl(
              `/public/evidence/verify?hash=${encodeURIComponent(normalizedHash)}`,
            ),
            { method: "GET", cache: "no-store" },
          );
          const data = (await response.json()) as EvidenceVerifyResponse;
          setEvidenceResult(data);
        } else {
          const response = await fetch(
            resolvePublicUrl(
              `/public/signature/verify?hash=${encodeURIComponent(normalizedHash)}`,
            ),
            { method: "GET", cache: "no-store" },
          );
          const data = (await response.json()) as SignatureVerifyResponse;
          setSignatureResult(data);
        }
      } catch {
        setError("Não foi possível consultar agora. Tente de novo.");
      } finally {
        setLoading(false);
      }
    },
    [resolvePublicUrl],
  );

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await runVerify(hash, mode);
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const codeParam = params.get("code")?.trim();
    const tokenParam = params.get("token")?.trim();

    if (codeParam) {
      const encodedCode = encodeURIComponent(codeParam);
      const target = tokenParam
        ? `/validar/${encodedCode}?token=${encodeURIComponent(tokenParam)}`
        : `/validar/${encodedCode}`;
      router.replace(target);
      return;
    }

    const hashParam = params.get("hash");
    if (hashParam) {
      const requestedMode =
        normalizeVerifyMode(params.get("type")) ??
        normalizeVerifyMode(params.get("mode")) ??
        "evidence";
      setHash(hashParam);
      setMode(requestedMode);
      void runVerify(hashParam, requestedMode);
    }
  }, [router, runVerify]);

  const isValid =
    mode === "evidence"
      ? Boolean(evidenceResult?.verified)
      : Boolean(signatureResult?.valid);

  return (
    <main className="min-h-screen bg-[var(--ds-color-bg-subtle)] px-4 py-10">
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHeader
          eyebrow="Consulta pública"
          title="Autenticidade de arquivos e assinaturas"
          description="Confira uma foto de evidência de APR ou uma assinatura usando o código SHA-256."
          icon={<ShieldCheck className="h-5 w-5" />}
        />

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <QrCode className="h-4 w-4 text-[var(--ds-color-action-primary)]" />
              Como validar um documento emitido
            </CardTitle>
            <CardDescription>
              Para validar APR, PT, DDS, treinamento ou outro documento do SGS, aponte a câmera do celular para o QR Code do documento ou abra o endereço completo impresso nele.
            </CardDescription>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {(["evidence", "signature"] as VerifyMode[]).map((item) => (
                <Button
                  key={item}
                  type="button"
                  variant={mode === item ? "default" : "secondary"}
                  size="sm"
                  onClick={() => {
                    setMode(item);
                    resetResults();
                  }}
                >
                  {MODE_LABELS[item]}
                </Button>
              ))}
            </div>
            <CardDescription>
              {mode === "evidence"
                ? "Informe o código SHA-256 da foto de evidência para confirmar se o arquivo é o mesmo registrado na APR."
                : "Informe o código SHA-256 da assinatura para consultar quem confirmou e quando foi registrada."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row">
                <Input
                  type="text"
                  value={hash}
                  onChange={(e) => setHash(e.target.value)}
                  placeholder="Cole o código SHA-256 de 64 caracteres"
                  aria-label="Código SHA-256"
                  className="flex-1"
                />
                <Button
                  type="submit"
                  disabled={loading}
                  className="sm:min-w-[10rem]"
                >
                  <Search className="h-4 w-4" />
                  {loading ? "Consultando..." : "Validar"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {error || evidenceResult || signatureResult ? (
          <Card aria-live="polite">
            <CardHeader>
              <CardTitle className="text-base">Resultado da consulta</CardTitle>
            </CardHeader>
            <CardContent>
              {error ? (
                <div className="flex items-start gap-2 text-[var(--ds-color-danger)]">
                  <ShieldAlert className="mt-0.5 h-5 w-5" />
                  <p className="text-[13px] font-medium">{error}</p>
                </div>
              ) : isValid ? (
                <div className="space-y-3">
                  <div className="flex items-start gap-2 text-[var(--ds-color-success)]">
                    <ShieldCheck className="mt-0.5 h-5 w-5" />
                    <p className="text-[13px] font-semibold">
                      Registro confirmado no SGS.
                    </p>
                  </div>

                  {mode === "evidence" && evidenceResult?.evidence ? (
                    <div className="rounded-lg border border-[var(--ds-color-success-border)] bg-[var(--ds-color-success-subtle)] p-3 text-[13px] text-[var(--ds-color-text-secondary)]">
                      <p>APR: {evidenceResult.evidence.apr_numero || "-"}</p>
                      <p>Versão: {evidenceResult.evidence.apr_versao ?? "-"}</p>
                      <p>
                        Item de risco:{" "}
                        {typeof evidenceResult.evidence.risk_item_ordem ===
                        "number"
                          ? `#${evidenceResult.evidence.risk_item_ordem + 1}`
                          : "-"}
                      </p>
                      <p>
                        Enviada em:{" "}
                        {formatInstant(evidenceResult.evidence.uploaded_at)}
                      </p>
                      <p>
                        Arquivo conferido:{" "}
                        {evidenceResult.matchedIn
                          ? (EVIDENCE_MATCH_LABEL[evidenceResult.matchedIn] ??
                            evidenceResult.matchedIn)
                          : "-"}
                      </p>
                    </div>
                  ) : null}

                  {mode === "signature" && signatureResult?.signature ? (
                    <div className="rounded-lg border border-[var(--ds-color-success-border)] bg-[var(--ds-color-success-subtle)] p-3 text-[13px] text-[var(--ds-color-text-secondary)]">
                      <p>
                        Documento:{" "}
                        {signatureResult.signature.document_type || "-"}
                      </p>
                      <p>
                        Forma de assinatura:{" "}
                        {signatureResult.signature.type
                          ? (SIGNATURE_TYPE_LABEL[
                              signatureResult.signature.type
                            ] ?? signatureResult.signature.type)
                          : "-"}
                      </p>
                      <p>
                        Assinada em:{" "}
                        {formatInstant(signatureResult.signature.signed_at)}
                      </p>
                      <p>
                        Registro de horário:{" "}
                        {signatureResult.signature.timestamp_authority || "-"}
                      </p>
                      <p>
                        Situação da verificação:{" "}
                        {signatureResult.signature.verification_mode
                          ? (SIGNATURE_VERIFICATION_MODE_LABEL[
                              signatureResult.signature.verification_mode
                            ] ?? signatureResult.signature.verification_mode)
                          : "-"}
                      </p>
                      <p>
                        Abrangência:{" "}
                        {signatureResult.signature.proof_scope
                          ? (SIGNATURE_PROOF_SCOPE_LABEL[
                              signatureResult.signature.proof_scope
                            ] ?? signatureResult.signature.proof_scope)
                          : "-"}
                      </p>
                      <p>
                        Validade jurídica:{" "}
                        {signatureResult.signature.legal_assurance
                          ? (SIGNATURE_LEGAL_ASSURANCE_LABEL[
                              signatureResult.signature.legal_assurance
                            ] ?? signatureResult.signature.legal_assurance)
                          : "-"}
                      </p>
                      <p className="break-all">
                        Código da assinatura: {signatureResult.signature.hash}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="flex items-start gap-2 text-[var(--ds-color-warning)]">
                  <ShieldAlert className="mt-0.5 h-5 w-5" />
                  <p className="text-[13px] font-medium">
                    {mode === "evidence"
                      ? evidenceResult?.message || "Evidência não encontrada."
                      : signatureResult?.message ||
                        "Assinatura não encontrada."}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        ) : null}

        <p className="flex items-center gap-1 text-[11px] text-[var(--ds-color-text-muted)]">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Consulta pública oficial do SGS.
        </p>
      </div>
    </main>
  );
}
