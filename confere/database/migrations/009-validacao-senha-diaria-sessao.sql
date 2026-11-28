CREATE TABLE IF NOT EXISTS confere.validacoes_senhas_diarias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sessao_id uuid NOT NULL REFERENCES confere.sessoes(id) ON DELETE RESTRICT,
  conta_codigo text NOT NULL CHECK (conta_codigo IN ('A','B','C','D','VIRTUAL')),
  senha_diaria_id uuid NOT NULL REFERENCES confere.senhas_diarias(id) ON DELETE RESTRICT,
  validada_em timestamptz NOT NULL DEFAULT now(),
  valida_ate timestamptz NOT NULL,
  CONSTRAINT ck_validacao_diaria_intervalo CHECK (valida_ate > validada_em),
  CONSTRAINT uq_validacao_diaria_sessao_conta UNIQUE (sessao_id, conta_codigo, senha_diaria_id)
);
CREATE INDEX IF NOT EXISTS ix_validacoes_diarias_sessao
  ON confere.validacoes_senhas_diarias (sessao_id, conta_codigo, valida_ate DESC);