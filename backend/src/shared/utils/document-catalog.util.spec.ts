import { BadRequestException, NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import {
  assertActiveCatalogEntityId,
  assertActiveCatalogEntityIds,
} from './document-catalog.util';

describe('document-catalog.util', () => {
  it('rejeita com 400 quando um registro único foi removido do catálogo', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValueOnce({
        id: 'site-removed',
        deleted_at: new Date('2026-04-01T10:00:00.000Z'),
      }),
    };

    await expect(
      assertActiveCatalogEntityId(
        repo,
        'company-1',
        'site-removed',
        'Obra/setor',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.findOne).toHaveBeenCalledWith({
      where: { id: 'site-removed', company_id: 'company-1' },
      withDeleted: true,
    });
  });

  it('rejeita com 400 quando o registro tem status = false e checkStatus = true', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValueOnce({
        id: 'epi-inativo',
        status: false,
        deleted_at: null,
      }),
    };

    await expect(
      assertActiveCatalogEntityId(repo, 'company-1', 'epi-inativo', 'EPI', {
        checkStatus: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('não bloqueia registro com status = false quando checkStatus não é solicitado', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValueOnce({
        id: 'site-inativo',
        company_id: 'company-1',
        status: false,
        deleted_at: null,
      }),
    };

    await expect(
      assertActiveCatalogEntityId(
        repo,
        'company-1',
        'site-inativo',
        'Obra/setor',
      ),
    ).resolves.toBeNull();
  });

  it('preserva NotFoundException quando missingError = not_found e registro não existe', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValue(null),
    };

    await expect(
      assertActiveCatalogEntityId(repo, 'company-1', 'missing', 'EPI', {
        missingError: 'not_found',
        missingMessage: 'EPI não encontrado para esta empresa.',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejeita lista M2M com 400 quando algum item novo foi removido do catálogo', async () => {
    const repo = {
      find: jest.fn().mockResolvedValueOnce([
        { id: 'risk-active', deleted_at: null },
        {
          id: 'risk-removed',
          deleted_at: new Date('2026-04-01T10:00:00.000Z'),
        },
      ]),
    };

    await expect(
      assertActiveCatalogEntityIds(
        repo,
        'company-1',
        ['risk-active', 'risk-removed'],
        'Riscos',
      ),
    ).rejects.toThrow(
      'Riscos contém item(ns) removido(s) do catálogo e não pode(m) ser adicionado(s).',
    );
    expect(repo.find).toHaveBeenCalledWith({
      where: {
        id: In(['risk-active', 'risk-removed']),
        company_id: 'company-1',
      },
      withDeleted: true,
    });
  });

  it('aceita lista M2M ativa mesmo que algum item tenha status = false (comportamento preservado)', async () => {
    const repo = {
      find: jest
        .fn()
        .mockResolvedValueOnce([
          { id: 'risk-1', status: false, deleted_at: null },
        ]),
    };

    await expect(
      assertActiveCatalogEntityIds(repo, 'company-1', ['risk-1'], 'Riscos'),
    ).resolves.toBeUndefined();
  });
});
