/** Campos cujo nome técnico não diz nada a quem usa o sistema. */
const LABELS: Record<string, string> = {
  activity_date: 'data da atividade',
  amount: 'valor',
  company_id: 'empresa',
  description: 'descrição',
  due_date: 'prazo',
  email: 'e-mail',
  end_date: 'data de término',
  exposure: 'exposição',
  name: 'nome',
  participants: 'participantes',
  password: 'senha',
  probability: 'probabilidade',
  profile_id: 'perfil',
  reason: 'motivo',
  responsible_id: 'responsável',
  responsible_user_id: 'responsável',
  risk_items: 'riscos',
  severity: 'severidade',
  site_id: 'obra',
  site_ids: 'obras',
  start_date: 'data de início',
  status: 'situação',
  title: 'título',
  user_id: 'pessoa',
  worker_id: 'trabalhador',
};

/** Os nomes de campo não levam acento; o aviso para a pessoa, sim. */
const WORDS: Record<string, string> = Object.fromEntries(
  `ação análise aplicáveis APR área ART atmosféricas avaliação CA calibração
  caracterização circunstância circunstâncias classificação CNAE CNPJ código
  conclusão condição confiança consequências conteúdo CPF CRM descrição
  devolução elétrico emergência emissão endereço EPC EPI EPIs escavação espaço
  evidência evidências execução exposição função gestão horária horário horímetro
  identificação inflamáveis início investigação lesão lesões lições manhã
  máquina máquinas medição medições médico mês não necessários nível NR número
  obrigatório observação observações ocorrência operação oxigênio padrão
  paralisação período permissão PIN política possíveis presença prevenção
  procedimentos programático qualificação razão realização recomendações
  referência responsável revisão seção segurança série serviço serviços
  situação substituição técnico tópico tópicos UF validação verificação versão`
    .split(/\s+/)
    .map((word) => [
      word
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase(),
      word,
    ]),
);

const propertyLabel = (property: string): string =>
  LABELS[property] ??
  property
    .replace(/_ids?$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split('_')
    .map((word) => WORDS[word] ?? word)
    .join(' ');

/** `risk_items[2].descricao` vira `Riscos 3, descrição`. */
export function fieldLabel(path: string): string {
  const label = path
    .split('.')
    .map((segment) => {
      const [property, ...indexes] = segment.split(/[[\]]+/).filter(Boolean);
      return [
        propertyLabel(property ?? ''),
        ...indexes.map((index) => String(Number(index) + 1)),
      ].join(' ');
    })
    .join(', ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}
