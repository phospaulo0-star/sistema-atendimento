-- CONFERE DOS PAVILHÕES
-- Migration 007 — envelope mínimo e histórico de validação técnica do PDF.
-- Depende das migrations 001, 002, 005 e 006.
-- RASCUNHO VERSIONADO PARA REVISÃO. NÃO APLICAR NO NEON SEM AUTORIZAÇÃO.
--
-- Guarda somente metadados técnicos e pendências sanitizadas.
-- Não armazena texto extraído, nomes, conteúdo bruto, RGI ou linhas do PDF.

CREATE TABLE confere.importacao_validacoes (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 importacao_id UUID NOT NULL REFERENCES confere.importacoes(id) ON DELETE RESTRICT,
 validada_por UUID NOT NULL REFERENCES confere.usuarios(id) ON DELETE RESTRICT,
 tentativa INTEGER NOT NULL CHECK (tentativa > 0),
 hash_arquivo_sha256 CHAR(64) NOT NULL
  CHECK (hash_arquivo_sha256 ~ '^[0-9a-fA-F]{64}$'),
 nome_motor TEXT NOT NULL,
 versao_motor TEXT NOT NULL,
 validacao_tecnica_concluida BOOLEAN NOT NULL,
 quantidade_paginas INTEGER NOT NULL CHECK (quantidade_paginas > 0),
 quantidade_registros_extraidos INTEGER NOT NULL CHECK (quantidade_registros_extraidos >= 0),
 quantidade_celas_identificadas INTEGER NOT NULL CHECK (quantidade_celas_identificadas >= 0),
 quantidade_pendencias INTEGER NOT NULL CHECK (quantidade_pendencias >= 0),
 validacao_totais_aprovada BOOLEAN NOT NULL,
 resumo_totais JSONB NOT NULL,
 pendencias_de_revisao JSONB NOT NULL,
 validada_em TIMESTAMPTZ NOT NULL DEFAULT now(),
 CONSTRAINT uq_importacao_validacao_tentativa UNIQUE (importacao_id, tentativa),
 CHECK (jsonb_typeof(resumo_totais) = 'object'),
 CHECK (jsonb_typeof(pendencias_de_revisao) = 'array'),
 CHECK (
   (quantidade_pendencias = jsonb_array_length(pendencias_de_revisao))
 )
);

CREATE INDEX ix_importacao_validacoes_lote_tentativa
 ON confere.importacao_validacoes(importacao_id, tentativa DESC);

REVOKE UPDATE, DELETE, TRUNCATE ON TABLE confere.importacao_validacoes FROM confere_app;\nGRANT SELECT, INSERT ON TABLE confere.importacao_validacoes TO confere_app;\n\nCOMMENT ON TABLE confere.importacao_validacoes IS
 'Histórico de tentativas de validação técnica; a API deve tratá-lo como append-only e conceder à role de aplicação somente SELECT/INSERT, nunca UPDATE/DELETE. Armazenar apenas metadados e pendências sanitizadas.';
