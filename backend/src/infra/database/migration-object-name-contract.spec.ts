import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// O PostgreSQL recusa schema no nome de índice, constraint, trigger ou policy:
// o objeto herda o schema da tabela. Os testes de migration usam um
// QueryRunner falso e não pegam esse erro de sintaxe.
const SCHEMA_QUALIFIED_OBJECT_NAME =
  /\b(?:CREATE\s+(?:UNIQUE\s+)?INDEX(?:\s+CONCURRENTLY)?(?:\s+IF\s+NOT\s+EXISTS)?|ADD\s+CONSTRAINT|CREATE\s+(?:CONSTRAINT\s+)?TRIGGER|CREATE\s+POLICY)\s+(?:"?[A-Za-z_]\w*"?|"?\$\{\w+\}"?)\./i;

const MIGRATIONS_DIRECTORY = join(__dirname, 'migrations');

describe('nomes de objetos nas migrations', () => {
  it('não qualifica com schema o nome de índice, constraint, trigger ou policy', () => {
    const pattern = new RegExp(SCHEMA_QUALIFIED_OBJECT_NAME.source, 'gi');
    const offenders = readdirSync(MIGRATIONS_DIRECTORY)
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) =>
        Array.from(
          readFileSync(join(MIGRATIONS_DIRECTORY, file), 'utf8').matchAll(
            pattern,
          ),
          (match) => `${file}: ${match[0].replace(/\s+/g, ' ')}`,
        ),
      );

    expect(offenders).toEqual([]);
  });

  it.each([
    'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS public."UQ_x"',
    'CREATE INDEX\n  public."IDX_x"',
    'ADD CONSTRAINT "public"."FK_x"',
    'CREATE POLICY ${schema}."p"',
  ])('reconhece o erro em %j', (statement) => {
    expect(statement).toMatch(SCHEMA_QUALIFIED_OBJECT_NAME);
  });

  it.each([
    'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "UQ_x" ON public.t (a)',
    'CREATE INDEX IF NOT EXISTS idx_x ON public."t" (a)',
    'ADD CONSTRAINT "${constraint}" FOREIGN KEY (a) REFERENCES public.t (id)',
    'REINDEX INDEX CONCURRENTLY public."UQ_x"',
    'DROP INDEX CONCURRENTLY IF EXISTS public."UQ_x"',
  ])('aceita a forma válida %j', (statement) => {
    expect(statement).not.toMatch(SCHEMA_QUALIFIED_OBJECT_NAME);
  });
});
