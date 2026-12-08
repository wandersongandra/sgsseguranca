import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Permission } from '@/lib/permissions';

function readDashboardSource(path: string) {
  return readFileSync(join(__dirname, path), 'utf8');
}

describe('dashboard accessibility and confirmation contracts', () => {
  it('keeps the DDS folder-copy control named for assistive technology', () => {
    const source = readDashboardSource('dds/page.tsx');
    expect(source).toContain('aria-label="Copiar caminho da pasta"');
  });

  it('keeps EPI management actions behind the management permission', () => {
    const source = readDashboardSource('epi-fichas/page.tsx');
    expect(source).toContain('hasPermission(Permission.CAN_MANAGE_EPI_ASSIGNMENTS)');
    expect(Permission.CAN_MANAGE_EPI_ASSIGNMENTS).toBeDefined();
    expect(source).toContain("canManageEpi && assignment.status === 'entregue'");
  });

  it('marks an expired EPI certificate with the danger treatment', () => {
    const source = readDashboardSource('epi-fichas/page.tsx');
    expect(source).toMatch(
      /resolveCaStatus\(assignment\.validade_ca\) === 'CA expirado' \? 'font-semibold text-\[var\(--ds-color-danger\)\]' : 'text-\[var\(--ds-color-success\)\]'/,
    );
  });

  it('announces the certificate validity in the mobile assignment card', () => {
    const source = readDashboardSource('epi-fichas/page.tsx');
    expect(source).toMatch(
      /<ResponsiveDataList[\s\S]*?items=\{assignments\}[\s\S]*?\(\{resolveCaStatus\(assignment\.validade_ca\)\}\)/,
    );
  });

  it('keeps an accessible name on the ARR table', () => {
    const source = readDashboardSource('arrs/page.tsx');
    expect(source).toContain('<Table className="min-w-[1040px]" aria-label="ARRs em tabela">');
  });

  it('uses application confirmation dialogs for checklist actions', () => {
    const source = readDashboardSource('checklists/page.tsx');
    expect(source).toContain("import { ConfirmModal } from '@/components/ui/confirm-modal'");
    expect(source).toContain('<ConfirmModal');
    expect(source).not.toMatch(/window\.(confirm|prompt)\s*\(/);
  });

  it('uses application confirmation dialogs for DDS actions', () => {
    const source = readDashboardSource('dds/page.tsx');
    expect(source).toContain('import { ConfirmModal } from "@/components/ui/confirm-modal"');
    expect(source).toContain('<ConfirmModal');
    expect(source).not.toMatch(/window\.(confirm|prompt)\s*\(/);
  });
});
