import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SRC = join(__dirname, '..', '..');

/**
 * Entidades em que obras/sites removidos devem continuar ocultos:
 * vínculo estrutural da empresa e permissão/lotação de acesso do usuário.
 */
const SITE_TARGET_ALLOWED = [
  'modules/companies/entities/company.entity.ts',
  'modules/users/entities/user.entity.ts',
  'modules/users/entities/user-site.entity.ts',
];

function listEntityFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filePath = join(directory, entry.name);
    if (entry.isDirectory()) {
      return listEntityFiles(filePath);
    }
    return entry.name.endsWith('.entity.ts') ? [filePath] : [];
  });
}

function findEntitiesTargeting(targetName: string): string[] {
  const matcher = new RegExp(`\\(\\s*\\)\\s*=>\\s*${targetName}\\b`);
  return listEntityFiles(SRC)
    .filter((filePath) => matcher.test(readFileSync(filePath, 'utf8')))
    .map((filePath) => relative(SRC, filePath).split(sep).join('/'))
    .sort();
}

describe('itens de catálogo em documentos', () => {
  it('toda entidade que registra um fato aponta para DocumentSite', () => {
    expect(findEntitiesTargeting('Site')).toEqual(SITE_TARGET_ALLOWED);
  });

  it.each(['Risk', 'Epi', 'Tool', 'Machine', 'Activity'])(
    'nenhuma entidade aponta diretamente para %s (deve usar Document%s)',
    (entityName) => {
      expect(findEntitiesTargeting(entityName)).toEqual([]);
    },
  );

  it.each([
    {
      path: 'modules/sites/entities/site.entity.ts',
      docClass: 'DocumentSite',
      activeClass: 'Site',
      table: 'sites',
    },
    {
      path: 'modules/risks/entities/risk.entity.ts',
      docClass: 'DocumentRisk',
      activeClass: 'Risk',
      table: 'risks',
    },
    {
      path: 'modules/epis/entities/epi.entity.ts',
      docClass: 'DocumentEpi',
      activeClass: 'Epi',
      table: 'epis',
    },
    {
      path: 'modules/tools/entities/tool.entity.ts',
      docClass: 'DocumentTool',
      activeClass: 'Tool',
      table: 'tools',
    },
    {
      path: 'modules/machines/entities/machine.entity.ts',
      docClass: 'DocumentMachine',
      activeClass: 'Machine',
      table: 'machines',
    },
    {
      path: 'modules/activities/entities/activity.entity.ts',
      docClass: 'DocumentActivity',
      activeClass: 'Activity',
      table: 'activities',
    },
  ])(
    '$docClass é declarada antes de $activeClass com synchronize: false em $path',
    ({ path, docClass, activeClass, table }) => {
      const content = readFileSync(join(SRC, path), 'utf8');
      const docDecorator = `@Entity('${table}', { synchronize: false })`;
      const docIndex = content.indexOf(`export class ${docClass}`);
      const activeIndex = content.indexOf(`export class ${activeClass}`);

      expect(content).toContain(docDecorator);
      expect(docIndex).toBeGreaterThan(-1);
      expect(activeIndex).toBeGreaterThan(docIndex);
      expect(content).toMatch(
        new RegExp(
          `class ${docClass}[\\s\\S]*?@Column\\(\\{[\\s\\S]*?deleted_at[\\s\\S]*?\\}\\)`,
        ),
      );
    },
  );

  it('registra todas as entidades Document* no CommonModule', () => {
    const commonModuleContent = readFileSync(
      join(SRC, 'shared/common.module.ts'),
      'utf8',
    );
    for (const docClass of [
      'DocumentSite',
      'DocumentRisk',
      'DocumentEpi',
      'DocumentTool',
      'DocumentMachine',
      'DocumentActivity',
    ]) {
      expect(commonModuleContent).toContain(docClass);
    }
  });
});
