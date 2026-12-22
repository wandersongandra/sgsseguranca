import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SRC = join(__dirname, '..', '..', '..');

/**
 * Entidades em que a pessoa removida tem mesmo de sumir: acesso, vínculo com a
 * obra, convite de assinatura em aberto e o próprio cadastro.
 */
const USER_TARGET_ALLOWED = [
  'infra/mail/entities/mail-log.entity.ts',
  'modules/auth/entities/user-mfa-credential.entity.ts',
  'modules/auth/entities/user-mfa-recovery-code.entity.ts',
  'modules/auth/entities/user-session.entity.ts',
  'modules/companies/entities/company.entity.ts',
  'modules/dds/entities/dds-signature-invite.entity.ts',
  'modules/profiles/entities/profile.entity.ts',
  'modules/rbac/entities/user-role.entity.ts',
  'modules/users/entities/user-site.entity.ts',
];

function listEntityFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return listEntityFiles(path);
    }
    return entry.name.endsWith('.entity.ts') ? [path] : [];
  });
}

describe('pessoa citada em documento', () => {
  it('toda entidade que registra um fato aponta para DocumentUser', () => {
    const targetingUser = listEntityFiles(SRC)
      .filter((path) => /\(\) => User\b/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path).split(sep).join('/'))
      .sort();

    // Entidade nova aqui? Se ela registra um fato (documento, assinatura,
    // treinamento), a relação é com DocumentUser: com User, quem sai da empresa
    // some do documento.
    expect(targetingUser).toEqual(USER_TARGET_ALLOWED);
  });
});
