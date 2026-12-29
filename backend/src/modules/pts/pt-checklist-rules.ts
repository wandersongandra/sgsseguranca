export type PtChecklistFieldName =
  | 'analise_risco_rapida_checklist'
  | 'recomendacoes_gerais_checklist'
  | 'trabalho_altura_checklist'
  | 'trabalho_eletrico_checklist'
  | 'trabalho_quente_checklist'
  | 'trabalho_espaco_confinado_checklist'
  | 'trabalho_escavacao_checklist';

export type PtCategoryFlagField =
  | 'trabalho_altura'
  | 'eletricidade'
  | 'trabalho_quente'
  | 'espaco_confinado'
  | 'escavacao';

export type PtQuestionKind =
  'control' | 'hazard' | 'informative' | 'conditional';

export type PtQuestionEvaluationStatus = 'released' | 'blocked' | 'unanswered';

export interface PtQuestionDependency {
  questionId: string;
  requiredWhenAnswer: string;
  notApplicableWhenAnswer: string;
  notApplicableBlockedReason: string;
}

export interface PtQuestionDefinition {
  checklist: PtChecklistFieldName;
  id: string;
  pergunta: string;
  kind: PtQuestionKind;
  allowNA?: boolean;
  optional?: boolean;
  section?: string;
  secao?: 'basica' | 'adicional';
  controlMeasureLabel?: string;
  controlViaNextQuestionId?: string;
  dependsOn?: PtQuestionDependency;
  requiresCategoryOnYes?: PtCategoryFlagField;
}

export interface PtChecklistItemLike {
  id?: string;
  pergunta?: string;
  section?: string;
  secao?: 'basica' | 'adicional';
  resposta?: string;
  justificativa?: string;
  anexo_nome?: string;
  anexo_ref?: string;
}

export interface PtChecklistSubjectLike {
  trabalho_altura?: boolean;
  eletricidade?: boolean;
  trabalho_quente?: boolean;
  espaco_confinado?: boolean;
  escavacao?: boolean;
  analise_risco_rapida_checklist?: PtChecklistItemLike[] | null;
  recomendacoes_gerais_checklist?: PtChecklistItemLike[] | null;
  trabalho_altura_checklist?: PtChecklistItemLike[] | null;
  trabalho_eletrico_checklist?: PtChecklistItemLike[] | null;
  trabalho_quente_checklist?: PtChecklistItemLike[] | null;
  trabalho_espaco_confinado_checklist?: PtChecklistItemLike[] | null;
  trabalho_escavacao_checklist?: PtChecklistItemLike[] | null;
}

export interface PtQuestionEvaluationResult {
  status: PtQuestionEvaluationStatus;
  kind: PtQuestionKind;
  blockerReason?: string;
  requiresControlMeasure?: boolean;
  controlMeasureLabel?: string;
  isOptional?: boolean;
  isLegacy?: boolean;
  countsInSummary: boolean;
}

export interface PtChecklistReadinessSummary {
  readyForChecklists: boolean;
  unansweredChecklistItems: number;
  adverseChecklistItems: number;
  hasRapidRiskBlocker: boolean;
  hasLegacyChecklistItems: boolean;
  blockers: string[];
}

export class PtChecklistValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PtChecklistValidationError';
  }
}

export const HOT_WORK_CONFINED_SPACE_CATEGORY_ERROR =
  'Marque a categoria Espaço confinado: serviço a quente dentro de espaço confinado segue a NR-33.';

export const PT_CHECKLIST_TITLES: Record<PtChecklistFieldName, string> = {
  analise_risco_rapida_checklist: 'Análise de Risco Rápida',
  recomendacoes_gerais_checklist: 'Recomendações Gerais',
  trabalho_altura_checklist: 'Trabalhos em Altura',
  trabalho_eletrico_checklist: 'Trabalhos Elétricos',
  trabalho_quente_checklist: 'Trabalhos a Quente',
  trabalho_espaco_confinado_checklist: 'Espaço Confinado',
  trabalho_escavacao_checklist: 'Escavação',
};

export const PT_CHECKLIST_FIELDS: readonly PtChecklistFieldName[] = [
  'analise_risco_rapida_checklist',
  'recomendacoes_gerais_checklist',
  'trabalho_altura_checklist',
  'trabalho_eletrico_checklist',
  'trabalho_quente_checklist',
  'trabalho_espaco_confinado_checklist',
  'trabalho_escavacao_checklist',
];

const PT_CHECKLIST_CATEGORY_MAP: Record<
  PtChecklistFieldName,
  PtCategoryFlagField | null
> = {
  analise_risco_rapida_checklist: null,
  recomendacoes_gerais_checklist: null,
  trabalho_altura_checklist: 'trabalho_altura',
  trabalho_eletrico_checklist: 'eletricidade',
  trabalho_quente_checklist: 'trabalho_quente',
  trabalho_espaco_confinado_checklist: 'espaco_confinado',
  trabalho_escavacao_checklist: 'escavacao',
};

export const LEGACY_PT_QUESTIONS: Readonly<
  Partial<Record<PtChecklistFieldName, Readonly<Record<string, string>>>>
> = {
  trabalho_altura_checklist: {
    proximidade_energia:
      'Atividade em altura está próxima a linhas/equipamentos energizados e foi realizado desligamento conforme NR-10 por profissionais autorizados?',
  },
  trabalho_quente_checklist: {
    atmosfera_explosiva:
      'Existe possibilidade de atmosfera explosiva? O trabalho é realizado em espaço fechado?',
  },
  trabalho_espaco_confinado_checklist: {
    pt_quente_emitida:
      'Se trabalhos a quente foram realizados no espaço confinado, foi emitida Permissão para Trabalhos a Quente?',
    espaco_vaporizado:
      'O espaço foi vaporizado? Se sim, foi permitido esfriar?',
    epi_especial:
      'São permitidas roupas/EPIs especiais (botas, uniformes químicos, óculos etc.)?',
    oxigenio_faixa:
      'O oxigênio estava pelo menos a 19,5% e não ultrapassou 23,5%?',
  },
};

const LEGACY_PT_QUESTIONS_MAP: ReadonlyMap<
  PtChecklistFieldName,
  ReadonlyMap<string, string>
> = new Map(
  (
    Object.entries(LEGACY_PT_QUESTIONS) as Array<
      [PtChecklistFieldName, Readonly<Record<string, string>> | undefined]
    >
  )
    .filter(
      (
        entry,
      ): entry is [PtChecklistFieldName, Readonly<Record<string, string>>] =>
        Boolean(entry[1]),
    )
    .map(([field, questions]) => [field, new Map(Object.entries(questions))]),
);

export const PT_CHECKLIST_CATALOG: Record<
  PtChecklistFieldName,
  readonly PtQuestionDefinition[]
> = {
  analise_risco_rapida_checklist: [
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'ciente_perigos_riscos',
      secao: 'basica',
      kind: 'control',
      pergunta:
        'Estou ciente dos perigos e riscos desta tarefa que vou realizar? Sei como lidar com eles para que não ocorram acidentes?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'competencia_qualificacao_treinamento',
      secao: 'basica',
      kind: 'control',
      pergunta:
        'Tenho as competências, o conhecimento, as qualificações, o treinamento e a experiência necessária para essa atividade?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'ferramentas_medidas_epi_adequados',
      secao: 'basica',
      kind: 'control',
      pergunta:
        'Tenho as ferramentas corretas, em bom estado, as medidas preventivas, o equipamento adequado e os equipamentos de proteção individual (EPI) para essa atividade?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'verificacao_preuso_equipamentos',
      secao: 'basica',
      kind: 'control',
      pergunta:
        'Verifiquei os equipamentos, ferramentas, medidas preventivas, veículos, máquinas e EPI antes de usá-los para garantir que não haja danos?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'apr_metodo_atualizados',
      secao: 'basica',
      kind: 'control',
      pergunta:
        'A APR, a PT e o método de execução estão atualizados e contemplam os riscos e controles desta atividade?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'repasse_com_equipes',
      secao: 'basica',
      kind: 'control',
      pergunta:
        'Repassei as informações com meus colegas de trabalho, empresas terceirizadas e contratantes para garantir que todos estejam cientes da atividade?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'sabe_agir_emergencia',
      secao: 'basica',
      kind: 'control',
      pergunta:
        'Você sabe o que fazer em caso de emergência (primeiros socorros, princípio de incêndio, rotas de fuga etc.)?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'ambiente_limpo_organizado',
      secao: 'basica',
      kind: 'control',
      pergunta:
        'O meu ambiente de trabalho está limpo e organizado (sem riscos de queda, sem objetos ou lixo espalhado)?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'regras_seguranca_cumpridas',
      secao: 'basica',
      kind: 'control',
      pergunta:
        'Todas as regras de segurança foram cumpridas (bloqueio de reenergização, LOTO, procedimentos, declaração de método de execução, APR etc.)?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'controle_prevencao_incendio',
      secao: 'basica',
      kind: 'conditional',
      allowNA: true,
      pergunta:
        'Quando houver potencial de incêndio, existem equipamentos e medidas para prevenção/combate e pessoas aptas para utilizá-los?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'controle_prevencao_derramamento',
      secao: 'basica',
      kind: 'conditional',
      allowNA: true,
      pergunta:
        'Quando houver potencial de derramamento ou contaminação, existem medidas e recursos para prevenção e resposta?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'condicoes_ambientais_seguras',
      secao: 'basica',
      kind: 'control',
      pergunta:
        'As condições do local e do entorno continuam seguras para executar a atividade neste momento?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'requer_permissao_especifica',
      secao: 'adicional',
      kind: 'informative',
      pergunta:
        'Este trabalho requer uma permissão específica/verificação dupla (altura, elétrico, içamento, quente, espaço confinado)?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'condicao_incomum_detectada',
      secao: 'adicional',
      kind: 'hazard',
      controlMeasureLabel: 'Medida de controle',
      pergunta:
        'Houve mudança de cenário, interferência ou condição incomum desde o planejamento que precisa ser controlada?',
    },
    {
      checklist: 'analise_risco_rapida_checklist',
      id: 'outra_autorizacao_especifica',
      secao: 'adicional',
      kind: 'hazard',
      controlMeasureLabel: 'Medida de controle',
      pergunta:
        'Existe interface com outra operação, sistema ou energia que exija autorização, bloqueio ou alinhamento adicional?',
    },
  ],
  recomendacoes_gerais_checklist: [
    {
      checklist: 'recomendacoes_gerais_checklist',
      id: 'direito_recusa_risco_grave',
      kind: 'control',
      pergunta:
        'Estou ciente de que qualquer trabalhador deve interromper a atividade e comunicar a liderança diante de risco grave e iminente.',
    },
    {
      checklist: 'recomendacoes_gerais_checklist',
      id: 'alteracao_invalida_pt',
      kind: 'control',
      pergunta:
        'Mudança de escopo, equipe, condição do local, energia bloqueada ou medida de controle exige reavaliação da atividade e, quando aplicável, nova PT antes do reinício.',
    },
    {
      checklist: 'recomendacoes_gerais_checklist',
      id: 'pt_documentos_disponiveis',
      kind: 'control',
      pergunta:
        'A PT, a APR e as permissões complementares aplicáveis devem permanecer disponíveis no local de trabalho durante toda a execução.',
    },
    {
      checklist: 'recomendacoes_gerais_checklist',
      id: 'somente_pessoas_autorizadas',
      kind: 'control',
      pergunta:
        'Somente pessoas autorizadas, treinadas e incluídas na liberação podem executar ou permanecer na frente de serviço.',
    },
  ],
  trabalho_altura_checklist: [
    {
      checklist: 'trabalho_altura_checklist',
      id: 'parte_solo',
      kind: 'informative',
      pergunta: 'Parte do trabalho pode ser realizada ao nível do solo?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'colaboradores_aptos',
      kind: 'control',
      pergunta:
        'Todos os envolvidos são aptos, autorizados e treinados para trabalho em altura?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'checklist_telhado',
      kind: 'conditional',
      allowNA: true,
      pergunta:
        'Para atividade em telhados e coberturas, foi executado o CHECKLIST (HSE-FORM-006)? Caso sim, coloque em anexo devidamente preenchido.',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'checklist_escadas',
      kind: 'conditional',
      allowNA: true,
      pergunta:
        'Foi preenchido checklist de segurança para uso de escadas fixas/portáteis ou plataforma elevatória conforme HSE-PRO-007?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'protecao_area',
      kind: 'control',
      pergunta:
        'As proteções coletivas da área (guarda-corpo, rodapé e proteção inferior, quando aplicável) estão instaladas, íntegras e eficazes?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'distancia_borda',
      kind: 'control',
      pergunta:
        'As pessoas na atividade serão mantidas a mais de 2m de borda não protegida?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'linha_vida',
      kind: 'control',
      pergunta:
        'A linha de vida ou sistema equivalente está instalado, identificado e com laudo/inspeção vigente disponível?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'rotas_sinalizadas',
      kind: 'control',
      pergunta:
        'As passarelas e rotas de saída/emergência estão devidamente sinalizadas?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'retirada_risco',
      kind: 'informative',
      pergunta: 'As pessoas podem ser retiradas da área de risco de queda?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'isolamento_sinalizacao',
      kind: 'informative',
      pergunta:
        'É obrigatório o uso de área de isolamento/barreiras e sinalização?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'controle_acesso',
      kind: 'control',
      pergunta:
        'Todos os riscos de queda e áreas restritas foram identificados e controlados para evitar circulação não autorizada?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'equipamentos_secundarios',
      kind: 'control',
      pergunta:
        'Os elementos do sistema de proteção contra quedas (cinto, talabarte, trava-quedas, mosquetões etc.) são adequados à tarefa?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'risco_queda_objetos',
      kind: 'hazard',
      controlMeasureLabel: 'Medida de controle',
      pergunta: 'Existe risco de queda de materiais/objetos de altura?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'proximidade_energia_presente',
      kind: 'hazard',
      controlViaNextQuestionId: 'desligamento_nr10_realizado',
      pergunta:
        'A atividade em altura está próxima a linhas ou equipamentos energizados?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'desligamento_nr10_realizado',
      kind: 'conditional',
      dependsOn: {
        questionId: 'proximidade_energia_presente',
        requiredWhenAnswer: 'Sim',
        notApplicableWhenAnswer: 'Não',
        notApplicableBlockedReason:
          'se aplica porque a atividade está próxima a linhas ou equipamentos energizados.',
      },
      pergunta:
        'Foi feito o desligamento conforme a NR-10, por profissionais autorizados?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'ferramentas_presilhas',
      kind: 'control',
      pergunta:
        'As ferramentas estão presas com cordas/bolsa de segurança para evitar queda?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'restricao_prevencao_parada',
      kind: 'control',
      pergunta:
        'As diferenças entre restrição/prevenção de queda e parada de queda foram identificadas e os equipamentos adequados selecionados?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'requisitos_equipamentos',
      kind: 'control',
      pergunta:
        'Os equipamentos para trabalho em altura foram inspecionados antes do uso, estão sem avarias e com certificação aplicável?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'cabos_retrateis',
      kind: 'conditional',
      pergunta:
        'Se necessários cabos retráteis, os pontos de fixação estão corretamente localizados e seguros?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'ancoragem',
      kind: 'control',
      pergunta:
        'Os pontos de ancoragem são adequados, funcionais, em bom estado e com laudos vigentes?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'plano_resgate',
      kind: 'control',
      pergunta:
        'Existe plano de resgate compatível com a atividade, equipe e tempo de resposta?',
    },
    {
      checklist: 'trabalho_altura_checklist',
      id: 'condicoes_climaticas',
      kind: 'control',
      pergunta:
        'Não há condições impeditivas para a atividade em altura (chuva, ventos fortes, baixa visibilidade, superfícies escorregadias, descargas atmosféricas etc.)?',
    },
  ],
  trabalho_eletrico_checklist: [
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'planejamento_eletricista',
      kind: 'control',
      pergunta: 'A tarefa foi planejada por um eletricista qualificado?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'profissionais_autorizados_nr10',
      kind: 'control',
      pergunta:
        'Somente trabalhadores autorizados, capacitados e, quando aplicável, habilitados participarão da intervenção elétrica?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'diagrama_desconexao',
      kind: 'control',
      pergunta:
        'Está disponível diagrama elétrico/unifilar com os pontos de desconexão aplicáveis à tarefa?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'nr10_verificacoes',
      kind: 'control',
      pergunta:
        'Foram executadas as etapas aplicáveis de desenergização previstas na NR-10 (seccionamento, impedimento de reenergização, constatação de ausência de tensão e demais verificações)?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'instrucoes_especiais',
      kind: 'informative',
      pergunta:
        'Existem instruções elétricas especiais anexadas ao pedido de trabalho?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'loto',
      kind: 'control',
      pergunta:
        'Todas as fontes elétricas estão bloqueadas, sinalizadas e etiquetadas? Existe procedimento LOTO vigente?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'controles_remotos',
      kind: 'control',
      pergunta: 'Os controles remotos foram isolados?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'aterramento_isolamento',
      kind: 'control',
      pergunta:
        'O aterramento temporário, a equipotencialização e os isolamentos/proteções dos elementos energizados foram aplicados quando exigidos?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'energizado_notificacao',
      kind: 'control',
      pergunta:
        'No trabalho em sistemas energizados, todas as áreas e responsáveis foram notificados?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'ferramentas_condicao',
      kind: 'control',
      pergunta:
        'Equipamentos e ferramentas elétricas estão em boas condições/funcionais/calibrados?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'epi_uniforme',
      kind: 'control',
      pergunta:
        'Todos os trabalhadores estão usando proteção elétrica adequada e em conformidade com RAMs?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'mantas_tapetes',
      kind: 'control',
      pergunta:
        'Existem equipamentos de proteção especial (mantas e tapetes isolantes)?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'vara_manobra',
      kind: 'control',
      pergunta:
        'Estão disponíveis varas de manobra dielétricas e equipamentos de emergência adequados?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'brigadistas_rcp',
      kind: 'control',
      pergunta:
        'Existem brigadistas treinados em primeiros socorros e RCP no local?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'extincao_incendio',
      kind: 'control',
      pergunta:
        'Existem meios adequados e suficientes de extinção de fogo no local?',
    },
    {
      checklist: 'trabalho_eletrico_checklist',
      id: 'plano_emergencia',
      kind: 'control',
      pergunta:
        'Existe plano de emergência/resgate vigente e de fácil acesso a todos os colaboradores?',
    },
  ],
  trabalho_quente_checklist: [
    {
      checklist: 'trabalho_quente_checklist',
      id: 'area_livre_combustiveis',
      kind: 'control',
      pergunta:
        'A área de trabalho está livre de materiais combustíveis e inflamáveis?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'riscos_incendio_15m',
      kind: 'control',
      pergunta:
        'Outros riscos de incêndio foram identificados, neutralizados/eliminados/controlados em raio de 15m?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'atmosfera_explosiva_possivel',
      kind: 'hazard',
      controlMeasureLabel: 'Medição e medida de controle',
      pergunta: 'Há possibilidade de atmosfera explosiva no local do serviço?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'servico_quente_espaco_confinado',
      kind: 'conditional',
      requiresCategoryOnYes: 'espaco_confinado',
      pergunta: 'O serviço a quente será feito dentro de espaço confinado?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'ventilacao_suficiente',
      kind: 'control',
      pergunta:
        'Existe ventilação suficiente (natural ou forçada) protegida na área?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'isolamento_sinalizacao_fuga',
      kind: 'control',
      pergunta:
        'Possui isolamento adequado, sinalização de segurança e caminhos seguros de acesso/fuga?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'protecao_faiscas_fumos',
      kind: 'control',
      pergunta:
        'A área está protegida para evitar que faíscas e fumos se espalhem?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'cilindros_afastados_fontes',
      kind: 'control',
      pergunta:
        'Os cilindros de gás estão afastados de faíscas, centelhas e chamas?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'cilindros_posicao_vertical',
      kind: 'control',
      pergunta:
        'Os cilindros de gás estão em posição vertical e distantes da luz solar?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'cilindros_dispositivos_retrocesso',
      kind: 'control',
      pergunta:
        'Os cilindros são adequados à pressão e com proteção contra retrocesso de chama? Mangueiras sem defeitos?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'supervisao_treinada_incendio',
      kind: 'control',
      pergunta:
        'A atividade é supervisionada por pessoal treinado no combate a incêndios?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'vigia_incendio_pos_servico',
      kind: 'conditional',
      allowNA: true,
      pergunta:
        'Quando definido na análise de risco, há trabalhador designado para observação/vigia de incêndio durante o serviço e na inspeção final da área?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'extintores_adequados',
      kind: 'control',
      pergunta:
        'Existem extintores/equipamentos de combate a incêndio suficientes e adequados próximos ao local?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'equipamento_incendio_funciona',
      kind: 'control',
      pergunta: 'O equipamento de combate a incêndios está funcionando?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'pessoal_plano_emergencia',
      kind: 'control',
      pergunta:
        'O pessoal envolvido está familiarizado com meios de fuga e plano de emergência?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'epi_adequado',
      kind: 'conditional',
      allowNA: true,
      pergunta: 'O pessoal está usando EPI adequado para a atividade e riscos?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'equipamentos_operacionais',
      kind: 'control',
      pergunta:
        'Todo equipamento/ferramentas da atividade está operacional e em boas condições?',
    },
    {
      checklist: 'trabalho_quente_checklist',
      id: 'plano_resgate',
      kind: 'control',
      pergunta: 'Existe plano de resgate?',
    },
  ],
  trabalho_espaco_confinado_checklist: [
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'entrada',
      section: 'Entrada',
      kind: 'control',
      pergunta: 'A entrada é permitida?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'entrada_sinalizada_controlada',
      section: 'Entrada',
      kind: 'control',
      pergunta:
        'A entrada do espaço confinado está identificada, isolada e com sinalização visível sobre a condição de acesso?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'meios_acesso',
      section: 'Entrada',
      kind: 'conditional',
      allowNA: true,
      pergunta: 'Foram fornecidos meios de acesso (por exemplo, escadas)?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'instrumentos_calibrados',
      section: 'Teste de atmosfera',
      kind: 'control',
      pergunta:
        'Os instrumentos usados nos testes atmosféricos estão corretamente calibrados?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'atmosfera_testada_antes',
      section: 'Teste de atmosfera',
      kind: 'control',
      pergunta: 'A atmosfera no espaço confinado foi testada antes da entrada?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'testador_autorizado',
      section: 'Teste de atmosfera',
      kind: 'control',
      pergunta:
        'Os testes de gás são realizados por testador de gás autorizado?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'oxigenio_faixa_nr33',
      section: 'Teste de atmosfera',
      kind: 'control',
      pergunta: 'O oxigênio estava pelo menos a 19,5% e não ultrapassou 23,0%?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'gases_limites',
      section: 'Teste de atmosfera',
      kind: 'control',
      pergunta:
        'Os gases tóxicos, inflamáveis ou asfixiantes estavam dentro dos limites exigidos?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'monitoramento_durante',
      section: 'Monitoramento',
      kind: 'control',
      pergunta:
        'A atmosfera no espaço será monitorada enquanto o trabalho estiver em andamento?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'monitoramento_continuo',
      section: 'Monitoramento',
      kind: 'conditional',
      allowNA: true,
      pergunta: 'Monitoramento contínuo?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'monitoramento_periodico',
      section: 'Monitoramento',
      kind: 'conditional',
      allowNA: true,
      pergunta: 'Monitoramento periódico?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'espaco_limpo',
      section: 'Limpeza / Ventilação',
      kind: 'control',
      pergunta: 'O espaço foi limpo antes da entrada?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'espaco_vaporizado_ocorreu',
      section: 'Limpeza / Ventilação',
      kind: 'informative',
      pergunta: 'O espaço foi vaporizado?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'espaco_vaporizado_resfriado',
      section: 'Limpeza / Ventilação',
      kind: 'conditional',
      dependsOn: {
        questionId: 'espaco_vaporizado_ocorreu',
        requiredWhenAnswer: 'Sim',
        notApplicableWhenAnswer: 'Não',
        notApplicableBlockedReason:
          'se aplica porque o espaço foi vaporizado antes da entrada.',
      },
      pergunta: 'O espaço vaporizado foi resfriado antes da entrada?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'espaco_ventilado',
      section: 'Limpeza / Ventilação',
      kind: 'control',
      pergunta: 'O espaço foi ventilado antes da entrada?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'ventilacao_continua',
      section: 'Limpeza / Ventilação',
      kind: 'control',
      pergunta:
        'A ventilação será contínua durante a ocupação do espaço confinado?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'entrada_ar_segura',
      section: 'Limpeza / Ventilação',
      kind: 'control',
      pergunta:
        'A entrada de ar para ventilação está em área livre de substâncias perigosas?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'reteste_antes_entrada',
      section: 'Limpeza / Ventilação',
      kind: 'conditional',
      pergunta:
        'Se a atmosfera era inaceitável e ventilada, foi feito RETESTE antes da entrada?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'isolamento_sistemas',
      section: 'Isolamento',
      kind: 'control',
      pergunta:
        'O espaço está isolado de outros sistemas e/ou fontes de energia?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'bloqueio_eletrico',
      section: 'Isolamento',
      kind: 'control',
      pergunta: 'Os equipamentos elétricos estão bloqueados?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'desconexoes_quando_possivel',
      section: 'Isolamento',
      kind: 'control',
      pergunta: 'São usadas desconexões quando possível?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'bloqueio_mecanico',
      section: 'Isolamento',
      kind: 'control',
      pergunta:
        'Equipamentos mecânicos estão bloqueados/obstruídos/desconectados quando necessário?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'linhas_tampadas_drenadas',
      section: 'Isolamento',
      kind: 'control',
      pergunta: 'As linhas sob pressão são tampadas e drenadas?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'epi_especial_disponivel',
      section: 'Equipamento / Proteção respiratória',
      kind: 'control',
      pergunta:
        'As roupas e EPIs especiais necessários (botas, uniforme químico, óculos etc.) estão disponíveis e em uso?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'ferramentas_especiais',
      section: 'Equipamento / Proteção respiratória',
      kind: 'informative',
      pergunta:
        'São necessárias ferramentas especiais (à prova de faísca, baixa tensão)?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'protecao_respiratoria_disponivel',
      section: 'Equipamento / Proteção respiratória',
      kind: 'conditional',
      allowNA: true,
      pergunta:
        'A proteção respiratória necessária está disponível conforme avaliação de riscos?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'protecao_respiratoria_adequada',
      section: 'Equipamento / Proteção respiratória',
      kind: 'control',
      pergunta: 'A proteção respiratória disponível é adequada?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'treinamento_entrada',
      section: 'Capacitação',
      kind: 'control',
      pergunta:
        'Colaboradores designados para entrar no espaço confinado foram treinados adequadamente?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'treinamento_respiratoria',
      section: 'Capacitação',
      kind: 'control',
      pergunta:
        'Colaboradores foram treinados no uso da proteção respiratória necessária?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'primeiros_socorros_rcp',
      section: 'Capacitação',
      kind: 'control',
      pergunta:
        'A quantidade de pessoas treinadas em primeiros socorros/RCP é adequada?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'pessoal_reserva_suficiente',
      section: 'Stand-by / Resgate',
      kind: 'control',
      pergunta:
        'Há vigia/stand-by designado em número suficiente e sem atividade concorrente durante a entrada?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'reserva_treinada',
      section: 'Stand-by / Resgate',
      kind: 'control',
      pergunta: 'Os colaboradores de reserva foram treinados adequadamente?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'registro_entrada_saida',
      section: 'Stand-by / Resgate',
      kind: 'control',
      pergunta:
        'A folha de registro de entrada/saída está disponível e atualizada?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'comunicacao_constante',
      section: 'Stand-by / Resgate',
      kind: 'control',
      pergunta:
        'Colaboradores de reserva manterão comunicação visual/auditiva constante com quem está dentro?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'procedimentos_resgate_disponiveis',
      section: 'Stand-by / Resgate',
      kind: 'control',
      pergunta:
        'Procedimentos de resgate estão disponíveis e podem ser seguidos em emergência?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'equipamento_resgate_proximo',
      section: 'Stand-by / Resgate',
      kind: 'control',
      pergunta:
        'Equipamento/veículo de resgate está disponível nas proximidades e acessível?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'responsaveis_resgate_treinados',
      section: 'Stand-by / Resgate',
      kind: 'control',
      pergunta: 'Responsáveis pelo resgate são treinados adequadamente?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'resgate_informado',
      section: 'Stand-by / Resgate',
      kind: 'control',
      pergunta:
        'Responsáveis pelo resgate foram informados sobre a atividade antes do início?',
    },
    {
      checklist: 'trabalho_espaco_confinado_checklist',
      id: 'meios_comunicacao_apoio_externo',
      section: 'Stand-by / Resgate',
      kind: 'control',
      pergunta:
        'Estão disponíveis meios de comunicação e números de apoio externo para emergência?',
    },
  ],
  trabalho_escavacao_checklist: [
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'servicos_publicos_notificados',
      section: 'Local de trabalho',
      kind: 'control',
      pergunta:
        'Antes de começar, os serviços públicos foram notificados e os serviços agrupados localizados?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'instalacoes_subterraneas_protegidas',
      section: 'Local de trabalho',
      kind: 'conditional',
      pergunta:
        'As instalações subterrâneas (se houver) foram desconectadas ou devidamente protegidas?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'linhas_aereas_observadas',
      section: 'Local de trabalho',
      kind: 'control',
      pergunta:
        'As linhas de transmissão aéreas foram observadas e medidas foram tomadas para evitar contato?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'sinalizacao_barricadas',
      section: 'Local de trabalho',
      kind: 'control',
      pergunta:
        'Foram aplicadas sinalizações adequadas e fornecidas barricadas/isolamento?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'equipamento_aterros_posicionados',
      section: 'Local de trabalho',
      kind: 'control',
      pergunta:
        'Equipamentos, cargas e material escavado estão posicionados de forma segura, sem sobrecarga próxima à borda?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'orgaos_notificados_interrupcao',
      section: 'Local de trabalho',
      kind: 'conditional',
      pergunta:
        'Se houver interrupção de estrada, os órgãos responsáveis foram notificados?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'planejamento_escavacao',
      section: 'Atividade',
      kind: 'control',
      pergunta:
        'Foi feito planejamento para garantir escavação conforme requisitos?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'responsavel_tecnico_escavacao',
      section: 'Atividade',
      kind: 'control',
      pergunta:
        'A escavação possui responsável técnico legalmente habilitado e orientação definida para a execução segura?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'escoramento_nr18',
      section: 'Atividade',
      kind: 'control',
      pergunta:
        'Para escavações com profundidade superior a 1,25m, foram adotados escoramento, taludamento ou projeto/medida equivalente conforme NR-18?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'rampas_equipamentos',
      section: 'Atividade',
      kind: 'control',
      pergunta:
        'Foram fornecidas rampas adequadas para acesso de equipamentos?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'riscos_espaco_confinado_considerados',
      section: 'Atividade',
      kind: 'control',
      pergunta:
        'Riscos de espaço confinado/perigos atmosféricos foram considerados?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'medidas_confinado_vigor',
      section: 'Atividade',
      kind: 'conditional',
      pergunta:
        'Se trincheira/escavação for espaço confinado, medidas preventivas estão em vigor?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'estruturas_reforcadas_engenheiro',
      section: 'Atividade',
      kind: 'control',
      optional: true,
      pergunta:
        'Estruturas subterrâneas foram reforçadas/escoradas ou engenheiro registrou que não é necessário?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'substancias_perigosas_eliminadas',
      section: 'Atividade',
      kind: 'control',
      pergunta:
        'Foram eliminadas substâncias perigosas/resíduos/contaminantes durante a atividade?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'meios_remocao_agua',
      section: 'Atividade',
      kind: 'control',
      pergunta: 'Foram fornecidos meios para remover água da escavação?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'pocos_fossas_isolados',
      section: 'Atividade',
      kind: 'control',
      pergunta:
        'Poços/fossas abertas estão cobertos, sinalizados e/ou isolados?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'checklist_equipamento_pesado',
      section: 'Atividade',
      kind: 'control',
      pergunta:
        'Equipamento pesado envolvido na atividade foi inspecionado/checklistado?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'operadores_certificados',
      section: 'Atividade',
      kind: 'control',
      pergunta:
        'Todos os operadores de equipamentos possuem certificações e qualificações?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'sinalizadores_designados',
      section: 'Atividade',
      kind: 'control',
      pergunta:
        'Foram designados sinalizadores/lanternas para controlar movimentos de equipamentos pesados?',
    },
    {
      checklist: 'trabalho_escavacao_checklist',
      id: 'acessorios_rigging_ok',
      section: 'Atividade',
      kind: 'control',
      pergunta:
        'Acessórios de equipamentos (correntes, polias, cordas, rigging) estão em boas condições?',
    },
  ],
};

function buildCatalogIndex(): Map<string, PtQuestionDefinition> {
  const index = new Map<string, PtQuestionDefinition>();
  for (const field of PT_CHECKLIST_FIELDS) {
    for (const def of PT_CHECKLIST_CATALOG[field]) {
      index.set(`${field}:${def.id}`, def);
    }
  }
  return index;
}

const CATALOG_BY_KEY = buildCatalogIndex();

export function normalizePtAnswerText(value?: string | null): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function hasNonEmptyText(value?: string | null): boolean {
  return Boolean(String(value ?? '').trim());
}

export function findPtQuestionDefinition(
  checklist: PtChecklistFieldName,
  id?: string,
): PtQuestionDefinition | undefined {
  if (!id) return undefined;
  return CATALOG_BY_KEY.get(`${checklist}:${id}`);
}

export function isLegacyPtQuestionId(
  checklist: PtChecklistFieldName,
  id?: string,
): boolean {
  if (!id) return false;
  return Boolean(LEGACY_PT_QUESTIONS_MAP.get(checklist)?.has(id));
}

function getLegacyPtQuestionText(
  checklist: PtChecklistFieldName,
  id: string,
): string | undefined {
  return LEGACY_PT_QUESTIONS_MAP.get(checklist)?.get(id);
}

export function isPtChecklistEnabled(
  pt: PtChecklistSubjectLike,
  checklist: PtChecklistFieldName,
): boolean {
  const flagField = PT_CHECKLIST_CATEGORY_MAP[checklist];
  if (!flagField) return true;
  return Boolean(pt[flagField]);
}

export function isPtQuestionRequired(
  checklist: PtChecklistFieldName,
  definition: PtQuestionDefinition | undefined,
  itemsById: Map<string, PtChecklistItemLike>,
): boolean {
  if (definition?.optional) {
    return false;
  }
  if (definition?.dependsOn) {
    const parentAnswer = normalizePtAnswerText(
      itemsById.get(definition.dependsOn.questionId)?.resposta,
    );
    const notApplicableAnswer = normalizePtAnswerText(
      definition.dependsOn.notApplicableWhenAnswer,
    );
    return parentAnswer !== notApplicableAnswer;
  }
  if (checklist === 'trabalho_escavacao_checklist' && definition?.optional) {
    return false;
  }
  return true;
}

function evaluateDependencyQuestion(
  checklist: PtChecklistFieldName,
  item: PtChecklistItemLike | undefined,
  definition: PtQuestionDefinition,
  questionText: string,
  itemsById: Map<string, PtChecklistItemLike>,
): PtQuestionEvaluationResult {
  const title = PT_CHECKLIST_TITLES[checklist];
  const answer = normalizePtAnswerText(item?.resposta);
  const dep = definition.dependsOn!;
  const parentAnswer = normalizePtAnswerText(
    itemsById.get(dep.questionId)?.resposta,
  );
  const expectedParentNA = normalizePtAnswerText(dep.notApplicableWhenAnswer);

  if (parentAnswer === expectedParentNA) {
    if (answer === 'nao') {
      return {
        status: 'blocked',
        kind: definition.kind,
        blockerReason: `${title}: "${questionText}" respondida como "Não".`,
        countsInSummary: true,
      };
    }
    return {
      status: 'released',
      kind: definition.kind,
      countsInSummary: true,
    };
  }

  if (!answer) {
    return {
      status: 'unanswered',
      kind: definition.kind,
      blockerReason: `${title}: "${questionText}" ainda não foi respondida.`,
      countsInSummary: true,
    };
  }

  if (answer === 'sim') {
    return { status: 'released', kind: definition.kind, countsInSummary: true };
  }

  if (answer === 'nao aplicavel') {
    return {
      status: 'blocked',
      kind: definition.kind,
      blockerReason: `${title}: "${questionText}" ${dep.notApplicableBlockedReason}`,
      countsInSummary: true,
    };
  }

  return evaluateControlOrConditionalAnswer(
    checklist,
    item,
    definition,
    questionText,
  );
}

function evaluateHotWorkConfinedSpaceQuestion(
  checklist: PtChecklistFieldName,
  item: PtChecklistItemLike | undefined,
  definition: PtQuestionDefinition,
  questionText: string,
  pt: PtChecklistSubjectLike,
): PtQuestionEvaluationResult {
  const title = PT_CHECKLIST_TITLES[checklist];
  const answer = normalizePtAnswerText(item?.resposta);
  if (!answer) {
    return {
      status: 'unanswered',
      kind: definition.kind,
      blockerReason: `${title}: "${questionText}" ainda não foi respondida.`,
      countsInSummary: true,
    };
  }
  if (answer === 'nao') {
    return {
      status: 'released',
      kind: definition.kind,
      countsInSummary: true,
    };
  }
  if (answer === 'sim') {
    const categoryMarked = Boolean(pt[definition.requiresCategoryOnYes!]);
    return categoryMarked
      ? { status: 'released', kind: definition.kind, countsInSummary: true }
      : {
          status: 'blocked',
          kind: definition.kind,
          blockerReason: HOT_WORK_CONFINED_SPACE_CATEGORY_ERROR,
          countsInSummary: true,
        };
  }
  if (answer === 'nao aplicavel') {
    return hasNonEmptyText(item?.justificativa)
      ? { status: 'released', kind: definition.kind, countsInSummary: true }
      : {
          status: 'blocked',
          kind: definition.kind,
          blockerReason: `${title}: informe o motivo para "Não aplicável" em "${questionText}".`,
          countsInSummary: true,
        };
  }
  return {
    status: 'blocked',
    kind: definition.kind,
    blockerReason: `${title}: resposta inválida para "${questionText}".`,
    countsInSummary: true,
  };
}

function evaluateHazardAnswer(
  checklist: PtChecklistFieldName,
  item: PtChecklistItemLike | undefined,
  definition: PtQuestionDefinition | undefined,
  questionText: string,
): PtQuestionEvaluationResult {
  const title = PT_CHECKLIST_TITLES[checklist];
  const answer = normalizePtAnswerText(item?.resposta);
  const measureLabel = definition?.controlMeasureLabel ?? 'Medida de controle';

  if (answer === 'nao') {
    return { status: 'released', kind: 'hazard', countsInSummary: true };
  }
  if (answer === 'sim') {
    if (definition?.controlViaNextQuestionId) {
      return { status: 'released', kind: 'hazard', countsInSummary: true };
    }
    return hasNonEmptyText(item?.justificativa)
      ? {
          status: 'released',
          kind: 'hazard',
          requiresControlMeasure: true,
          controlMeasureLabel: measureLabel,
          countsInSummary: true,
        }
      : {
          status: 'blocked',
          kind: 'hazard',
          requiresControlMeasure: true,
          controlMeasureLabel: measureLabel,
          blockerReason: `${title}: "${questionText}" marcada como "Sim" sem informar "${measureLabel}".`,
          countsInSummary: true,
        };
  }
  if (answer === 'nao aplicavel') {
    return hasNonEmptyText(item?.justificativa)
      ? { status: 'released', kind: 'hazard', countsInSummary: true }
      : {
          status: 'blocked',
          kind: 'hazard',
          blockerReason: `${title}: informe o motivo para "Não aplicável" em "${questionText}".`,
          countsInSummary: true,
        };
  }
  return {
    status: 'blocked',
    kind: 'hazard',
    blockerReason: `${title}: resposta inválida para "${questionText}".`,
    countsInSummary: true,
  };
}

function evaluateControlOrConditionalAnswer(
  checklist: PtChecklistFieldName,
  item: PtChecklistItemLike | undefined,
  definition: PtQuestionDefinition | undefined,
  questionText: string,
): PtQuestionEvaluationResult {
  const title = PT_CHECKLIST_TITLES[checklist];
  const kind = definition?.kind ?? 'control';
  const answer = normalizePtAnswerText(item?.resposta);
  const expectedOk =
    checklist === 'recomendacoes_gerais_checklist' ? 'ciente' : 'sim';

  if (answer === expectedOk) {
    return { status: 'released', kind, countsInSummary: true };
  }
  if (answer === 'nao') {
    return {
      status: 'blocked',
      kind,
      blockerReason: `${title}: "${questionText}" respondida como "Não".`,
      countsInSummary: true,
    };
  }
  const allowsNA =
    checklist === 'recomendacoes_gerais_checklist'
      ? false
      : checklist === 'analise_risco_rapida_checklist'
        ? Boolean(definition?.allowNA)
        : true;

  if (answer === 'nao aplicavel') {
    if (!allowsNA) {
      return {
        status: 'blocked',
        kind,
        blockerReason: `${title}: "Não aplicável" não é permitido para "${questionText}".`,
        countsInSummary: true,
      };
    }
    return hasNonEmptyText(item?.justificativa)
      ? { status: 'released', kind, countsInSummary: true }
      : {
          status: 'blocked',
          kind,
          blockerReason: `${title}: informe o motivo para "Não aplicável" em "${questionText}".`,
          countsInSummary: true,
        };
  }
  return {
    status: 'blocked',
    kind,
    blockerReason: `${title}: resposta inválida para "${questionText}".`,
    countsInSummary: true,
  };
}

export function classifyPtChecklistItem(
  checklist: PtChecklistFieldName,
  item: PtChecklistItemLike | undefined,
  context: {
    pt?: PtChecklistSubjectLike;
    itemsById?: Map<string, PtChecklistItemLike>;
    allowUnknownAsControl?: boolean;
  } = {},
): PtQuestionEvaluationResult {
  const id = item?.id;
  const definition = findPtQuestionDefinition(checklist, id);
  const questionText =
    definition?.pergunta ||
    String(item?.pergunta || '').trim() ||
    'Item do checklist';
  const title = PT_CHECKLIST_TITLES[checklist];

  if (isLegacyPtQuestionId(checklist, id)) {
    return {
      status: 'blocked',
      kind: 'control',
      isLegacy: true,
      blockerReason: `${title}: pergunta do modelo anterior ("${questionText}"). Emita uma nova PT para aprovar.`,
      countsInSummary: true,
    };
  }

  if (!definition && !context.allowUnknownAsControl) {
    return {
      status: 'blocked',
      kind: 'control',
      blockerReason: `${title}: item não reconhecido ("${questionText}").`,
      countsInSummary: true,
    };
  }

  const itemsById = context.itemsById ?? new Map<string, PtChecklistItemLike>();

  if (definition?.dependsOn) {
    return evaluateDependencyQuestion(
      checklist,
      item,
      definition,
      questionText,
      itemsById,
    );
  }

  if (definition?.requiresCategoryOnYes) {
    return evaluateHotWorkConfinedSpaceQuestion(
      checklist,
      item,
      definition,
      questionText,
      context.pt ?? {},
    );
  }

  const answer = normalizePtAnswerText(item?.resposta);
  const kind = definition?.kind ?? 'control';

  if (!answer) {
    if (definition?.optional) {
      return {
        status: 'released',
        kind,
        isOptional: true,
        countsInSummary: false,
      };
    }
    return {
      status: 'unanswered',
      kind,
      blockerReason: `${title}: "${questionText}" ainda não foi respondida.`,
      countsInSummary: true,
    };
  }

  if (kind === 'informative') {
    return { status: 'released', kind, countsInSummary: true };
  }

  if (kind === 'hazard') {
    return evaluateHazardAnswer(checklist, item, definition, questionText);
  }

  return evaluateControlOrConditionalAnswer(
    checklist,
    item,
    definition,
    questionText,
  );
}

function buildItemsById(
  items: PtChecklistItemLike[] | null | undefined,
): Map<string, PtChecklistItemLike> {
  const map = new Map<string, PtChecklistItemLike>();
  if (!Array.isArray(items)) return map;
  for (const item of items) {
    if (item && typeof item.id === 'string' && item.id) {
      map.set(item.id, item);
    }
  }
  return map;
}

type SectionAccumulator = {
  unanswered: number;
  adverse: number;
  hasLegacy: boolean;
  blockers: string[];
};

function accumulateEvaluation(
  acc: SectionAccumulator,
  evaluation: PtQuestionEvaluationResult,
): void {
  if (evaluation.isLegacy) acc.hasLegacy = true;
  if (evaluation.status === 'unanswered') acc.unanswered += 1;
  if (evaluation.status === 'blocked') acc.adverse += 1;
  if (evaluation.blockerReason) acc.blockers.push(evaluation.blockerReason);
}

function accumulateStoredItems(
  checklist: PtChecklistFieldName,
  list: PtChecklistItemLike[],
  pt: PtChecklistSubjectLike,
  itemsById: Map<string, PtChecklistItemLike>,
  acc: SectionAccumulator,
  onlyUnknownToCatalog: boolean,
): void {
  for (const item of list) {
    if (
      onlyUnknownToCatalog &&
      item.id &&
      findPtQuestionDefinition(checklist, item.id)
    ) {
      continue;
    }
    const evaluation = classifyPtChecklistItem(checklist, item, {
      pt,
      itemsById,
      allowUnknownAsControl: true,
    });
    accumulateEvaluation(acc, evaluation);
  }
}

export function summarizePtChecklistSection(
  checklist: PtChecklistFieldName,
  items: PtChecklistItemLike[] | null | undefined,
  pt: PtChecklistSubjectLike = {},
  options: { includeMissingCatalogItems?: boolean } = {},
): SectionAccumulator {
  const list = Array.isArray(items) ? items : [];
  const itemsById = buildItemsById(list);
  const acc: SectionAccumulator = {
    unanswered: 0,
    adverse: 0,
    hasLegacy: false,
    blockers: [],
  };

  if (options.includeMissingCatalogItems === false) {
    accumulateStoredItems(checklist, list, pt, itemsById, acc, false);
    return acc;
  }

  for (const def of PT_CHECKLIST_CATALOG[checklist]) {
    const present = itemsById.get(def.id);
    const evaluation = classifyPtChecklistItem(
      checklist,
      present ?? { id: def.id, pergunta: def.pergunta },
      { pt, itemsById },
    );
    accumulateEvaluation(acc, evaluation);
  }
  accumulateStoredItems(checklist, list, pt, itemsById, acc, true);
  return acc;
}

export function evaluatePtChecklistReadiness(
  pt: PtChecklistSubjectLike,
): PtChecklistReadinessSummary {
  let unansweredChecklistItems = 0;
  let adverseChecklistItems = 0;
  let hasRapidRiskBlocker = false;
  let hasLegacyChecklistItems = false;
  const blockers: string[] = [];

  for (const field of PT_CHECKLIST_FIELDS) {
    if (!isPtChecklistEnabled(pt, field)) {
      continue;
    }
    const sectionSummary = summarizePtChecklistSection(field, pt[field], pt, {
      includeMissingCatalogItems: true,
    });
    unansweredChecklistItems += sectionSummary.unanswered;
    adverseChecklistItems += sectionSummary.adverse;
    if (sectionSummary.hasLegacy) {
      hasLegacyChecklistItems = true;
    }
    if (
      field === 'analise_risco_rapida_checklist' &&
      (sectionSummary.unanswered > 0 || sectionSummary.adverse > 0)
    ) {
      hasRapidRiskBlocker = true;
    }
    blockers.push(...sectionSummary.blockers);
  }

  return {
    readyForChecklists: blockers.length === 0,
    unansweredChecklistItems,
    adverseChecklistItems,
    hasRapidRiskBlocker,
    hasLegacyChecklistItems,
    blockers,
  };
}

function assertAllowedAnswerForWrite(
  field: PtChecklistFieldName,
  incomingItem: PtChecklistItemLike,
  definition: PtQuestionDefinition,
): void {
  if (
    field === 'analise_risco_rapida_checklist' &&
    normalizePtAnswerText(incomingItem.resposta) === 'nao aplicavel' &&
    !definition.allowNA
  ) {
    throw new PtChecklistValidationError(
      `${PT_CHECKLIST_TITLES[field]}: "Não aplicável" não é permitido para "${definition.pergunta}".`,
    );
  }
}

function normalizeChecklistItemForWrite(
  field: PtChecklistFieldName,
  incomingItem: PtChecklistItemLike,
  existingById: Map<string, PtChecklistItemLike>,
  isCreate: boolean,
): PtChecklistItemLike {
  const id = String(incomingItem.id ?? '').trim();
  const title = PT_CHECKLIST_TITLES[field];
  if (!id) {
    throw new PtChecklistValidationError(
      `${title}: todo item do checklist deve possuir um identificador válido.`,
    );
  }

  const definition = findPtQuestionDefinition(field, id);
  if (definition) {
    assertAllowedAnswerForWrite(field, incomingItem, definition);
    const normalized: PtChecklistItemLike = {
      id: definition.id,
      pergunta: definition.pergunta,
    };
    if (definition.section) normalized.section = definition.section;
    if (definition.secao) normalized.secao = definition.secao;
    if (incomingItem.resposta !== undefined) {
      normalized.resposta = incomingItem.resposta;
    }
    if (incomingItem.justificativa !== undefined) {
      normalized.justificativa = incomingItem.justificativa;
    }
    if (incomingItem.anexo_nome !== undefined) {
      normalized.anexo_nome = incomingItem.anexo_nome;
    }
    if (incomingItem.anexo_ref !== undefined) {
      normalized.anexo_ref = incomingItem.anexo_ref;
    }
    return normalized;
  }

  if (isLegacyPtQuestionId(field, id)) {
    const existingItem = !isCreate ? existingById.get(id) : undefined;
    if (!existingItem) {
      throw new PtChecklistValidationError(
        `${title}: pergunta do modelo anterior não é aceita em novos cadastros.`,
      );
    }
    return {
      ...incomingItem,
      id,
      pergunta:
        existingItem.pergunta || getLegacyPtQuestionText(field, id) || '',
    };
  }

  throw new PtChecklistValidationError(
    `${title}: item de checklist desconhecido ou inválido.`,
  );
}

export function normalizeAndValidatePtChecklistsForWrite<
  T extends Partial<PtChecklistSubjectLike>,
>(params: {
  incoming: T;
  existingPt?: PtChecklistSubjectLike | null;
  isCreate: boolean;
}): T {
  const next: T = { ...params.incoming };

  for (const field of PT_CHECKLIST_FIELDS) {
    const incomingList = params.incoming[field];
    if (incomingList === undefined) {
      continue;
    }
    if (!Array.isArray(incomingList)) {
      throw new PtChecklistValidationError(
        `${PT_CHECKLIST_TITLES[field]}: formato inválido de checklist.`,
      );
    }

    const seenIds = new Set<string>();
    const existingById = buildItemsById(params.existingPt?.[field]);
    const normalizedList: PtChecklistItemLike[] = [];

    for (const rawItem of incomingList) {
      const id = String(rawItem?.id ?? '').trim();
      if (id && seenIds.has(id)) {
        throw new PtChecklistValidationError(
          `${PT_CHECKLIST_TITLES[field]}: item duplicado não permitido.`,
        );
      }
      if (id) seenIds.add(id);
      normalizedList.push(
        normalizeChecklistItemForWrite(
          field,
          rawItem,
          existingById,
          params.isCreate,
        ),
      );
    }

    (next as Record<string, unknown>)[field] = normalizedList;
  }

  return next;
}
