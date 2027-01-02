import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsOptional,
  IsUUID,
  MaxLength,
  Min,
  validateSync,
} from 'class-validator';
import { fieldLabel } from './field-label';
import { describeValidationErrors } from './validation-messages';

class SampleDto {
  @IsOptional()
  @MaxLength(5)
  descricao_atividade?: string;

  @IsOptional()
  @Min(1, { message: 'Informe ao menos uma hora.' })
  carga_horaria?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1)
  @IsUUID(undefined, { each: true })
  participants?: string[];

  @IsOptional()
  @IsEmail()
  email?: string;
}

const describeProblems = (values: object) =>
  describeValidationErrors(
    validateSync(Object.assign(new SampleDto(), values)),
  ).map(({ label, errors }) => [label, ...errors]);

describe('describeValidationErrors', () => {
  it('diz em português o que corrigir, com o limite da regra', () => {
    expect(
      describeProblems({
        descricao_atividade: 'texto longo',
        email: 'sem-arroba',
        participants: ['a', 'b'],
      }),
    ).toEqual([
      ['Descrição atividade', 'aceita no máximo 5 caracteres'],
      [
        'Participantes',
        'selecione uma opção válida',
        'aceita no máximo 1 item',
      ],
      ['E-mail', 'informe um e-mail válido'],
    ]);
  });

  it('mantém o texto escrito na classe', () => {
    expect(describeProblems({ carga_horaria: 0 })).toEqual([
      ['Carga horária', 'Informe ao menos uma hora.'],
    ]);
  });
});

describe('fieldLabel', () => {
  it.each([
    ['site_id', 'Obra'],
    ['acao_definitiva_prazo', 'Ação definitiva prazo'],
    ['risk_items[2].descricao', 'Riscos 3, descrição'],
    ['topicos[0].itens[4].peso_barreira', 'Tópicos 1, itens 5, peso barreira'],
    ['numeroCpf', 'Número CPF'],
  ])('%s vira "%s"', (path, label) => {
    expect(fieldLabel(path)).toBe(label);
  });
});
