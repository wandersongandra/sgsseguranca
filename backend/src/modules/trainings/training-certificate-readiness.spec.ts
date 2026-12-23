import {
  evaluateTrainingCertificateReadiness,
  INTERNAL_RECEIPT_NOTICE,
  TRAINING_CERTIFICATE_TITLE,
  TRAINING_RECEIPT_TITLE,
} from './training-certificate-readiness';

describe('evaluateTrainingCertificateReadiness (NR-1 item 1.7.1.1)', () => {
  const completeTraining = () => ({
    user_id: 'worker-1',
    user: { nome: 'Trabalhador Sintético' },
    conteudo_programatico: 'Normas de segurança, EPIs e procedimentos NR-35.',
    carga_horaria: 8,
    data_conclusao: '2026-12-12',
    local_realizacao: 'Centro de Treinamento — Obra Norte',
    instrutores: [
      { nome: 'Instrutor Sintético', qualificacao: 'Engenheiro SST CREA 0001' },
    ],
    responsavel_tecnico_id: 'tech-lead-1',
    responsavel_tecnico: { nome: 'Responsável Técnico Sintético' },
  });

  const completeSignatures = () => [
    { user_id: 'worker-1' },
    { user_id: 'tech-lead-1' },
  ];

  it('retorna CERTIFICADO DE TREINAMENTO sem pendências quando todos os requisitos da NR-1 (1.7.1.1) estão presentes', () => {
    const result = evaluateTrainingCertificateReadiness(
      completeTraining(),
      completeSignatures(),
    );

    expect(result).toEqual({
      eligibleForCertificate: true,
      missingFields: [],
      documentTitle: TRAINING_CERTIFICATE_TITLE,
      notice: null,
    });
    expect(result.documentTitle).toBe('CERTIFICADO DE TREINAMENTO');
  });

  it('retorna COMPROVANTE DE TREINAMENTO e lista exatamente o que falta quando tudo está vazio', () => {
    const result = evaluateTrainingCertificateReadiness(
      {
        user_id: 'worker-1',
        user: { nome: '   ' },
        conteudo_programatico: null,
        carga_horaria: null,
        data_conclusao: null,
        local_realizacao: '',
        instrutores: [],
        responsavel_tecnico_id: null,
      },
      [],
    );

    expect(result.eligibleForCertificate).toBe(false);
    expect(result.documentTitle).toBe(TRAINING_RECEIPT_TITLE);
    expect(result.documentTitle).toBe('COMPROVANTE DE TREINAMENTO');
    expect(result.notice).toBe(INTERNAL_RECEIPT_NOTICE);
    expect(result.notice).toBe(
      'Comprovante interno. Não substitui o certificado da NR-1 (1.7.1.1).',
    );
    expect(result.missingFields).toEqual([
      'Nome do trabalhador',
      'Assinatura do trabalhador',
      'Conteúdo programático',
      'Carga horária',
      'Data de conclusão',
      'Local de realização',
      'Nome e qualificação dos instrutores',
      'Assinatura do responsável técnico',
    ]);
  });

  it('aponta falta de qualificação quando um instrutor não tem qualificação preenchida', () => {
    const training = completeTraining();
    training.instrutores = [
      { nome: 'Instrutor A', qualificacao: 'Técnico SST' },
      { nome: 'Instrutor B', qualificacao: '   ' },
    ];

    const result = evaluateTrainingCertificateReadiness(
      training,
      completeSignatures(),
    );

    expect(result.eligibleForCertificate).toBe(false);
    expect(result.missingFields).toEqual([
      'Nome e qualificação dos instrutores',
    ]);
  });

  it('aponta falta da assinatura do responsável técnico mesmo quando responsavel_tecnico_id está preenchido', () => {
    const result = evaluateTrainingCertificateReadiness(completeTraining(), [
      { user_id: 'worker-1' },
    ]);

    expect(result.eligibleForCertificate).toBe(false);
    expect(result.missingFields).toEqual(['Assinatura do responsável técnico']);
  });

  it('aponta falta da assinatura do trabalhador quando apenas o responsável técnico assinou', () => {
    const result = evaluateTrainingCertificateReadiness(completeTraining(), [
      { user_id: 'tech-lead-1' },
    ]);

    expect(result.eligibleForCertificate).toBe(false);
    expect(result.missingFields).toEqual(['Assinatura do trabalhador']);
  });

  it('aponta falta de carga horária quando carga_horaria é zero ou negativa', () => {
    const training = completeTraining();
    training.carga_horaria = 0;

    const result = evaluateTrainingCertificateReadiness(
      training,
      completeSignatures(),
    );

    expect(result.eligibleForCertificate).toBe(false);
    expect(result.missingFields).toEqual(['Carga horária']);
  });
});
