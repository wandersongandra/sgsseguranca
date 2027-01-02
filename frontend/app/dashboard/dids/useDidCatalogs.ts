'use client';
import { logger } from '@/lib/logger';

import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { companiesService, type Company } from '@/services/companiesService';
import { didsService, type DidPerson } from '@/services/didsService';
import { sitesService, type Site } from '@/services/sitesService';
import { selectedTenantStore } from '@/lib/selectedTenantStore';
import { mergeSelectedRemovedOption } from '@/lib/removedCatalogOptions';
import type { UseFormGetValues } from 'react-hook-form';
import type { DidFormData } from './didForm.schema';
import { showApiError } from '@/lib/error-handler';

type UseDidCatalogsOptions = {
  selectedCompanyId: string;
  selectedSiteId: string;
  selectedResponsibleId: string;
  selectedParticipantIds: string[];
  initialCompanyId: string;
  isAdminGeral: boolean;
  storedSite?: {
    id?: string;
    nome: string;
    company_id?: string;
    deleted_at?: string | null;
  } | null;
  storedSiteId?: string | null;
  storedCompanyId?: string | null;
  getValues?: UseFormGetValues<DidFormData>;
  setValue: (
    name: 'company_id' | 'site_id' | 'responsavel_id' | 'participants',
    value: string | string[],
    options?: {
      shouldDirty?: boolean;
      shouldTouch?: boolean;
      shouldValidate?: boolean;
    },
  ) => void;
};

export function useDidCatalogs({
  selectedCompanyId,
  selectedSiteId,
  selectedResponsibleId,
  selectedParticipantIds,
  initialCompanyId,
  isAdminGeral,
  storedSite,
  storedSiteId,
  storedCompanyId,
  getValues,
  setValue,
}: UseDidCatalogsOptions) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [sitesLoadedCompanyId, setSitesLoadedCompanyId] = useState<string | null>(null);
  const [users, setUsers] = useState<DidPerson[]>([]);

  useEffect(() => {
    let cancelled = false;

    async function loadCompanies() {
      try {
        let companiesData: Company[] = [];
        try {
          const companiesPage = await companiesService.findPaginated({
            page: 1,
            limit: 100,
          });
          companiesData = companiesPage.data;
          if (companiesPage.lastPage > 1) {
            toast.warning(
              'A lista de empresas foi limitada aos primeiros 100 registros.',
            );
          }
        } catch {
          companiesData = [];
        }

        if (cancelled) {
          return;
        }

        setCompanies(companiesData);

        if (!initialCompanyId && companiesData.length === 1) {
          setValue('company_id', companiesData[0]!.id, {
            shouldValidate: true,
          });
        }
      } catch {
        if (!cancelled) {
          setCompanies([]);
        }
      }
    }

    void loadCompanies();

    return () => {
      cancelled = true;
    };
  }, [initialCompanyId, setValue]);

  useEffect(() => {
    let cancelled = false;

    async function loadCompanySites() {
      if (!selectedCompanyId) {
        setSites([]);
        setSitesLoadedCompanyId(null);
        return;
      }

      const selectedCompany = companies.find(
        (company) => company.id === selectedCompanyId,
      );

      if (isAdminGeral) {
        selectedTenantStore.set({
          companyId: selectedCompanyId,
          companyName: selectedCompany?.razao_social || 'Empresa selecionada',
        });
      }

      try {
        const sitesResult = await sitesService.findPaginated({
          page: 1,
          limit: 100,
          companyId: selectedCompanyId,
        });

        if (cancelled) {
          return;
        }

        setSites(sitesResult.data);
        setSitesLoadedCompanyId(selectedCompanyId);

        if (sitesResult.lastPage > 1) {
          toast.warning(
            'A lista de sites foi limitada aos primeiros 100 registros para manter performance.',
          );
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        setSites([]);
        logger.error('Erro ao carregar sites do DID:', error);
      }
    }

    void loadCompanySites();

    return () => {
      cancelled = true;
    };
  }, [companies, isAdminGeral, selectedCompanyId]);

  useEffect(() => {
    let cancelled = false;

    async function loadCompanyUsers() {
      if (!selectedCompanyId) {
        setUsers([]);
        return;
      }

      try {
        const usersData = await didsService.listAllPeople({
          companyId: selectedCompanyId,
          siteId: selectedSiteId || undefined,
        });

        if (cancelled) {
          return;
        }

        setUsers(usersData);
      } catch (error) {
        if (cancelled) {
          return;
        }
        setUsers([]);
        logger.error('Erro ao carregar catálogo de pessoas do DID:', error);
        showApiError(error, 'Não foi possível carregar a equipe disponível para o DID.');
      }
    }

    void loadCompanyUsers();

    return () => {
      cancelled = true;
    };
  }, [selectedCompanyId, selectedSiteId]);

  const activeCompanySites = useMemo(
    () => sites.filter((site) => site.company_id === selectedCompanyId),
    [selectedCompanyId, sites],
  );
  const filteredSites = useMemo(
    () =>
      mergeSelectedRemovedOption(
        activeCompanySites,
        storedSite,
        selectedSiteId,
        Boolean(
          selectedCompanyId && sitesLoadedCompanyId === selectedCompanyId,
        ),
        {
          companyId: selectedCompanyId,
          fallbackId: storedSiteId,
        },
      ),
    [
      activeCompanySites,
      selectedCompanyId,
      selectedSiteId,
      sitesLoadedCompanyId,
      storedSite,
      storedSiteId,
    ],
  );

  const filteredUsers = useMemo(() => users, [users]);

  // Reconcilia o <select> nativo depois que as opções carregam tarde e só
  // descarta o site_id quando o documento pertencia a outra empresa.
  useEffect(() => {
    const currentSiteId = getValues?.('site_id') ?? selectedSiteId;
    if (!currentSiteId) {
      return;
    }

    if (
      storedCompanyId &&
      selectedCompanyId &&
      storedCompanyId !== selectedCompanyId &&
      !filteredSites.some((site) => site.id === currentSiteId)
    ) {
      setValue('site_id', '', {
        shouldDirty: false,
        shouldTouch: false,
        shouldValidate: false,
      });
      return;
    }

    if (filteredSites.some((site) => site.id === currentSiteId)) {
      setValue('site_id', currentSiteId, {
        shouldDirty: false,
        shouldTouch: false,
        shouldValidate: false,
      });
    }
  }, [
    filteredSites,
    getValues,
    selectedCompanyId,
    selectedSiteId,
    setValue,
    storedCompanyId,
  ]);

  useEffect(() => {
    if (!selectedSiteId) {
      if (selectedResponsibleId) {
        setValue('responsavel_id', '', {
          shouldValidate: true,
        });
      }
      if (selectedParticipantIds.length > 0) {
        setValue('participants', [], {
          shouldValidate: true,
        });
      }
      return;
    }

    if (
      selectedResponsibleId &&
      !filteredUsers.some((user) => user.id === selectedResponsibleId)
    ) {
      setValue('responsavel_id', '', {
        shouldValidate: true,
      });
    }

    const nextParticipants = selectedParticipantIds.filter((participantId) =>
      filteredUsers.some((user) => user.id === participantId),
    );
    if (nextParticipants.length !== selectedParticipantIds.length) {
      setValue('participants', nextParticipants, {
        shouldValidate: true,
      });
    }
  }, [
    filteredUsers,
    selectedParticipantIds,
    selectedResponsibleId,
    selectedSiteId,
    setValue,
  ]);

  return {
    companies,
    filteredSites,
    filteredUsers,
  };
}
