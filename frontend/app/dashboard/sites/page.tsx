'use client';
import { logger } from '@/lib/logger';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLatestRequest } from '@/hooks/useLatestRequest';
import { useDebounce } from '@/hooks/useDebounce';
import Link from 'next/link';
import { Building2, MapPinned, Pencil, Plus, QrCode, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { QRCodeCanvas } from 'qrcode.react';
import { sitesService, Site } from '@/services/sitesService';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button, buttonVariants } from '@/components/ui/button';

import { EmptyState, ErrorState, InlineLoadingState } from '@/components/ui/state';
import { PaginationControls } from '@/components/PaginationControls';
import { ListPageLayout } from '@/components/layout';
import { cn } from '@/lib/utils';
import { safeToLocaleDateString } from '@/lib/date/safeFormat';
import { ResponsiveDataList } from '@/components/ui/responsive-data-list';
import { ModalBody, ModalFrame, ModalHeader } from '@/components/ui/modal-frame';
import { runWithMutationLock } from '@/lib/mutation-lock';
import { handleApiError, showApiError } from '@/lib/error-handler';
import {
  CatalogMobileCard,
  catalogMobileActionClassName,
} from '../components/CatalogMobileCard';
import { formatCountLabel } from '@/lib/count-label';

const inputClassName =
  'w-full rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-base)] px-3 py-2.5 text-sm text-[var(--ds-color-text-primary)] motion-safe:transition-all motion-safe:duration-[var(--ds-motion-base)] focus:border-[var(--ds-color-focus)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-color-focus-ring)]';

export default function SitesPage() {
  const [sites, setSites] = useState<Site[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDebounce(searchTerm);
  const [qrSiteId, setQrSiteId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);
  const deleteMutationLock = useRef(false);

  const handlePrevPage = useCallback(() => {
    setPage((current) => Math.max(1, current - 1));
  }, [setPage]);

  const handleNextPage = useCallback(() => {
    setPage((current) => Math.min(lastPage, current + 1));
  }, [lastPage, setPage]);

  const beginSitesRequest = useLatestRequest();
  const loadSites = useCallback(async () => {
    const isLatest = beginSitesRequest();
    try {
      setLoading(true);
      setLoadError(null);
      const response = await sitesService.findPaginated({
        page,
        limit: 10,
        search: deferredSearchTerm || undefined,
      });
      if (!isLatest()) return;
      setSites(response.data);
      setTotal(response.total);
      setLastPage(response.lastPage);
    } catch (error) {
      if (!isLatest()) return;
      logger.error('Erro ao carregar sites:', error);
      setLoadError('Não foi possível carregar a lista de obras/setores.');
      showApiError(error, 'Erro ao carregar lista de obras/setores.');
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [beginSitesRequest, deferredSearchTerm, page]);

  useEffect(() => {
    void loadSites();
  }, [loadSites]);

  async function handleDelete(id: string) {
    if (!confirm('Tem certeza que deseja excluir esta obra/setor?')) {
      return;
    }

    await runWithMutationLock(deleteMutationLock, async () => {
      try {
        await sitesService.delete(id);
        toast.success('Obra/Setor excluído com sucesso');
        if (sites.length === 1 && page > 1) {
          setPage((current) => current - 1);
          return;
        }
        void loadSites();
      } catch (error) {
        logger.error('Erro ao excluir site:', error);
        handleApiError(error, 'Excluir obra/setor');
      }
    });
  }

  const summary = useMemo(
    () => ({
      total,
      visiveis: sites.length,
      comCidade: sites.filter((site) => Boolean(site.cidade)).length,
    }),
    [sites, total],
  );

  const qrUrl = qrSiteId
    ? `${typeof window !== 'undefined' ? window.location.origin : ''}/verify?siteId=${qrSiteId}&flow=dds`
    : '';

  if (loadError) {
    return (
      <ErrorState
        title="Falha ao carregar obras/setores"
        description={loadError}
        action={
          <Button type="button" onClick={() => void loadSites()}>
            Tentar novamente
          </Button>
        }
      />
    );
  }

  return (
    <>
      <ListPageLayout
        eyebrow="Estrutura de campo"
        title="Obras/Setores"
        description="Gerencie as obras e setores usados nos fluxos de campo, mobilização e DDS."
        icon={<MapPinned className="h-5 w-5" />}
        actions={
          <Link href="/dashboard/sites/new" className={buttonVariants()}>
            <Plus className="mr-2 h-4 w-4" />
            Nova obra/setor
          </Link>
        }
        metrics={
          loading && sites.length === 0
            ? []
            : [
          {
            label: 'Total cadastrado',
            value: summary.total,
            note: 'Obras e setores disponíveis no ambiente.',
          },
          {
            label: 'Resultados visíveis',
            value: summary.visiveis,
            note: 'Registros no recorte atual da busca.',
            tone: 'primary',
          },
          {
            label: 'Com cidade informada',
            value: summary.comCidade,
            note: 'Estruturas com localização mais completa.',
            tone: 'success',
          },
            ]
        }
        toolbarTitle="Base de obras/setores"
        toolbarDescription={`${formatCountLabel(total, 'obra/setor encontrado', 'obras/setores encontrados')} com busca por nome, cidade e UF.`}
        toolbarContent={
          <div className="ds-list-search">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ds-color-text-muted)]" />
            <input
              type="text"
              placeholder="Buscar obras/setores..."
              aria-label="Buscar obras ou setores por nome ou cidade"
              className={cn(inputClassName, 'pl-10')}
              value={searchTerm}
              onChange={(event) => {
                setSearchTerm(event.target.value);
                setPage(1);
              }}
            />
          </div>
        }
        footer={
          !loading && total > 0 ? (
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
        {loading && sites.length === 0 ? (
          <div className="p-6">
            <InlineLoadingState label="Carregando obras e setores..." />
          </div>
        ) : sites.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Nenhuma obra/setor encontrada"
              description={
                deferredSearchTerm
                  ? 'Nenhum resultado corresponde ao filtro aplicado.'
                  : 'Ainda não existem obras/setores cadastrados para este tenant.'
              }
              action={
                !deferredSearchTerm ? (
                  <Link
                    href="/dashboard/sites/new"
                    className={cn(buttonVariants(), 'inline-flex items-center')}
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    Nova obra/setor
                  </Link>
                ) : undefined
              }
            />
          </div>
        ) : (
          <ResponsiveDataList
            items={sites}
            getKey={(site) => site.id}
            mobileClassName="grid min-w-0 gap-3 p-3"
            desktop={() => (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Cidade/Estado</TableHead>
                <TableHead>Data de criação</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sites.map((site) => (
                <TableRow key={site.id}>
                  <TableCell className="font-medium text-[var(--ds-color-text-primary)]">
                    <div className="flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-[var(--ds-color-action-primary)]" />
                      <span>{site.nome}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-[var(--ds-color-text-secondary)]">
                    {site.cidade && site.estado
                      ? `${site.cidade}/${site.estado}`
                      : site.cidade || site.estado || '-'}
                  </TableCell>
                  <TableCell>{safeToLocaleDateString(site.created_at, 'pt-BR', undefined, '—')}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Link
                        href={`/dashboard/sites/edit/${site.id}`}
                        className={buttonVariants({ size: 'icon', variant: 'ghost' })}
                        title="Editar obra/setor"
                      >
                        <Pencil className="h-4 w-4" />
                      </Link>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        onClick={() => setQrSiteId(site.id)}
                        className="text-[var(--ds-color-text-secondary)]"
                        title="QR Code da obra"
                      >
                        <QrCode className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        onClick={() => handleDelete(site.id)}
                        className="text-[var(--ds-color-danger)] hover:bg-[color:var(--ds-color-danger)]/10 hover:text-[var(--ds-color-danger)]"
                        title="Excluir obra/setor"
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
            mobile={(site) => (
              <CatalogMobileCard
                title={site.nome}
                description={site.cidade && site.estado ? `${site.cidade}/${site.estado}` : site.cidade || site.estado || 'Localização não informada'}
                fields={[{ label: 'Data de criação', value: safeToLocaleDateString(site.created_at, 'pt-BR', undefined, '—') }]}
                actionsLabel={`Ações da obra ou setor ${site.nome}`}
                actions={
                  <>
                    <Link href={`/dashboard/sites/edit/${site.id}`} className={cn(buttonVariants({ size: 'sm', variant: 'outline' }), catalogMobileActionClassName, 'min-h-11')}>
                      <Pencil className="h-4 w-4" /> Editar
                    </Link>
                    <Button type="button" size="sm" variant="outline" onClick={() => setQrSiteId(site.id)} className={cn(catalogMobileActionClassName, 'min-h-11')}>
                      <QrCode className="h-4 w-4" /> QR Code
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => handleDelete(site.id)} className={cn(catalogMobileActionClassName, 'min-h-11 text-[var(--ds-color-danger)]')}>
                      <Trash2 className="h-4 w-4" /> Excluir
                    </Button>
                  </>
                }
              />
            )}
          />
        )}
      </ListPageLayout>

      <ModalFrame isOpen={Boolean(qrSiteId)} onClose={() => setQrSiteId(null)} shellClassName="max-w-md">
        <ModalHeader
          title="QR Code da obra"
          description="Escaneie para acessar o fluxo de DDS/Checklist sem login."
          icon={<QrCode className="h-5 w-5" />}
          onClose={() => setQrSiteId(null)}
        />
        <ModalBody className="flex flex-col items-center gap-4">
          <QRCodeCanvas value={qrUrl} size={220} includeMargin className="max-w-full" />
          <div className="w-full min-w-0 break-all rounded-[var(--ds-radius-md)] bg-[color:var(--ds-color-surface-muted)]/45 p-3 text-xs text-[var(--ds-color-text-secondary)]">
            {qrUrl}
          </div>
        </ModalBody>
      </ModalFrame>
    </>
  );
}


