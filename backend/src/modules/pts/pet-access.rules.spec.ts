import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Pt } from './entities/pt.entity';
import type { PtAccess } from './entities/pt-acesso.entity';
import {
  assertPetAccessRecordingAllowed,
  assertPetNoWorkersInsideOnClose,
  validateAndBuildPetAccessRecord,
} from './pet-access.rules';

const basePet = {
  id: 'pt-1',
  company_id: 'emp-1',
  espaco_confinado: true,
  status: 'Aprovada',
  pdf_file_key: null,
  data_hora_inicio: new Date('2026-12-29T09:00:00-03:00'),
  data_hora_fim: new Date('2026-12-29T17:00:00-03:00'),
  supervisores_entrada: [{ id: 'sup-1', nome: 'Supervisor Um' }],
  vigias: [{ id: 'vig-1', nome: 'Vigia Um' }],
  executantes: [
    { id: 'exec-1', nome: 'João Operário', funcao: 'Caldeireiro' },
    { id: 'exec-2', nome: 'Maria Soldadora', funcao: 'Soldadora' },
  ],
} as unknown as Pt;

const mkAccess = (
  partial: Partial<PtAccess> & { id: string; tipo: PtAccess['tipo'] },
): PtAccess =>
  ({
    company_id: 'emp-1',
    pt_id: 'pt-1',
    registrado_por_id: 'vig-1',
    registrado_em: new Date('2026-12-29T09:10:00-03:00'),
    ...partial,
  }) as PtAccess;

describe('pet-access.rules', () => {
  const insideWindow = new Date('2026-12-29T10:00:00-03:00');

  describe('assertPetAccessRecordingAllowed', () => {
    it('aceita vigia ou supervisor de entrada listado enquanto PET Aprovada está na validade', () => {
      expect(() =>
        assertPetAccessRecordingAllowed(basePet, 'vig-1', insideWindow),
      ).not.toThrow();
      expect(() =>
        assertPetAccessRecordingAllowed(basePet, 'sup-1', insideWindow),
      ).not.toThrow();
    });

    it('recusa quem não é vigia nem supervisor da PET (inclusive executante ou admin não listado)', () => {
      expect(() =>
        assertPetAccessRecordingAllowed(basePet, 'exec-1', insideWindow),
      ).toThrow(ForbiddenException);
      expect(() =>
        assertPetAccessRecordingAllowed(basePet, 'terceiro', insideWindow),
      ).toThrow(ForbiddenException);
    });

    it('recusa PT comum ou PET fora de Aprovada, com PDF final ou fora da janela de validade', () => {
      expect(() =>
        assertPetAccessRecordingAllowed(
          { ...basePet, espaco_confinado: false },
          'vig-1',
          insideWindow,
        ),
      ).toThrow(BadRequestException);

      expect(() =>
        assertPetAccessRecordingAllowed(
          { ...basePet, status: 'Pendente' },
          'vig-1',
          insideWindow,
        ),
      ).toThrow(BadRequestException);

      expect(() =>
        assertPetAccessRecordingAllowed(
          { ...basePet, pdf_file_key: 'keys/final.pdf' },
          'vig-1',
          insideWindow,
        ),
      ).toThrow(ConflictException);

      expect(() =>
        assertPetAccessRecordingAllowed(
          basePet,
          'vig-1',
          new Date('2026-12-29T08:59:59-03:00'),
        ),
      ).toThrow(BadRequestException);

      expect(() =>
        assertPetAccessRecordingAllowed(
          basePet,
          'vig-1',
          new Date('2026-12-29T17:00:01-03:00'),
        ),
      ).toThrow(BadRequestException);
    });

    it('permite reconciliação de saída/correção após o vencimento ou status Expirada, bloqueando novas entradas e paradas', () => {
      const afterEnd = new Date('2026-12-29T17:30:00-03:00');
      const expiredPet = { ...basePet, status: 'Expirada' };

      expect(() =>
        assertPetAccessRecordingAllowed(basePet, 'vig-1', afterEnd, 'saida'),
      ).not.toThrow();
      expect(() =>
        assertPetAccessRecordingAllowed(
          basePet,
          'sup-1',
          afterEnd,
          'correcao',
        ),
      ).not.toThrow();
      expect(() =>
        assertPetAccessRecordingAllowed(expiredPet, 'vig-1', afterEnd, 'saida'),
      ).not.toThrow();
      expect(() =>
        assertPetAccessRecordingAllowed(
          expiredPet,
          'sup-1',
          afterEnd,
          'correcao',
        ),
      ).not.toThrow();

      expect(() =>
        assertPetAccessRecordingAllowed(basePet, 'vig-1', afterEnd, 'entrada'),
      ).toThrow(BadRequestException);
      expect(() =>
        assertPetAccessRecordingAllowed(
          expiredPet,
          'vig-1',
          afterEnd,
          'entrada',
        ),
      ).toThrow(BadRequestException);
      expect(() =>
        assertPetAccessRecordingAllowed(
          expiredPet,
          'vig-1',
          afterEnd,
          'parada',
        ),
      ).toThrow(BadRequestException);
      expect(() =>
        assertPetAccessRecordingAllowed(
          basePet,
          'vig-1',
          new Date('2026-12-29T08:59:59-03:00'),
          'saida',
        ),
      ).toThrow(BadRequestException);
      expect(() =>
        assertPetAccessRecordingAllowed(
          { ...expiredPet, pdf_file_key: 'keys/final.pdf' },
          'vig-1',
          afterEnd,
          'saida',
        ),
      ).toThrow(ConflictException);
    });
  });

  describe('validateAndBuildPetAccessRecord', () => {
    it('rejeita executante não vinculado à PET e aceita entrada válida com carimbo do servidor', () => {
      expect(() =>
        validateAndBuildPetAccessRecord({
          pt: basePet,
          existingAcessos: [],
          dto: { tipo: 'entrada', executante_id: 'desconhecido' },
          actorUserId: 'vig-1',
          now: insideWindow,
        }),
      ).toThrow(BadRequestException);

      const built = validateAndBuildPetAccessRecord({
        pt: basePet,
        existingAcessos: [],
        dto: {
          tipo: 'entrada',
          executante_id: 'exec-1',
          observacao: '  Com detector MX6  ',
        },
        actorUserId: 'vig-1',
        now: insideWindow,
      });
      expect(built).toMatchObject({
        company_id: 'emp-1',
        pt_id: 'pt-1',
        executante_id: 'exec-1',
        registrado_por_id: 'vig-1',
        tipo: 'entrada',
        observacao: 'Com detector MX6',
        registrado_em: insideWindow,
      });
    });

    it('impede entrar duas vezes e impedir sair sem ter entrado', () => {
      const a1 = mkAccess({
        id: 'a1',
        tipo: 'entrada',
        executante_id: 'exec-1',
      });
      expect(() =>
        validateAndBuildPetAccessRecord({
          pt: basePet,
          existingAcessos: [a1],
          dto: { tipo: 'entrada', executante_id: 'exec-1' },
          actorUserId: 'vig-1',
          now: insideWindow,
        }),
      ).toThrow(/já possui entrada/i);

      expect(() =>
        validateAndBuildPetAccessRecord({
          pt: basePet,
          existingAcessos: [],
          dto: { tipo: 'saida', executante_id: 'exec-2' },
          actorUserId: 'vig-1',
          now: insideWindow,
        }),
      ).toThrow(/Não há entrada em aberto/i);
    });

    it('bloqueia entradas após parada ou abandono até retomada, mas permite saída em abandono', () => {
      const entrada = mkAccess({
        id: 'a1',
        tipo: 'entrada',
        executante_id: 'exec-1',
        registrado_em: new Date('2026-12-29T09:05:00-03:00'),
      });
      const parada = mkAccess({
        id: 'a2',
        tipo: 'parada',
        motivo: 'Troca de turno',
        registrado_em: new Date('2026-12-29T10:00:00-03:00'),
      });

      expect(() =>
        validateAndBuildPetAccessRecord({
          pt: basePet,
          existingAcessos: [entrada, parada],
          dto: { tipo: 'entrada', executante_id: 'exec-2' },
          actorUserId: 'vig-1',
          now: insideWindow,
        }),
      ).toThrow(/retomada/i);

      const abandono = mkAccess({
        id: 'a3',
        tipo: 'abandono',
        motivo: 'Alarme de H2S',
        registrado_em: new Date('2026-12-29T10:15:00-03:00'),
      });

      expect(() =>
        validateAndBuildPetAccessRecord({
          pt: basePet,
          existingAcessos: [entrada, abandono],
          dto: { tipo: 'entrada', executante_id: 'exec-2' },
          actorUserId: 'sup-1',
          now: insideWindow,
        }),
      ).toThrow(/abandono/i);

      const saidaEvacuacao = validateAndBuildPetAccessRecord({
        pt: basePet,
        existingAcessos: [entrada, abandono],
        dto: { tipo: 'saida', executante_id: 'exec-1' },
        actorUserId: 'vig-1',
        now: insideWindow,
      });
      expect(saidaEvacuacao.tipo).toBe('saida');
    });

    it('exige motivo em parada/abandono/correção e valida consistência de correções', () => {
      expect(() =>
        validateAndBuildPetAccessRecord({
          pt: basePet,
          existingAcessos: [],
          dto: { tipo: 'parada', motivo: '  ' },
          actorUserId: 'vig-1',
          now: insideWindow,
        }),
      ).toThrow(BadRequestException);

      const e1 = mkAccess({
        id: 'e1',
        tipo: 'entrada',
        executante_id: 'exec-1',
        registrado_em: new Date('2026-12-29T09:05:00-03:00'),
      });
      const s1 = mkAccess({
        id: 's1',
        tipo: 'saida',
        executante_id: 'exec-1',
        registrado_em: new Date('2026-12-29T09:30:00-03:00'),
      });

      expect(() =>
        validateAndBuildPetAccessRecord({
          pt: basePet,
          existingAcessos: [e1, s1],
          dto: {
            tipo: 'correcao',
            referencia_acesso_id: 'nao-existe',
            motivo: 'Erro',
          },
          actorUserId: 'vig-1',
          now: insideWindow,
        }),
      ).toThrow(NotFoundException);

      // Corrigir entrada e1 antes de corrigir saída s1 quebraria consistência da linha do tempo
      expect(() =>
        validateAndBuildPetAccessRecord({
          pt: basePet,
          existingAcessos: [e1, s1],
          dto: {
            tipo: 'correcao',
            referencia_acesso_id: 'e1',
            motivo: 'Lançamento errado',
          },
          actorUserId: 'vig-1',
          now: insideWindow,
        }),
      ).toThrow(/Corrija primeiro os registros posteriores/i);

      // Corrigir a saída s1 é válido -> trabalhador volta a contar como dentro
      const corrSaida = validateAndBuildPetAccessRecord({
        pt: basePet,
        existingAcessos: [e1, s1],
        dto: {
          tipo: 'correcao',
          referencia_acesso_id: 's1',
          motivo: 'Saída registrada por engano',
        },
        actorUserId: 'vig-1',
        now: insideWindow,
      });
      expect(corrSaida.referencia_acesso_id).toBe('s1');

      // Reaplicar correção no mesmo alvo é bloqueado
      const corrRow = mkAccess({
        id: 'c1',
        tipo: 'correcao',
        referencia_acesso_id: 's1',
        motivo: 'Saída registrada por engano',
        registrado_em: new Date('2026-12-29T09:35:00-03:00'),
      });
      expect(() =>
        validateAndBuildPetAccessRecord({
          pt: basePet,
          existingAcessos: [e1, s1, corrRow],
          dto: {
            tipo: 'correcao',
            referencia_acesso_id: 's1',
            motivo: 'Duplicado',
          },
          actorUserId: 'vig-1',
          now: insideWindow,
        }),
      ).toThrow(/já foi corrigido/i);
    });
  });

  describe('assertPetNoWorkersInsideOnClose', () => {
    it('recusa encerramento com mensagem em português e contagem sem nomes de pessoas', () => {
      const e1 = mkAccess({
        id: 'e1',
        tipo: 'entrada',
        executante_id: 'exec-1',
      });
      const e2 = mkAccess({
        id: 'e2',
        tipo: 'entrada',
        executante_id: 'exec-2',
      });

      let singleErr: unknown;
      try {
        assertPetNoWorkersInsideOnClose(basePet, [e1]);
      } catch (err) {
        singleErr = err;
      }
      expect(singleErr).toBeInstanceOf(BadRequestException);
      expect((singleErr as Error).message).toBe(
        'Não é possível encerrar a PET enquanto houver 1 trabalhador dentro do espaço confinado.',
      );
      expect((singleErr as Error).message).not.toContain('João Operário');

      let pluralErr: unknown;
      try {
        assertPetNoWorkersInsideOnClose(basePet, [e1, e2]);
      } catch (err) {
        pluralErr = err;
      }
      expect((pluralErr as Error).message).toBe(
        'Não é possível encerrar a PET enquanto houver 2 trabalhadores dentro do espaço confinado.',
      );
      expect((pluralErr as Error).message).not.toContain('Maria Soldadora');

      const s1 = mkAccess({
        id: 's1',
        tipo: 'saida',
        executante_id: 'exec-1',
        registrado_em: new Date('2026-12-29T11:00:00-03:00'),
      });
      const s2 = mkAccess({
        id: 's2',
        tipo: 'saida',
        executante_id: 'exec-2',
        registrado_em: new Date('2026-12-29T11:01:00-03:00'),
      });
      expect(() =>
        assertPetNoWorkersInsideOnClose(basePet, [e1, e2, s1, s2]),
      ).not.toThrow();
    });
  });
});
