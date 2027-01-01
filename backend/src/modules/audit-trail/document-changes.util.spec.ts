import { Pt } from '../pts/entities/pt.entity';
import { documentChanges } from './document-changes.util';

const ana = { id: 'ana', nome: 'Ana Sintética', email: 'ana@example.test' };
const bia = { id: 'bia', nome: 'Bia Sintética', email: 'bia@example.test' };

describe('mudança de documento na trilha de auditoria', () => {
  it('guarda só o que mudou, e das pessoas só o id', () => {
    const before = {
      titulo: 'PT 1',
      descricao: 'Antes',
      responsavel_id: 'ana',
      responsavel: ana,
      executantes: [ana],
    };
    const after = {
      titulo: 'PT 1',
      descricao: 'Depois',
      responsavel_id: 'bia',
      executantes: [bia, ana],
    };

    expect(documentChanges(Pt, before, after)).toEqual({
      before: {
        descricao: 'Antes',
        responsavel_id: 'ana',
        executantes: ['ana'],
      },
      after: {
        descricao: 'Depois',
        responsavel_id: 'bia',
        executantes: ['ana', 'bia'],
      },
    });
  });

  it('na criação, guarda o documento sem o nome e o e-mail de ninguém', () => {
    const { before, after } = documentChanges(Pt, undefined, {
      titulo: 'PT 1',
      responsavel_id: 'ana',
      responsavel: ana,
      executantes: [bia],
    });

    expect(before).toBeNull();
    expect(after).toEqual({
      titulo: 'PT 1',
      responsavel_id: 'ana',
      executantes: ['bia'],
    });
  });

  it('data igual em formatos diferentes não conta como mudança', () => {
    const start = new Date('2027-01-10T11:00:00.000Z');

    expect(
      documentChanges(
        Pt,
        { data_hora_inicio: start },
        { data_hora_inicio: start.toISOString() },
      ),
    ).toEqual({ before: {}, after: {} });
  });
});
