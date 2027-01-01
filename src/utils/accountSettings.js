// Recursos opcionais da conta. A dona liga ou desliga cada um em Configuracoes,
// e a funcionaria segue o que ela definiu. Chave ausente no banco = o padrao
// abaixo: recurso novo nasce desligado para todas as contas.
//
// Quase tudo e liga/desliga. A mensagem da confirmacao pelo WhatsApp (api#85)
// e texto, entao cada chave declara o proprio tipo.
const ACCOUNT_SETTINGS_SCHEMA = Object.freeze({
  discountEnabled: { type: 'boolean', default: false },
  financeDisplay: { type: 'financeDisplay', default: {
    comparePreviousYear: true,
    monthlyChart: true,
    yearAccumulated: true,
    dayByDay: true,
    monthProgressSignals: true,
    monthProgressNetUpcoming: false,
    summaryNet: false,
    clientData: false,
    hideValues: false,
  } },
  flexibleDurationEnabled: { type: 'boolean', default: false },
  // Como ajustar a duracao: true = digitar + regua, false = so digitar. Nasce
  // ligada porque e o que ja estava publicado; so vale com a duracao flexivel.
  durationRulerEnabled: { type: 'boolean', default: true },
  // Marcar atendimento a domicilio (api#77).
  homeServiceEnabled: { type: 'boolean', default: false },
  // Card "Faturado ate aqui" no Financeiro (api#82). Nasce ligado porque so
  // mostra informacao na tela da dona, sem campo a mais no agendamento; ela
  // desliga se nao quiser ver.
  monthProgressEnabled: { type: 'boolean', default: true },
  // Confirmacao do atendimento pelo WhatsApp (api#85): a dona manda a mensagem
  // pronta, cliente por cliente, pela tela de confirmacao do app.
  whatsappConfirmationEnabled: { type: 'boolean', default: false },
  // Texto com os campos [Nome], [Dia], [Horario] e [Procedimentos], que o app
  // preenche. Vazio = o texto padrao do app; assim a copia padrao muda por OTA,
  // sem deploy da API.
  whatsappConfirmationTemplate: { type: 'text', default: '', maxLength: 1000 },
  // Varias mensagens com nome (api#85, ampliacao de 2026-12-23): a dona tem
  // um padrao para o studio, outro para domicilio, e pode criar mais. Lista
  // vazia = as mensagens padrao do app (que aproveitam o texto acima, se ela ja
  // tinha salvo um). Ver `parseTemplateList`.
  whatsappConfirmationTemplates: { type: 'templates', default: [] },
});

// Mensagens de confirmacao: ate 5, cada uma com id, nome, texto e para que
// serve (`use`): 'default' (todo atendimento que nao tem outra), 'home'
// (atendimento a domicilio) ou null (so quando ela escolher na hora).
const TEMPLATE_LIST_MAX_ITEMS = 5;
const TEMPLATE_ID_PATTERN = /^[a-z0-9-]{1,40}$/;
const TEMPLATE_NAME_MAX_LENGTH = 40;
const TEMPLATE_TEXT_MAX_LENGTH = 1000;
const TEMPLATE_USES = ['default', 'home', null];

// Devolve `{ value }` com a lista limpa (so os campos conhecidos, com trim) ou
// `{ error }`.
const parseTemplateList = (key, value) => {
  if (!Array.isArray(value)) {
    return { error: `${key} deve ser uma lista.` };
  }

  if (value.length > TEMPLATE_LIST_MAX_ITEMS) {
    return { error: `${key} aceita até ${TEMPLATE_LIST_MAX_ITEMS} mensagens.` };
  }

  const items = [];

  for (const item of value) {
    if (!isPlainObject(item)) {
      return { error: `${key}: cada mensagem deve ser um objeto.` };
    }

    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    const use = item.use === undefined ? null : item.use;

    if (!TEMPLATE_ID_PATTERN.test(id)) {
      return { error: `${key}: id de mensagem inválido.` };
    }

    if (!name || name.length > TEMPLATE_NAME_MAX_LENGTH) {
      return { error: `${key}: o nome deve ter de 1 a ${TEMPLATE_NAME_MAX_LENGTH} caracteres.` };
    }

    if (!text || text.length > TEMPLATE_TEXT_MAX_LENGTH) {
      return { error: `${key}: o texto deve ter de 1 a ${TEMPLATE_TEXT_MAX_LENGTH} caracteres.` };
    }

    if (!TEMPLATE_USES.includes(use)) {
      return { error: `${key}: uso de mensagem inválido.` };
    }

    items.push({ id, name, text, use });
  }

  if (new Set(items.map((item) => item.id)).size !== items.length) {
    return { error: `${key}: há mensagens com o mesmo id.` };
  }

  const defaults = items.filter((item) => item.use === 'default').length;
  if (items.length > 0 && defaults !== 1) {
    return { error: `${key}: precisa de exatamente uma mensagem padrão.` };
  }

  if (items.filter((item) => item.use === 'home').length > 1) {
    return { error: `${key}: só uma mensagem pode ser a de domicílio.` };
  }

  return { value: items };
};

export const ACCOUNT_SETTINGS_DEFAULTS = Object.freeze(
  Object.fromEntries(
    Object.entries(ACCOUNT_SETTINGS_SCHEMA).map(([key, rule]) => [key, rule.default]),
  ),
);

const KNOWN_KEYS = Object.keys(ACCOUNT_SETTINGS_SCHEMA);

const isPlainObject = (value) => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
);

// O valor salvo, se for do tipo certo; senao, o padrao. A lista de mensagens
// passa pela mesma validacao da gravacao, e sai sempre como copia nova.
const resolveStoredValue = (key, rule, value) => {
  if (rule.type === 'financeDisplay') {
    const source = isPlainObject(value) ? value : {};
    return Object.fromEntries(Object.entries(rule.default).map(([subkey, defaultValue]) => [
      subkey, typeof source[subkey] === 'boolean' ? source[subkey] : defaultValue,
    ]));
  }

  if (rule.type === 'templates') {
    const { value: items, error } = parseTemplateList(key, value);
    return error ? [] : items;
  }

  if (rule.type === 'text') {
    return typeof value === 'string' ? value : rule.default;
  }

  return typeof value === 'boolean' ? value : rule.default;
};

// Sempre devolve todas as chaves conhecidas. Valor salvo do tipo errado cai no
// padrao em vez de vazar para o app.
export const resolveAccountSettings = (stored) => {
  const source = isPlainObject(stored) ? stored : {};

  return KNOWN_KEYS.reduce((settings, key) => {
    const rule = ACCOUNT_SETTINGS_SCHEMA[key];

    return {
      ...settings,
      [key]: resolveStoredValue(key, rule, source[key]),
    };
  }, {});
};

// Valida uma chave. Devolve `{ value }` (ja normalizado) ou `{ error }`.
const parseSettingValue = (key, value) => {
  const rule = ACCOUNT_SETTINGS_SCHEMA[key];

  if (rule.type === 'financeDisplay') {
    if (!isPlainObject(value)) {
      return { error: `${key} deve ser um objeto.` };
    }

    const keys = Object.keys(value);
    if (keys.length === 0) {
      return { error: `${key}: informe ao menos uma preferência.` };
    }

    const defaults = rule.default;
    const unknownKey = keys.find((subkey) => !Object.hasOwn(defaults, subkey));
    if (unknownKey) {
      return { error: `Preferência desconhecida em ${key}: ${unknownKey}.` };
    }

    const invalidKey = keys.find((subkey) => typeof value[subkey] !== 'boolean');
    if (invalidKey) {
      return { error: `${key}.${invalidKey} deve ser verdadeiro ou falso.` };
    }

    return { value: { ...value } };
  }

  if (rule.type === 'templates') {
    return parseTemplateList(key, value);
  }

  if (rule.type === 'text') {
    if (typeof value !== 'string') {
      return { error: `${key} deve ser um texto.` };
    }

    const trimmed = value.trim();
    if (trimmed.length > rule.maxLength) {
      return { error: `${key} deve ter até ${rule.maxLength} caracteres.` };
    }

    return { value: trimmed };
  }

  if (typeof value !== 'boolean') {
    return { error: `${key} deve ser verdadeiro ou falso.` };
  }

  return { value };
};

// Atualizacao parcial: so chaves conhecidas, cada uma no seu tipo.
// Devolve `{ changes }` ou `{ error }`.
export const parseAccountSettingsChanges = (body) => {
  if (!isPlainObject(body)) {
    return { error: 'Envie as preferências como objeto.' };
  }

  const keys = Object.keys(body);

  if (keys.length === 0) {
    return { error: 'Informe ao menos uma preferência.' };
  }

  const unknownKey = keys.find((key) => !KNOWN_KEYS.includes(key));
  if (unknownKey) {
    return { error: `Preferência desconhecida: ${unknownKey}.` };
  }

  const changes = {};

  for (const key of keys) {
    const { value, error } = parseSettingValue(key, body[key]);
    if (error) {
      return { error };
    }

    changes[key] = value;
  }

  return { changes };
};
