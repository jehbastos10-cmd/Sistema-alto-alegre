// Cria o schema do banco (idempotente) — usado no deploy do Render e localmente
const { pool } = require('./index');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS usuarios (
  id SERIAL PRIMARY KEY,
  username VARCHAR(60) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  nome VARCHAR(120) NOT NULL DEFAULT '',
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS configuracoes_financeiras (
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  saldo_inicial NUMERIC(12,2) NOT NULL,
  data_base DATE NOT NULL,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS categorias (
  id SERIAL PRIMARY KEY,
  nome VARCHAR(80) NOT NULL,
  tipo VARCHAR(10) NOT NULL CHECK (tipo IN ('receita','despesa')),
  cor VARCHAR(9) NOT NULL DEFAULT '#2e7d32'
);

CREATE TABLE IF NOT EXISTS sessoes (
  id UUID PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  expira_em TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessoes_expira ON sessoes(expira_em);

CREATE TABLE IF NOT EXISTS transacoes (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo VARCHAR(10) NOT NULL CHECK (tipo IN ('receita','despesa')),
  categoria_id INTEGER REFERENCES categorias(id) ON DELETE SET NULL,
  descricao VARCHAR(200) NOT NULL,
  valor NUMERIC(12,2) NOT NULL CHECK (valor > 0),
  data DATE NOT NULL,
  vencimento DATE,
  status VARCHAR(12) NOT NULL DEFAULT 'pago' CHECK (status IN ('pago','pendente','cancelado')),
  forma_pagamento VARCHAR(30) NOT NULL DEFAULT 'dinheiro',
  observacoes TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_trans_data ON transacoes(data);
CREATE INDEX IF NOT EXISTS idx_trans_status ON transacoes(status);
CREATE INDEX IF NOT EXISTS idx_trans_usuario_data ON transacoes(usuario_id, data);

CREATE TABLE IF NOT EXISTS orcamentos (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  categoria_id INTEGER NOT NULL REFERENCES categorias(id) ON DELETE CASCADE,
  ano INTEGER NOT NULL,
  mes INTEGER NOT NULL CHECK (mes BETWEEN 1 AND 12),
  valor_limite NUMERIC(12,2) NOT NULL CHECK (valor_limite >= 0),
  UNIQUE (usuario_id, categoria_id, ano, mes)
);

CREATE TABLE IF NOT EXISTS metas (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  titulo VARCHAR(120) NOT NULL,
  valor_alvo NUMERIC(12,2) NOT NULL CHECK (valor_alvo > 0),
  valor_atual NUMERIC(12,2) NOT NULL DEFAULT 0,
  prazo DATE,
  concluida BOOLEAN NOT NULL DEFAULT false,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS despesas_projetadas (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  descricao VARCHAR(200) NOT NULL,
  valor NUMERIC(12,2) NOT NULL CHECK (valor > 0),
  data_prevista DATE NOT NULL,
  categoria_id INTEGER REFERENCES categorias(id) ON DELETE SET NULL,
  observacoes TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS projetos_fazenda (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  titulo VARCHAR(120) NOT NULL,
  descricao VARCHAR(500),
  orcamento_estimado NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (orcamento_estimado >= 0),
  prazo DATE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE transacoes
  ADD COLUMN IF NOT EXISTS projeto_id INTEGER REFERENCES projetos_fazenda(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_trans_projeto_status ON transacoes(projeto_id, status);

CREATE TABLE IF NOT EXISTS etapas_projeto (
  id SERIAL PRIMARY KEY,
  projeto_id INTEGER NOT NULL REFERENCES projetos_fazenda(id) ON DELETE CASCADE,
  titulo VARCHAR(120) NOT NULL,
  custo_estimado NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (custo_estimado >= 0),
  prazo DATE,
  concluida BOOLEAN NOT NULL DEFAULT false,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS vendas_gado (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  transacao_id INTEGER REFERENCES transacoes(id) ON DELETE SET NULL,
  descricao VARCHAR(200) NOT NULL,
  quantidade INTEGER NOT NULL DEFAULT 0 CHECK (quantidade >= 0),
  peso_arrobas NUMERIC(10,2),
  valor NUMERIC(12,2) NOT NULL CHECK (valor > 0),
  comprador VARCHAR(120),
  data DATE NOT NULL,
  observacoes TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gado_usuario_data ON vendas_gado(usuario_id, data);

CREATE TABLE IF NOT EXISTS contas_pagar (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  titulo VARCHAR(120) NOT NULL,
  local VARCHAR(120),
  valor_total NUMERIC(12,2) NOT NULL CHECK (valor_total > 0),
  parcelas INTEGER NOT NULL CHECK (parcelas BETWEEN 1 AND 120),
  observacoes TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS parcelas_contas (
  id SERIAL PRIMARY KEY,
  conta_id INTEGER NOT NULL REFERENCES contas_pagar(id) ON DELETE CASCADE,
  numero INTEGER NOT NULL CHECK (numero >= 1),
  valor NUMERIC(12,2) NOT NULL CHECK (valor > 0),
  vencimento DATE NOT NULL,
  paga BOOLEAN NOT NULL DEFAULT false,
  paga_em DATE,
  transacao_id INTEGER REFERENCES transacoes(id) ON DELETE SET NULL,
  forma VARCHAR(30) NOT NULL DEFAULT 'dinheiro',
  UNIQUE (conta_id, numero)
);
CREATE INDEX IF NOT EXISTS idx_parcelas_venc ON parcelas_contas(vencimento);

CREATE TABLE IF NOT EXISTS mov_gado (
  id SERIAL PRIMARY KEY,
  especie VARCHAR(10) NOT NULL DEFAULT 'bovino' CHECK (especie IN ('bovino','ovino')),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  transacao_id INTEGER REFERENCES transacoes(id) ON DELETE SET NULL,
  tipo VARCHAR(10) NOT NULL CHECK (tipo IN ('entrada','venda','saida')),
  sexo VARCHAR(20) NOT NULL DEFAULT 'nao_informado' CHECK (sexo IN ('macho','femea','misto','nao_informado')),
  categoria VARCHAR(30) NOT NULL DEFAULT 'nao_informada' CHECK (categoria IN ('bezerro','bezerra','novilha','vaca_leiteira','vaca_seca','touro','boi','outros','nao_informada')),
  descricao VARCHAR(200) NOT NULL,
  quantidade INTEGER NOT NULL CHECK (quantidade > 0),
  peso_medio_arrobas NUMERIC(10,2),
  valor NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (valor >= 0),
  parceiro VARCHAR(120),
  data DATE NOT NULL,
  observacoes TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_movgado_usuario_data ON mov_gado(usuario_id, data);
ALTER TABLE mov_gado ADD COLUMN IF NOT EXISTS especie VARCHAR(10) NOT NULL DEFAULT 'bovino';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mov_gado_especie_check') THEN
    ALTER TABLE mov_gado ADD CONSTRAINT mov_gado_especie_check CHECK (especie IN ('bovino','ovino'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS locais_rebanho (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome VARCHAR(120) NOT NULL,
  tipo VARCHAR(20) NOT NULL DEFAULT 'fazenda' CHECK (tipo IN ('fazenda','curral','piquete','outro')),
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (usuario_id, nome)
);

CREATE TABLE IF NOT EXISTS silagem (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  local_id INTEGER REFERENCES locais_rebanho(id) ON DELETE SET NULL,
  tipo VARCHAR(60) NOT NULL,
  evento VARCHAR(20) NOT NULL CHECK (evento IN ('colheita','producao','uso','perda')),
  quantidade_toneladas NUMERIC(12,2) NOT NULL CHECK (quantidade_toneladas > 0),
  sacos INTEGER,
  kg_por_saco NUMERIC(10,2),
  peso_kg NUMERIC(12,2),
  custo NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (custo >= 0),
  data DATE NOT NULL,
  observacoes TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_silagem_usuario_data ON silagem(usuario_id, data);

CREATE TABLE IF NOT EXISTS configuracoes_silagem (
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  estoque_minimo_kg NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (estoque_minimo_kg >= 0),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plantios (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  local_id INTEGER REFERENCES locais_rebanho(id) ON DELETE SET NULL,
  cultura VARCHAR(60) NOT NULL,
  quantidade NUMERIC(12,3) NOT NULL CHECK (quantidade > 0),
  unidade VARCHAR(20) NOT NULL DEFAULT 'hectares' CHECK (unidade IN ('hectares','kg','sacos','mudas','metros')),
  investimento NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (investimento >= 0),
  data DATE NOT NULL,
  observacoes TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_plantios_usuario_data ON plantios(usuario_id, data);

CREATE TABLE IF NOT EXISTS equipamentos (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome VARCHAR(120) NOT NULL,
  tipo VARCHAR(20) NOT NULL CHECK (tipo IN ('maquina','veiculo','poco','irrigacao','outro')),
  marca_modelo VARCHAR(120),
  identificacao VARCHAR(60),
  horimetro_atual NUMERIC(12,2) CHECK (horimetro_atual >= 0),
  observacoes TEXT,
  ativo BOOLEAN NOT NULL DEFAULT true,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_equipamentos_usuario_ativo ON equipamentos(usuario_id, ativo);

CREATE TABLE IF NOT EXISTS manutencoes_equipamentos (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  equipamento_id INTEGER NOT NULL REFERENCES equipamentos(id) ON DELETE CASCADE,
  titulo VARCHAR(160) NOT NULL,
  tipo VARCHAR(20) NOT NULL CHECK (tipo IN ('preventiva','corretiva','inspecao','outro')),
  data_prevista DATE,
  horimetro_previsto NUMERIC(12,2) CHECK (horimetro_previsto >= 0),
  status VARCHAR(12) NOT NULL DEFAULT 'agendada' CHECK (status IN ('agendada','concluida')),
  data_realizada DATE,
  custo NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (custo >= 0),
  horimetro_real NUMERIC(12,2) CHECK (horimetro_real >= 0),
  observacoes TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status = 'concluida' OR data_prevista IS NOT NULL OR horimetro_previsto IS NOT NULL),
  CHECK ((status = 'concluida' AND data_realizada IS NOT NULL) OR (status = 'agendada' AND data_realizada IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_manutencoes_usuario_status_data ON manutencoes_equipamentos(usuario_id, status, data_prevista);

CREATE TABLE IF NOT EXISTS checklist (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  titulo VARCHAR(200) NOT NULL,
  feito BOOLEAN NOT NULL DEFAULT false,
  feito_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  expira_em TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_checklist_usuario ON checklist(usuario_id);
`;

// Migração leve: leva vendas antigas de vendas_gado para o modelo unificado (idempotente)
const MIGRACAO_GADO = `
ALTER TABLE mov_gado ADD COLUMN IF NOT EXISTS local_id INTEGER REFERENCES locais_rebanho(id) ON DELETE SET NULL;
ALTER TABLE mov_gado ADD COLUMN IF NOT EXISTS sexo VARCHAR(20) NOT NULL DEFAULT 'nao_informado';
ALTER TABLE mov_gado ADD COLUMN IF NOT EXISTS categoria VARCHAR(30) NOT NULL DEFAULT 'nao_informada';
INSERT INTO mov_gado (usuario_id, transacao_id, tipo, descricao, quantidade, peso_medio_arrobas, valor, parceiro, data, observacoes)
SELECT g.usuario_id, g.transacao_id, 'venda', g.descricao, g.quantidade,
       CASE WHEN g.quantidade > 0 AND g.peso_arrobas IS NOT NULL THEN round(g.peso_arrobas / g.quantidade, 2) END,
       g.valor, g.comprador, g.data, g.observacoes
  FROM vendas_gado g
  WHERE NOT EXISTS (SELECT 1 FROM mov_gado m WHERE m.usuario_id = g.usuario_id AND m.transacao_id = g.transacao_id);
`;

// Migração da silagem: colunas de sacos/peso em bancos existentes (idempotente)
const MIGRACAO_SILAGEM = `
ALTER TABLE silagem ADD COLUMN IF NOT EXISTS sacos INTEGER;
ALTER TABLE silagem ADD COLUMN IF NOT EXISTS kg_por_saco NUMERIC(10,2);
ALTER TABLE silagem ADD COLUMN IF NOT EXISTS peso_kg NUMERIC(12,2);
`;

const MIGRACAO_INTEGRIDADE = `
ALTER TABLE parcelas_contas ADD COLUMN IF NOT EXISTS transacao_id INTEGER REFERENCES transacoes(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_parcelas_transacao ON parcelas_contas(transacao_id) WHERE transacao_id IS NOT NULL;
ALTER TABLE mov_gado ADD COLUMN IF NOT EXISTS chave_idempotencia UUID;
CREATE UNIQUE INDEX IF NOT EXISTS idx_movgado_idempotencia ON mov_gado(usuario_id, chave_idempotencia) WHERE chave_idempotencia IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_parcelas_conta_paga ON parcelas_contas(conta_id, paga);
`;

const MIGRACAO_CATEGORIAS = `
ALTER TABLE categorias DROP CONSTRAINT IF EXISTS categorias_nome_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_categorias_nome_tipo ON categorias(nome, tipo);
`;

async function init() {
  const client = await pool.connect();
  try {
    await client.query(SCHEMA);
    await client.query(MIGRACAO_GADO);
    await client.query(MIGRACAO_SILAGEM);
    await client.query(MIGRACAO_INTEGRIDADE);
    await client.query(MIGRACAO_CATEGORIAS);
    console.log('✅ Schema criado/verificado com sucesso.');
  } finally {
    client.release();
  }
}

if (require.main === module) {
  init().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
}

module.exports = { init };
