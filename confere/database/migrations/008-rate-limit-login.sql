-- Migration 008: controle persistente de tentativas de autenticação.
CREATE TABLE IF NOT EXISTS confere.tentativas_login (
  chave_hash char(64) PRIMARY KEY,
  tentativas integer NOT NULL DEFAULT 0,
  janela_inicio timestamptz NOT NULL DEFAULT now(),
  bloqueado_ate timestamptz NULL,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_tentativas_login_nao_negativas CHECK (tentativas >= 0)
);
CREATE INDEX IF NOT EXISTS ix_tentativas_login_bloqueio
  ON confere.tentativas_login (bloqueado_ate)
  WHERE bloqueado_ate IS NOT NULL;
