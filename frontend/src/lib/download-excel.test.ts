import { AxiosError, AxiosHeaders } from 'axios';
import { toast } from 'sonner';
import api from './api';
import { downloadExcel } from './download-excel';

jest.mock('./api', () => ({
  __esModule: true,
  default: { get: jest.fn() },
  TIMEOUT_EXPORT: 1000,
}));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));

describe('downloadExcel', () => {
  it('mostra o motivo do servidor quando a planilha é recusada', async () => {
    const config = { headers: new AxiosHeaders() };
    jest.mocked(api.get).mockRejectedValue(
      new AxiosError('400', 'ERR_BAD_REQUEST', config, {}, {
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        config,
        // O Blob do jsdom não tem text(), que todo navegador tem.
        data: {
          text: () =>
            Promise.resolve(
              JSON.stringify({
                success: false,
                error: {
                  code: 'BAD_REQUEST',
                  message: 'Esta lista passa de 50.000 registros.',
                },
              }),
            ),
        },
      }),
    );

    await downloadExcel('/pts/export/excel', 'pts.xlsx');

    expect(toast.error).toHaveBeenCalledWith(
      'Esta lista passa de 50.000 registros.',
    );
  });
});
