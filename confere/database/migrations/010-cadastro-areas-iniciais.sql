-- CONFERE DOS PAVILHÕES
-- Migration 010: cadastro inicial das oito áreas operacionais.
-- Preparada para revisão; NÃO aplicada automaticamente.
-- Inserção idempotente: códigos já existentes não são alterados.

INSERT INTO confere.areas (codigo, nome, conta_codigo)
VALUES
  ('PAV_A', 'Pavilhão A', 'A'),
  ('PAV_B', 'Pavilhão B', 'B'),
  ('PAV_C', 'Pavilhão C', 'C'),
  ('DISC_RISCO', 'Disciplinar Risco', 'C'),
  ('DISCIPLINAR', 'Disciplinar', 'C'),
  ('PAV_D', 'Pavilhão D', 'D'),
  ('CP', 'CP', 'D'),
  ('PAV_VIRTUAL', 'Virtual', 'VIRTUAL')
ON CONFLICT (codigo) DO NOTHING;
