import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import type { ArgumentMetadata } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { UploadPhotographicReportImagesDto } from '../../modules/photographic-reports/dto/upload-photographic-report-images.dto';
import { UpdateAiConsentDto } from '../../modules/users/dto/update-ai-consent.dto';
import { EditOf } from '../dto/edit-of';
import { createGlobalValidationPipe } from './request-pipeline';
import { inspectImplicitCoercion } from './strict-coercion-validation.pipe';

class ItemDto {
  @IsString()
  descricao!: string;

  @IsOptional()
  @IsBoolean()
  critico?: boolean;
}

class SampleDto {
  @IsString()
  nome!: string;

  @IsOptional()
  @IsInt()
  quantidade?: number;

  @IsOptional()
  @IsBoolean()
  ativo?: boolean;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  obrigatorio?: boolean;

  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => ItemDto)
  itens?: ItemDto[];

  @IsOptional()
  @IsObject()
  metadados?: Record<string, unknown>;
}

class ListQueryDto {
  @IsOptional()
  @IsInt()
  page?: number;

  @IsOptional()
  @IsString()
  search?: string;
}

type ErrorBody = {
  message: string;
  errors: Array<{ field: string; label: string; errors: string[] }>;
};

const body = (metatype: ArgumentMetadata['metatype']): ArgumentMetadata => ({
  type: 'body',
  metatype,
  data: '',
});

async function rejection(promise: Promise<unknown>): Promise<ErrorBody> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BadRequestException) {
      return error.getResponse() as ErrorBody;
    }
    throw error;
  }
  throw new Error('A validação deveria ter recusado o payload.');
}

describe('StrictCoercionValidationPipe (pipe global da API)', () => {
  const pipe = createGlobalValidationPipe();

  it('recusa objeto em campo de texto em vez de gravar "[object Object]"', async () => {
    const response = await rejection(
      pipe.transform({ nome: { $gt: '' } }, body(SampleDto)),
    );

    expect(response.message).toBe(
      'Dados inválidos — Nome: deve ser um texto, não um objeto',
    );
    expect(response.errors).toEqual([
      {
        field: 'nome',
        label: 'Nome',
        errors: ['deve ser um texto, não um objeto'],
      },
    ]);
  });

  it('aponta o caminho do campo aninhado que recebeu objeto', async () => {
    const response = await rejection(
      pipe.transform(
        { nome: 'Inspeção', itens: [{ descricao: 'ok' }, { descricao: {} }] },
        body(SampleDto),
      ),
    );

    expect(response.errors).toEqual([
      {
        field: 'itens[1].descricao',
        label: 'Itens 2, descrição',
        errors: ['deve ser um texto, não um objeto'],
      },
    ]);
  });

  it('recusa objeto em campo numérico', async () => {
    const response = await rejection(
      pipe.transform({ nome: 'x', quantidade: { a: 1 } }, body(SampleDto)),
    );

    expect(response.message).toContain(
      'Quantidade: deve ser um número, não um objeto',
    );
  });

  it.each([
    ['false', false],
    ['true', true],
    ['0', false],
    ['1', true],
    [' FALSE ', false],
    [0, false],
    [1, true],
    [false, false],
    [true, true],
  ])('converte o booleano %p para %p', async (raw, expected) => {
    const result = (await pipe.transform(
      { nome: 'x', ativo: raw, obrigatorio: raw },
      body(SampleDto),
    )) as SampleDto;

    expect(result.ativo).toBe(expected);
    expect(result.obrigatorio).toBe(expected);
  });

  it('corrige booleanos dentro de listas aninhadas', async () => {
    const result = (await pipe.transform(
      { nome: 'x', itens: [{ descricao: 'a', critico: 'false' }] },
      body(SampleDto),
    )) as SampleDto;

    expect(result.itens?.[0]?.critico).toBe(false);
  });

  it.each([['sim'], ['yes'], [2], [{}], [{ $ne: false }]])(
    'recusa %p onde o DTO espera booleano',
    async (raw) => {
      const response = await rejection(
        pipe.transform({ nome: 'x', ativo: raw }, body(SampleDto)),
      );

      expect(response.message).toContain(
        'Ativo: deve ser verdadeiro ou falso (true ou false)',
      );
    },
  );

  it('mantém objetos livres onde o DTO aceita objeto', async () => {
    const metadados = { origem: { sistema: 'importador', versao: 2 } };
    const result = (await pipe.transform(
      { nome: 'x', metadados },
      body(SampleDto),
    )) as SampleDto;

    expect(result.metadados).toEqual(metadados);
  });

  it('continua convertendo números da query string', async () => {
    const result = (await pipe.transform(
      { page: '2', search: 'andaime' },
      { type: 'query', metatype: ListQueryDto, data: '' },
    )) as ListQueryDto;

    expect(result.page).toBe(2);
    expect(result.search).toBe('andaime');
  });

  it('continua recusando campos fora do DTO', async () => {
    const response = await rejection(
      pipe.transform({ nome: 'x', inesperado: true }, body(SampleDto)),
    );

    expect(response.message).toContain(
      'Inesperado: não é um campo aceito aqui',
    );
  });

  it('lê "false" do formulário multipart do relatório fotográfico como false', async () => {
    const asFalse = (await pipe.transform(
      { client_reencoded: 'false' },
      body(UploadPhotographicReportImagesDto),
    )) as UploadPhotographicReportImagesDto;
    const asTrue = (await pipe.transform(
      { client_reencoded: 'true' },
      body(UploadPhotographicReportImagesDto),
    )) as UploadPhotographicReportImagesDto;

    expect(asFalse.client_reencoded).toBe(false);
    expect(asTrue.client_reencoded).toBe(true);
  });

  it('não concede o consentimento de IA a partir de "false" nem de objeto', async () => {
    const revoked = (await pipe.transform(
      { consent: 'false' },
      body(UpdateAiConsentDto),
    )) as UpdateAiConsentDto;
    expect(revoked.consent).toBe(false);

    const response = await rejection(
      pipe.transform({ consent: { $gt: '' } }, body(UpdateAiConsentDto)),
    );
    expect(response.message).toContain(
      'Consent: deve ser verdadeiro ou falso (true ou false)',
    );
  });
});

class FormItemDto {
  @IsString()
  descricao!: string;

  @IsOptional()
  @IsNumber()
  temperatura?: number | null;
}

class FormDto {
  @IsString()
  @IsNotEmpty()
  titulo!: string;

  @IsDateString()
  data!: string;

  @IsInt()
  quantidade!: number;

  @IsOptional()
  @IsString()
  observacoes?: string;

  @IsOptional()
  @IsDateString()
  prazo?: string | null;

  @IsOptional()
  @IsUUID()
  site_id?: string | null;

  @IsOptional()
  @IsNumber()
  temperatura?: number | null;

  @IsOptional()
  @IsIn(['baixo', 'alto'])
  nivel?: string | null;

  @IsOptional()
  @IsBoolean()
  ativo?: boolean | null;

  @IsOptional()
  @IsIn(['', 'sim'])
  resposta?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === '' ? undefined : value,
  )
  @IsUUID()
  auditado_por_id?: string;

  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => FormItemDto)
  itens?: FormItemDto[];

  @IsOptional()
  @IsObject()
  extra?: Record<string, unknown>;
}

class EditFormDto extends EditOf(FormDto) {}

describe('campo em branco no corpo', () => {
  const pipe = createGlobalValidationPipe();
  const filled = { titulo: 'x', data: '2027-01-02', quantidade: 1 };
  const save = (fields: object, type: ArgumentMetadata['metatype'] = FormDto) =>
    pipe.transform(
      type === FormDto ? { ...filled, ...fields } : fields,
      body(type),
    );

  it.each(['prazo', 'site_id', 'temperatura', 'nivel', 'ativo'])(
    '%s, opcional, chega como "sem valor"',
    async (field) => {
      await expect(save({ [field]: '' })).resolves.toHaveProperty(field, null);
      await expect(save({ [field]: '  ' })).resolves.toHaveProperty(
        field,
        null,
      );
      // Na edição, é assim que a pessoa apaga o que estava gravado.
      await expect(save({ [field]: '' }, EditFormDto)).resolves.toHaveProperty(
        field,
        null,
      );
    },
  );

  it.each(['data', 'quantidade', 'titulo'])(
    '%s, obrigatório, é recusado no cadastro e na edição',
    async (field) => {
      for (const type of [FormDto, EditFormDto]) {
        for (const value of ['', null]) {
          const response = await rejection(save({ [field]: value }, type));
          expect(response.errors).toEqual([
            {
              field,
              label: field.charAt(0).toUpperCase() + field.slice(1),
              errors: ['não pode ficar em branco'],
            },
          ]);
        }
      }
    },
  );

  it('na edição, o campo que não veio continua fora', async () => {
    await expect(save({ titulo: 'novo' }, EditFormDto)).resolves.toEqual({
      titulo: 'novo',
    });
  });

  it('o texto em branco continua texto, e a opção vazia que existe também', async () => {
    await expect(
      save({ observacoes: '', resposta: '' }),
    ).resolves.toMatchObject({ observacoes: '', resposta: '' });
  });

  it('a conversão escrita na classe tem prioridade', async () => {
    const result = (await save({ auditado_por_id: '' })) as FormDto;
    expect(result.auditado_por_id).toBeUndefined();
  });

  it('vale dentro das listas, com o lugar certo no aviso', async () => {
    await expect(
      save({ itens: [{ descricao: 'a', temperatura: '' }] }),
    ).resolves.toMatchObject({ itens: [{ temperatura: null }] });

    const response = await rejection(
      save({ itens: [{ descricao: 'a' }, { temperatura: 20 }] }),
    );
    expect(response.message).toBe(
      'Dados inválidos — Itens 2, descrição: não pode ficar em branco',
    );
  });

  it('não muda a query string', async () => {
    await expect(
      pipe.transform(
        { page: '' },
        { type: 'query', metatype: ListQueryDto, data: '' },
      ),
    ).resolves.toEqual({ page: 0 });
  });

  it('aceita objeto livre com qualquer nome de campo', async () => {
    const extra = { constructor: 'x', vazio: '' };
    await expect(save({ extra })).resolves.toMatchObject({ extra });
  });
});

describe('inspectImplicitCoercion', () => {
  it('percorre payloads muito fundos sem recursão', () => {
    const deep = JSON.parse(
      `${'['.repeat(100_000)}${']'.repeat(100_000)}`,
    ) as unknown;

    expect(() => inspectImplicitCoercion(deep, deep)).not.toThrow();
  });

  it('não acusa nada quando o valor não muda de tipo', () => {
    const value = { nome: 'x', quantidade: 3, ativo: true, itens: [] };

    expect(inspectImplicitCoercion(value, { ...value })).toEqual({
      problems: [],
      corrections: [],
    });
  });
});
