import React from 'react';
import { UserX } from 'lucide-react';
import type { RemovedUser } from '@/services/usersService';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/state';
import { ResponsiveDataList } from '@/components/ui/responsive-data-list';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import {
  CatalogMobileCard,
  catalogMobileActionClassName,
} from '../../components/CatalogMobileCard';

interface RemovedUsersTableProps {
  users: RemovedUser[];
  loading: boolean;
  onGdprErase: (id: string) => void;
}

const REMOVAL_DATE = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
});

function formatSiteNames(user: RemovedUser): string {
  if (user.sites && user.sites.length > 0) {
    return user.sites.map((site) => site.nome).join(', ');
  }
  return user.site?.nome || '—';
}

function formatRemovalDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '—' : REMOVAL_DATE.format(parsed);
}

export const RemovedUsersTable = React.memo(
  ({ users, loading, onGdprErase }: RemovedUsersTableProps) => {
    const emptyState = (
      <div className="p-6">
        <EmptyState
          title="Nenhuma pessoa removida pendente de anonimização"
          description="Não há colaboradores desligados aguardando anonimização neste recorte."
          compact
        />
      </div>
    );

    return (
      <ResponsiveDataList
        items={users}
        getKey={(user) => user.id}
        mobileClassName="grid min-w-0 gap-3 p-3"
        loading={
          loading && users.length === 0 ? (
            <div
              className="flex justify-center p-10"
              role="status"
              aria-label="Carregando pessoas removidas"
            >
              <div className="h-6 w-6 motion-safe:animate-spin rounded-full border-2 border-[var(--ds-color-action-primary)] border-t-transparent" />
            </div>
          ) : undefined
        }
        empty={!loading ? emptyState : undefined}
        desktop={() => (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Nome</TableHead>
                <TableHead>Função</TableHead>
                <TableHead>Obra</TableHead>
                <TableHead>Data de remoção</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell className="px-5 py-4 font-medium text-[var(--ds-color-text-primary)]">
                    {user.nome}
                  </TableCell>
                  <TableCell className="px-5 py-4 text-[var(--ds-color-text-secondary)]">
                    {user.funcao || '—'}
                  </TableCell>
                  <TableCell className="px-5 py-4 text-[var(--ds-color-text-secondary)]">
                    {formatSiteNames(user)}
                  </TableCell>
                  <TableCell className="px-5 py-4 text-[var(--ds-color-text-secondary)]">
                    {formatRemovalDate(user.deleted_at)}
                  </TableCell>
                  <TableCell className="px-5 py-4 text-right">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onGdprErase(user.id)}
                      className="text-[var(--ds-color-warning-fg)] hover:bg-[color:var(--ds-color-warning)]/10 hover:text-[var(--ds-color-warning-fg)]"
                    >
                      <UserX className="mr-1.5 h-4 w-4" />
                      Anonimizar (LGPD)
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        mobile={(user) => (
          <CatalogMobileCard
            title={user.nome}
            fields={[
              { label: 'Função', value: user.funcao || '—' },
              { label: 'Obra', value: formatSiteNames(user) },
              {
                label: 'Data de remoção',
                value: formatRemovalDate(user.deleted_at),
              },
            ]}
            actionsLabel={`Ações da pessoa removida ${user.nome}`}
            actions={
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onGdprErase(user.id)}
                className={cn(
                  catalogMobileActionClassName,
                  'min-h-11 text-[var(--ds-color-warning-fg)]',
                )}
              >
                <UserX className="h-4 w-4" /> Anonimizar (LGPD)
              </Button>
            }
          />
        )}
      />
    );
  },
);

RemovedUsersTable.displayName = 'RemovedUsersTable';
