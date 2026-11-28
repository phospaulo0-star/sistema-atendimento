-- CONFERE DOS PAVILHÕES
-- Migration 011 — suporte ao RGI no cadastro e na conciliação do PDF.
-- Depende da estrutura inicial (001).
-- Arquivo versionado para revisão; NÃO aplicar automaticamente em confere-dev.
--
-- O RGI é armazenado como texto para preservar zeros à esquerda e formatos
-- alfanuméricos. Os índices são de consulta e não impõem unicidade nesta fase:
-- duplicidades devem ser identificadas e resolvidas na tela de revisão do lote.

ALTER TABLE confere.internos
 ADD COLUMN rgi TEXT;

ALTER TABLE confere.importacao_linhas
 ADD COLUMN rgi_extraido TEXT;

CREATE INDEX ix_internos_rgi_normalizado
 ON confere.internos (lower(btrim(rgi)))
 WHERE rgi IS NOT NULL AND btrim(rgi) <> '';

CREATE INDEX ix_importacao_linhas_rgi_normalizado
 ON confere.importacao_linhas (lower(btrim(rgi_extraido)))
 WHERE rgi_extraido IS NOT NULL AND btrim(rgi_extraido) <> '';

COMMENT ON COLUMN confere.internos.rgi IS
 'RGI do interno, preservado como texto para manter zeros à esquerda e formatos alfanuméricos.';

COMMENT ON COLUMN confere.importacao_linhas.rgi_extraido IS
 'RGI extraído da linha do PDF; deve ser revisado antes de vincular ou atualizar cadastro.';
