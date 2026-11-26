import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Nomes do catálogo do PostgreSQL têm o tipo `name`. Agregados, viram `name[]`,
// que o driver `pg` entrega como texto ("{id,company_id}") e não como lista: o
// código que espera um array quebra só contra um banco real.
const UNCAST_NAME_ARRAY =
  /\b(?:array_agg\s*\(\s*(?:DISTINCT\s+)?|ARRAY\s*\(\s*SELECT\s+)(?:\w+\.)?(?:attname|conname|nspname|polname|policyname|relname|rolname|tgname|typname|indexname|tablename|column_name|table_name)\b(?!\s*::\s*text)/i;

// A 0150 converte a lista em texto dentro do próprio SQL (array_to_string).
const CONSUMED_INSIDE_SQL = ['1709000000150-enterprise-fk-indexes.ts'];

describe('listas de nomes lidas do catálogo nas migrations', () => {
  it('converte para text[] antes de devolver ao driver', () => {
    const directory = join(__dirname, 'migrations');
    const files = readdirSync(directory).filter(
      (file) => file.endsWith('.ts') && !CONSUMED_INSIDE_SQL.includes(file),
    );

    expect(files.length).toBeGreaterThan(300);
    expect(
      files.filter((file) =>
        UNCAST_NAME_ARRAY.test(readFileSync(join(directory, file), 'utf8')),
      ),
    ).toEqual([]);
  });
});
