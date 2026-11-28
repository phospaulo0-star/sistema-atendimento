-- Migration 007: sessões persistentes do CONFERE.
-- Sessões não expiram por inatividade; o encerramento normal é por logout explícito.
-- expira_em permanece NULL para sessões persistentes e permite expiração futura
-- somente quando uma política explícita vier a ser aprovada.

CREATE TABLE IF NOT EXISTS confere.sessoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id uuid NOT NULL REFERENCES confere.usuarios(id) ON DELETE RESTRICT,
  token_hash char(64) NOT NULL UNIQUE,
  criada_em timestamptz NOT NULL DEFAULT now(),
  ultimo_uso_em timestamptz NOT NULL DEFAULT now(),
  expira_em timestamptz NULL,
  revogada_em timestamptz NULL,
  motivo_revogacao text NULL,
  ip_hash char(64) NULL,
  user_agent text NULL,
  CONSTRAINT ck_sessoes_expiracao CHECK (expira_em IS NULL OR expira_em > criada_em),
  CONSTRAINT ck_sessoes_revogacao CHECK (
    (revogada_em IS NULL AND motivo_revogacao IS NULL)
    OR revogada_em IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS ix_sessoes_usuario_ativas
  ON confere.sessoes (usuario_id, criada_em DESC)
  WHERE revogada_em IS NULL;

CREATE INDEX IF NOT EXISTS ix_sessoes_expiracao
  ON confere.sessoes (expira_em)
  WHERE expira_em IS NOT NULL AND revogada_em IS NULL;
