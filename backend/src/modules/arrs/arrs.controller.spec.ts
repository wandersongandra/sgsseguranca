import { BadRequestException, GoneException } from '@nestjs/common';
import { ArrsController } from './arrs.controller';
import { ArrStatus } from './entities/arr.entity';

describe('ArrsController', () => {
  const arrsService = {
    generateFinalPdf: jest.fn(),
    updateStatus: jest.fn(),
  };

  let controller: ArrsController;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new ArrsController(arrsService as never);
  });

  it('retorna 410 no anexo manual de PDF final da ARR', () => {
    expect(() =>
      controller.attachFile('11111111-1111-4111-8111-111111111111'),
    ).toThrow(GoneException);
    expect(() =>
      controller.attachFile('11111111-1111-4111-8111-111111111111'),
    ).toThrow(/generate-final-pdf/);
  });

  it('repassa o userId ao gerar o PDF final no backend', async () => {
    arrsService.generateFinalPdf.mockResolvedValue({ generated: true });

    await controller.generateFinalPdf('11111111-1111-4111-8111-111111111111', {
      user: { sub: 'user-sub' },
    } as never);

    expect(arrsService.generateFinalPdf).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      'user-sub',
    );
  });

  it('aceita fallback para req.user.id ao gerar o PDF final no backend', async () => {
    arrsService.generateFinalPdf.mockResolvedValue({ generated: true });

    await controller.generateFinalPdf('11111111-1111-4111-8111-111111111111', {
      user: { id: 'user-id-fallback' },
    } as never);

    expect(arrsService.generateFinalPdf).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      'user-id-fallback',
    );
  });

  it('rejeita status inválido no endpoint de transição', () => {
    expect(() =>
      controller.updateStatus(
        '11111111-1111-4111-8111-111111111111',
        'invalido' as ArrStatus,
      ),
    ).toThrow(BadRequestException);
  });
});
