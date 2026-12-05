import {
  doesDatabaseUrlRequireSsl,
  findNeonPoolerSetting,
  parseBooleanFlag,
  resolveDbSslOptions,
  stripDatabaseUrlSslMode,
} from './db-ssl.util';

describe('db-ssl.util', () => {
  describe('findNeonPoolerSetting', () => {
    const scheme = 'postgresql://';
    const direct = `${scheme}sgs_app:x@ep-example.sa-east-1.aws.neon.tech/db`;
    const pooled = `${scheme}sgs_app:x@ep-example-pooler.sa-east-1.aws.neon.tech/db`;

    it('aponta qual configuração usa o pooler', () => {
      expect(
        findNeonPoolerSetting([
          { name: 'principal', url: direct },
          { name: 'replica', url: pooled },
        ]),
      ).toBe('replica');
    });

    it('confere o host quando não há URL', () => {
      expect(
        findNeonPoolerSetting([
          {
            name: 'principal',
            url: undefined,
            host: 'EP-EXAMPLE-POOLER.SA-EAST-1.AWS.NEON.TECH',
          },
        ]),
      ).toBe('principal');
    });

    it('aceita endpoint direto, valores ausentes e outros provedores', () => {
      expect(
        findNeonPoolerSetting([
          { name: 'principal', url: direct, host: 'ignorado-pooler.neon.tech' },
          { name: 'replica', url: '' },
          { name: 'admin', host: 'db-pooler.example.com' },
        ]),
      ).toBeUndefined();
    });
  });

  describe('parseBooleanFlag', () => {
    it('interpreta string true/false e booleanos', () => {
      expect(parseBooleanFlag(true)).toBe(true);
      expect(parseBooleanFlag(false)).toBe(false);
      expect(parseBooleanFlag('true')).toBe(true);
      expect(parseBooleanFlag('TRUE')).toBe(true);
      expect(parseBooleanFlag(' false ')).toBe(false);
      expect(parseBooleanFlag(undefined)).toBe(false);
    });
  });

  describe('resolveDbSslOptions', () => {
    it('falha em producao quando SSL nao foi habilitado', () => {
      expect(() =>
        resolveDbSslOptions({
          isProduction: true,
          sslEnabled: false,
          sslCA: undefined,
          allowInsecure: false,
        }),
      ).toThrow('DATABASE_SSL=true');
    });

    it('bloqueia modo inseguro explicito em producao', () => {
      expect(() =>
        resolveDbSslOptions({
          isProduction: true,
          sslEnabled: false,
          sslCA: undefined,
          allowInsecure: true,
        }),
      ).toThrow('DATABASE_SSL_ALLOW_INSECURE');
    });

    it('usa validacao de certificado quando SSL esta habilitado', () => {
      expect(
        resolveDbSslOptions({
          isProduction: true,
          sslEnabled: true,
          sslCA: undefined,
          allowInsecure: false,
        }),
      ).toEqual({ rejectUnauthorized: true });
    });

    it('aplica CA customizado quando informado', () => {
      expect(
        resolveDbSslOptions({
          isProduction: true,
          sslEnabled: true,
          sslCA: 'cert',
          allowInsecure: false,
        }),
      ).toEqual({ rejectUnauthorized: true, ca: 'cert' });
    });
  });

  describe('doesDatabaseUrlRequireSsl', () => {
    it('detecta sslmode=require na URL', () => {
      expect(
        doesDatabaseUrlRequireSsl(
          'postgresql://user:pass@host:5432/db?sslmode=require',
        ),
      ).toBe(true);
    });

    it('detecta sslmode verify-ca/verify-full na URL', () => {
      expect(
        doesDatabaseUrlRequireSsl(
          'postgresql://user:pass@host:5432/db?sslmode=verify-ca',
        ),
      ).toBe(true);
      expect(
        doesDatabaseUrlRequireSsl(
          'postgresql://user:pass@host:5432/db?sslmode=verify-full',
        ),
      ).toBe(true);
    });

    it('trata prefer como TLS obrigatório após normalização segura', () => {
      expect(
        doesDatabaseUrlRequireSsl(
          'postgresql://user:pass@host:5432/db?sslmode=prefer',
        ),
      ).toBe(true);
    });

    it('detecta protocolo postgresqls', () => {
      expect(
        doesDatabaseUrlRequireSsl('postgresqls://user:pass@host:5432/db'),
      ).toBe(true);
    });

    it('retorna false quando a URL nao exige SSL', () => {
      expect(
        doesDatabaseUrlRequireSsl('postgresql://user:pass@host:5432/db'),
      ).toBe(false);
      expect(doesDatabaseUrlRequireSsl(undefined)).toBe(false);
    });
  });

  describe('stripDatabaseUrlSslMode', () => {
    it('remove sslmode para que a opção TLS explícita controle a conexão', () => {
      expect(
        stripDatabaseUrlSslMode(
          'postgresql://user:pass@host:5432/db?sslmode=prefer&application_name=sgs',
        ),
      ).toBe('postgresql://user:pass@host:5432/db?application_name=sgs');
    });
  });
});
