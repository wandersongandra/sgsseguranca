"use client";
import { logger } from "@/lib/logger";

import dynamic from "next/dynamic";
import { useCallback, useRef, useEffect, useState } from "react";
import { useLatestRequest } from "@/hooks/useLatestRequest";
import { useDebounce } from "@/hooks/useDebounce";
import Link from "next/link";
import {
  Training,
  TrainingBlockingUser,
  TrainingExpirySummary,
  trainingsService,
} from "@/services/trainingsService";
import {
  Calendar,
  Download,
  FileSpreadsheet,
  Mail,
  Pencil,
  Plus,
  Printer,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  User,
} from "lucide-react";
import { downloadExcel } from "@/lib/download-excel";
import { toast } from "sonner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PaginationControls } from "@/components/PaginationControls";
import { openPdfForPrint, openUrlInNewTab } from "@/lib/print-utils";
import {
  fetchTrainingPdf,
  issueTrainingFinalPdf,
  requireTrainingPdfAccess,
  TrainingPdfUnavailableError,
} from "@/lib/pdf/trainingGovernedPdfAccess";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  EmptyState,
  ErrorState,
  InlineLoadingState,
} from "@/components/ui/state";
import { InlineCallout } from "@/components/ui/inline-callout";
import { ListPageLayout } from "@/components/layout";
import { cn } from "@/lib/utils";
import { StatusPill, type StatusTone } from "@/components/ui/status-pill";
import {
  daysUntilCivilDate,
  safeToLocaleDateString,
} from "@/lib/date/safeFormat";
import { getBrazilDateKey } from "@/lib/date/brazilCivilDate";
import { ResponsiveDataList } from "@/components/ui/responsive-data-list";
import { ConfirmModal } from "@/components/ui/confirm-modal";
import { useAuth } from "@/context/AuthContext";
import { Permission } from "@/lib/permissions";
import { TrainingMobileCard } from "./TrainingMobileCard";
import { formatCountLabel } from "@/lib/count-label";
import { showApiError } from "@/lib/error-handler";
const SendMailModal = dynamic(
  () =>
    import("@/components/SendMailModal").then((module) => module.SendMailModal),
  { ssr: false },
);

function getTrainingStatusTone(dataVencimento: string): StatusTone {
  const now = new Date();
  const expiry = new Date(dataVencimento);

  if (expiry.getTime() < now.getTime()) {
    return "danger";
  }

  const daysRemaining =
    (expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
  return daysRemaining <= 30 ? "warning" : "success";
}

export default function TrainingsPage() {
  const { hasPermission } = useAuth();
  const canManageTrainings = hasPermission(Permission.CAN_MANAGE_TRAININGS);
  const [trainings, setTrainings] = useState<Training[]>([]);
const timerRef = useRef<number | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const deferredSearchTerm = useDebounce(searchTerm);
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);

  const handlePrevPage = useCallback(() => {
    setPage((current) => Math.max(1, current - 1));
  }, [setPage]);

  const handleNextPage = useCallback(() => {
    setPage((current) => Math.min(lastPage, current + 1));
  }, [lastPage, setPage]);
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Training | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [isMailModalOpen, setIsMailModalOpen] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState<{
    name: string;
    filename: string;
    storedDocument?: {
      documentId: string;
      documentType: string;
    };
  } | null>(null);
  const [expirySummary, setExpirySummary] = useState<TrainingExpirySummary>({
    total: 0,
    expired: 0,
    expiringSoon: 0,
    valid: 0,
  });
  const [blockingUsers, setBlockingUsers] = useState<TrainingBlockingUser[]>(
    [],
  );

  const beginTrainingsRequest = useLatestRequest();
  const loadTrainings = useCallback(async () => {
    const isLatest = beginTrainingsRequest();
    setLoading(true);
    setLoadError(null);
    try {
      const paged = await trainingsService.findPaginated({ page, limit });
      if (!isLatest()) return;
      setTrainings(paged.data);
      setTotal(paged.total);
      setLastPage(paged.lastPage);
    } catch (error) {
      if (!isLatest()) return;
      logger.error("Erro ao carregar treinamentos:", error);
      setLoadError("Não foi possível carregar o monitor de treinamentos.");
      showApiError(error, "Não foi possível carregar os treinamentos.");
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [beginTrainingsRequest, page, limit]);

  const loadExpirySummary = useCallback(async () => {
    try {
      const summary = await trainingsService.getExpirySummary();
      setExpirySummary(summary);
    } catch (error) {
      logger.error("Erro ao carregar resumo de vencimentos:", error);
    }
  }, []);

  const loadBlockingUsers = useCallback(async () => {
    try {
      const pendingUsers = await trainingsService.getBlockingUsers();
      setBlockingUsers(pendingUsers);
    } catch (error) {
      logger.error("Erro ao carregar bloqueios de treinamentos:", error);
    }
  }, []);

  useEffect(() => {

    const timer = timerRef.current;


    return () => {

      if (timer) {

        clearTimeout(timer);

      }

    };

  }, []);

useEffect(() => {
    void loadTrainings();
  }, [loadTrainings]);

  useEffect(() => {
    void loadExpirySummary();
  }, [loadExpirySummary]);

  useEffect(() => {
    void loadBlockingUsers();
  }, [loadBlockingUsers]);

  const handleNotifyExpiring = useCallback(async () => {
    try {
      const result = await trainingsService.notifyExpiry(7);
      toast.success(
        `${formatCountLabel(result.notificationsCreated, "notificação enviada", "notificações enviadas")} para ${formatCountLabel(result.trainings, "treinamento", "treinamentos")}.`,
      );
      await loadTrainings();
      void loadExpirySummary();
      void loadBlockingUsers();
    } catch (error) {
      logger.error("Erro ao notificar vencimentos:", error);
      showApiError(error, "Não foi possível enviar alertas automáticos.");
    }
  }, [loadBlockingUsers, loadExpirySummary, loadTrainings]);

  const canIssueFinalPdf = (training: Training) =>
    canManageTrainings && !training.pdf_file_key;

  const handleIssueFinalPdf = async (training: Training) => {
    try {
      setPrintingId(training.id);
      const { blob } = await issueTrainingFinalPdf(training);
      openUrlInNewTab(URL.createObjectURL(blob));
      toast.success("PDF final do treinamento emitido e registrado.");
    } catch (error) {
      logger.error("Erro ao emitir PDF final do treinamento:", error);
      toast.error(
        error instanceof TrainingPdfUnavailableError
          ? error.message
          : "Não foi possível emitir o PDF final do treinamento.",
      );
    } finally {
      setPrintingId(null);
      void loadTrainings();
    }
  };

  const handleDownloadPdf = async (training: Training) => {
    try {
      setPrintingId(training.id);
      const { blob, filename } = await fetchTrainingPdf(training.id);
      const fileURL = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = fileURL;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(fileURL), 60_000);
      toast.success("PDF final oficial do treinamento baixado.");
    } catch (error) {
      logger.error("Erro ao gerar PDF:", error);
      toast.error(
        error instanceof TrainingPdfUnavailableError
          ? error.message
          : "PDF final do treinamento indisponível para download.",
      );
    } finally {
      setPrintingId(null);
    }
  };

  const handleSendEmail = async (training: Training) => {
    try {
      setPrintingId(training.id);
      const { filename, storedDocument } =
        await requireTrainingPdfAccess(training.id);

      setSelectedDoc({
        name: training.nome,
        filename,
        storedDocument,
      });
      setIsMailModalOpen(true);
    } catch (error) {
      logger.error("Erro ao enviar e-mail:", error);
      toast.error(
        error instanceof TrainingPdfUnavailableError
          ? error.message
          : "PDF final do treinamento indisponível para envio.",
      );
    } finally {
      setPrintingId(null);
    }
  };

  const handlePrint = async (training: Training) => {
    try {
      setPrintingId(training.id);
      const { blob } = await fetchTrainingPdf(training.id);
      const fileURL = URL.createObjectURL(blob);
      openPdfForPrint(fileURL, () => {
        toast.info(
          "Pop-up bloqueado. O PDF oficial foi aberto na mesma aba para impressão.",
        );
      });
      setTimeout(() => URL.revokeObjectURL(fileURL), 60_000);
    } catch (error) {
      logger.error("Erro ao imprimir:", error);
      toast.error(
        error instanceof TrainingPdfUnavailableError
          ? error.message
          : "PDF final do treinamento indisponível para impressão.",
      );
    } finally {
      setPrintingId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      await trainingsService.delete(deleteTarget.id);
      toast.success("Treinamento excluído com sucesso.");
      setDeleteTarget(null);
      await loadTrainings();
      void loadExpirySummary();
      void loadBlockingUsers();
    } catch (error) {
      logger.error("Erro ao excluir treinamento:", error);
      showApiError(error, "Erro ao excluir treinamento.");
    } finally {
      setDeleting(false);
    }
  };

  const filteredTrainings = trainings.filter((training) => {
    const term = deferredSearchTerm.toLowerCase();
    return (
      (training.nome ?? '').toLowerCase().includes(term) ||
      (training.user?.nome?.toLowerCase() || "").includes(term)
    );
  });

  const getStatusLabel = (vencimento: string) => {
    const days = daysUntilCivilDate(vencimento);

    if (days !== null && days < 0) return "Vencido";
    if (days !== null && days <= 30) return "Vence em breve";
    return "Válido";
  };

  const handleExportCsv = () => {
    const escapeCsv = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const header = [
      "Colaborador",
      "Treinamento",
      "Conclusão",
      "Vencimento",
      "Status",
    ];
    const rows = filteredTrainings.map((training) => [
      training.user?.nome || "Colaborador",
      training.nome,
      safeToLocaleDateString(training.data_conclusao, "pt-BR", undefined, "—"),
      safeToLocaleDateString(training.data_vencimento, "pt-BR", undefined, "—"),
      getStatusLabel(training.data_vencimento),
    ]);
    const csv = [header, ...rows]
      .map((row) => row.map(escapeCsv).join(";"))
      .join("\n");
    const blob = new Blob([`\uFEFF${csv}`], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `treinamentos_${getBrazilDateKey()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (loadError) {
    return (
      <ErrorState
        title="Falha ao carregar treinamentos"
        description={loadError}
        action={
          <Button type="button" onClick={loadTrainings}>
            Tentar novamente
          </Button>
        }
      />
    );
  }

  return (
    <>
      <ListPageLayout
        eyebrow="Validade e bloqueio"
        title="Monitor de Treinamentos"
        description="Controle validade de NRs, bloqueios operacionais e disparo de alertas automáticos."
        icon={<Calendar className="h-5 w-5" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                downloadExcel("/trainings/export/excel", "treinamentos.xlsx")
              }
              leftIcon={
                <FileSpreadsheet className="h-4 w-4 text-[var(--ds-color-success)]" />
              }
            >
              Exportar Excel
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleNotifyExpiring}
            >
              Notificar vencimentos
            </Button>
            <Link
              href="/dashboard/trainings/new"
              className={cn(
                buttonVariants({ size: "sm" }),
                "inline-flex items-center",
              )}
            >
              <Plus className="mr-2 h-4 w-4" />
              Registrar treinamento
            </Link>
          </div>
        }
        metrics={
          loading && trainings.length === 0
            ? []
            : [
          {
            label: "Treinamentos vencidos",
            value: expirySummary.expired,
            note: "Colaboradores em risco de bloqueio operacional.",
            tone: "danger",
          },
          {
            label: "Vencendo em breve",
            value: expirySummary.expiringSoon,
            note: "Janela de ação para renovação preventiva.",
            tone: "warning",
          },
          {
            label: "Treinamentos válidos",
            value: expirySummary.valid,
            note: "Capacitações regulares e sem vencimento próximo.",
            tone: "success",
          },
            ]
        }
        toolbarTitle="Treinamentos registrados"
        toolbarDescription={`${formatCountLabel(filteredTrainings.length, "resultado exibido", "resultados exibidos")} nesta página.`}
        toolbarContent={
          <div className="flex w-full flex-col gap-3 md:flex-row md:items-center md:justify-end">
            <div className="ds-list-search ds-list-search--wide min-w-[240px] flex-1 md:flex-none">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ds-color-text-muted)]" />
              <input
                type="text"
                placeholder="Buscar por treinamento ou colaborador"
                aria-label="Buscar treinamentos por nome do treinamento ou colaborador"
                className="w-full rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-base)] py-2 pl-10 pr-4 text-sm text-[var(--ds-color-text-primary)] focus:border-[var(--ds-color-focus)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-color-focus-ring)]"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportCsv}
            >
              <Download className="mr-2 h-4 w-4" />
              Exportar CSV
            </Button>
          </div>
        }
        footer={
          filteredTrainings.length > 0 ? (
            <PaginationControls
              page={page}
              lastPage={lastPage}
              total={total}
              onPrev={handlePrevPage}
              onNext={handleNextPage}
            />
          ) : null
        }
      >
        <div className="space-y-4">
          {loading && trainings.length === 0 ? (
            <div className="p-6">
              <InlineLoadingState label="Carregando monitor de treinamentos..." />
            </div>
          ) : null}

          {!loading && blockingUsers.length > 0 ? (
            <InlineCallout
              tone="danger"
              icon={<ShieldAlert className="h-4 w-4" />}
              title="Bloqueio operacional por treinamento pendente"
              description={`${formatCountLabel(blockingUsers.length, "colaborador está bloqueado", "colaboradores estão bloqueados")} para emissão de PT até regularização.`}
            />
          ) : null}

          {!loading && filteredTrainings.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="Nenhum treinamento encontrado"
                description={
                  searchTerm
                    ? "Nenhum resultado corresponde ao filtro aplicado."
                    : "Ainda não existem treinamentos registrados para este tenant."
                }
                action={
                  !searchTerm ? (
                    <Link
                      href="/dashboard/trainings/new"
                      className={cn(
                        buttonVariants(),
                        "inline-flex items-center",
                      )}
                    >
                      <Plus className="mr-2 h-4 w-4" />
                      Registrar treinamento
                    </Link>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <ResponsiveDataList
              items={filteredTrainings}
              getKey={(training) => training.id}
              mobileClassName="space-y-3 p-3"
              mobile={(training) => (
                <TrainingMobileCard
                  training={training}
                  statusLabel={getStatusLabel(training.data_vencimento)}
                  statusTone={getTrainingStatusTone(training.data_vencimento)}
                  busy={printingId === training.id}
                  onIssue={
                    canIssueFinalPdf(training)
                      ? (item) => void handleIssueFinalPdf(item)
                      : undefined
                  }
                  onPrint={(item) => void handlePrint(item)}
                  onDownload={(item) => void handleDownloadPdf(item)}
                  onEmail={(item) => void handleSendEmail(item)}
                  onDelete={setDeleteTarget}
                />
              )}
              desktop={() => (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Colaborador</TableHead>
                  <TableHead>Treinamento / NR</TableHead>
                  <TableHead>Conclusão</TableHead>
                  <TableHead>Vencimento</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredTrainings.map((training) => (
                  <TableRow key={training.id}>
                    <TableCell>
                      <div className="flex items-center space-x-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[color:var(--ds-color-action-primary)]/12 text-[var(--ds-color-action-primary)]">
                          <User className="h-4 w-4" />
                        </div>
                        <div>
                          <div className="font-medium text-[var(--ds-color-text-primary)]">
                            {training.user?.nome || "Colaborador"}
                          </div>
                          <div className="text-xs text-[var(--ds-color-text-muted)]">
                            ID {training.user_id.slice(0, 8)}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="font-medium text-[var(--ds-color-text-primary)]">
                        {training.nome}
                      </div>
                      {training.nr_codigo ? (
                        <div className="text-xs text-[var(--ds-color-text-muted)]">
                          {training.nr_codigo}
                        </div>
                      ) : null}
                      {training.certificate_readiness &&
                      !training.certificate_readiness.eligibleForCertificate ? (
                        <div className="mt-0.5 text-xs text-[var(--ds-color-text-muted)]">
                          Comprovante · falta:{' '}
                          {training.certificate_readiness.missingFields.join(
                            ', ',
                          )}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      {safeToLocaleDateString(
                        training.data_conclusao,
                        "pt-BR",
                        undefined,
                        "—",
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center space-x-2 text-[var(--ds-color-text-secondary)]">
                        <Calendar className="h-4 w-4" />
                        <span>
                          {safeToLocaleDateString(
                            training.data_vencimento,
                            "pt-BR",
                            undefined,
                            "—",
                          )}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusPill
                        tone={getTrainingStatusTone(training.data_vencimento)}
                      >
                        {getStatusLabel(training.data_vencimento)}
                      </StatusPill>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        {canIssueFinalPdf(training) ? (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            onClick={() => void handleIssueFinalPdf(training)}
                            disabled={printingId === training.id}
                            title="Emitir PDF final"
                            aria-label="Emitir PDF final"
                          >
                            <ShieldCheck className="h-4 w-4" />
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => handlePrint(training)}
                          disabled={printingId === training.id}
                          title="Imprimir"
                        >
                          <Printer className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => handleDownloadPdf(training)}
                          disabled={printingId === training.id}
                          title="Baixar PDF"
                        >
                          <Download className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => handleSendEmail(training)}
                          disabled={printingId === training.id}
                          title="Enviar por e-mail"
                        >
                          <Mail className="h-4 w-4" />
                        </Button>
                        <Link
                          href={`/dashboard/trainings/edit/${training.id}`}
                          className={buttonVariants({
                            size: "icon",
                            variant: "ghost",
                          })}
                          title="Editar treinamento"
                        >
                          <Pencil className="h-4 w-4" />
                        </Link>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => setDeleteTarget(training)}
                          title="Excluir treinamento"
                          className="text-[var(--ds-color-danger)] hover:bg-[color:var(--ds-color-danger)]/10 hover:text-[var(--ds-color-danger)]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
              )}
            />
          )}
        </div>
      </ListPageLayout>

      {selectedDoc ? (
        <SendMailModal
          isOpen={isMailModalOpen}
          onClose={() => {
            setIsMailModalOpen(false);
            setSelectedDoc(null);
          }}
          documentName={selectedDoc.name}
          filename={selectedDoc.filename}
          storedDocument={selectedDoc.storedDocument}
        />
      ) : null}
      <ConfirmModal open={Boolean(deleteTarget)} onClose={() => !deleting && setDeleteTarget(null)} onConfirm={() => void confirmDelete()} title="Excluir treinamento" description={`Tem certeza que deseja excluir ${deleteTarget?.nome || "este treinamento"}? Esta ação não pode ser desfeita.`} confirmLabel="Excluir" loading={deleting} />
    </>
  );
}
