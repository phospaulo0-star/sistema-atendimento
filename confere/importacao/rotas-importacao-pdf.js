'use strict';

const crypto = require('node:crypto');
const { criarMiddlewareSessao } = require('../seguranca/sessoes');
const { podeIniciarImportacao, exigirArea } = require('../seguranca/autorizacao');
const { podeOperarConta } = require('../seguranca/senhas-diarias');
const { validarBufferPdf, MAX_PDF_BYTES } = require('./armazenamento-pdf');
const { validarERegistrarTentativa } = require('./servico-validacao-pdf');

function criarRouterImportacaoPdf({ express, pool, sessoes, servicoSenhasDiarias, armazenamento }) {
  if (!express?.Router || !pool?.query || !pool?.connect || !sessoes || !servicoSenhasDiarias?.exigirValidacao) {
    throw new TypeError('Dependências da rota de importação PDF são obrigatórias.');
  }
  const router = express.Router();
  const sessaoMiddleware = criarMiddlewareSessao(sessoes);

  function exigirSessao(req, res, next) {
    if (!req.auth?.user || !req.auth?.sessionId) {
      return res.status(401).json({ ok: false, erro: 'SESSAO_NAO_AUTENTICADA' });
    }
    return next();
  }

  function exigirArmazenamento(_req, res, next) {
    if (!armazenamento) {
      return res.status(503).json({
        ok: false,
        erro: 'ARMAZENAMENTO_PDF_NAO_CONFIGURADO',
        mensagem: 'O recebimento de PDFs está indisponível até configurar armazenamento privado persistente.'
      });
    }
    return next();
  }

  router.post('/upload', sessaoMiddleware, exigirSessao, exigirArmazenamento,
    express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: MAX_PDF_BYTES }),
    async (req, res, next) => {
      let client;
      let arquivoSalvo = false;
      let arquivoChave;
      try {
        const usuario = req.auth.user;
        const areaId = String(req.query?.areaId || '');
        if (!/^[a-zA-Z0-9_-]{1,100}$/.test(areaId)) {
          return res.status(400).json({ ok: false, erro: 'AREA_OBRIGATORIA' });
        }
        if (!podeIniciarImportacao(usuario, areaId)) {
          return res.status(403).json({ ok: false, erro: 'SEM_PERMISSAO_INICIAR_IMPORTACAO' });
        }
        if (!Buffer.isBuffer(req.body)) {
          return res.status(400).json({ ok: false, erro: 'PDF_OBRIGATORIO' });
        }
        const hash = validarBufferPdf(req.body);
        const areaResult = await pool.query(
          'SELECT id, conta_codigo, ativa FROM confere.areas WHERE id = $1',
          [areaId]
        );
        const area = areaResult.rows[0];
        if (!area || area.ativa !== true) {
          return res.status(404).json({ ok: false, erro: 'AREA_NAO_ENCONTRADA_OU_INATIVA' });
        }
        if (usuario.perfil === 'RESPONSAVEL_AREA') exigirArea(usuario, areaId);
        if (!podeOperarConta(usuario, area.conta_codigo)) {
          return res.status(403).json({ ok: false, erro: 'SEM_ACESSO_A_CONTA' });
        }
        const senhaDiariaOk = await servicoSenhasDiarias.exigirValidacao({
          sessaoId: req.auth.sessionId, contaCodigo: area.conta_codigo
        });
        if (!senhaDiariaOk) {
          return res.status(403).json({ ok: false, erro: 'SENHA_DIARIA_NAO_VALIDADA' });
        }

        const importacaoId = crypto.randomUUID();
        arquivoChave = crypto.randomUUID();
        client = await pool.connect();
        await client.query('BEGIN');
        const areaBloqueada = await client.query(
          'SELECT id, conta_codigo, ativa FROM confere.areas WHERE id = $1 FOR UPDATE',
          [areaId]
        );
        const atual = areaBloqueada.rows[0];
        if (!atual || atual.ativa !== true || atual.conta_codigo !== area.conta_codigo) {
          const error = new Error('A área foi alterada ou desativada durante o upload.');
          error.statusHttp = 409;
          error.codigo = 'AREA_ALTERADA_DURANTE_UPLOAD';
          throw error;
        }

        // Identidade, sessão e vínculo são revalidados no servidor dentro da transação.
        const identidade = await client.query(
          `SELECT u.id
             FROM confere.usuarios u
             JOIN confere.sessoes s ON s.usuario_id = u.id
            WHERE u.id = $1 AND u.ativo = TRUE AND u.perfil = $4 AND s.id = $2
              AND s.revogada_em IS NULL
              AND (s.expira_em IS NULL OR s.expira_em > now())
              AND (
                $4 IN ('CHEFE', 'AUXILIAR')
                OR ($4 = 'RESPONSAVEL_AREA' AND EXISTS (
                  SELECT 1 FROM confere.usuario_areas ua
                   WHERE ua.usuario_id = u.id AND ua.area_id = $3
                ))
              )
            LIMIT 1`,
          [usuario.id, req.auth.sessionId, areaId, usuario.perfil]
        );
        if (identidade.rowCount !== 1) {
          const error = new Error('Sessão ou permissão revogada durante o upload.');
          error.statusHttp = 403;
          error.codigo = 'SESSAO_OU_PERMISSAO_REVOGADA';
          throw error;
        }

        // Armazena primeiro sob chave aleatória privada; não grava bytes do PDF no Postgres.
        const armazenado = await armazenamento.salvar({ chave: arquivoChave, buffer: req.body });
        arquivoSalvo = true;
        const hashVerificado = validarBufferPdf(req.body);
        if (hashVerificado !== hash) {
          const error = new Error('O conteúdo do PDF mudou durante o processamento.');
          error.statusHttp = 409;
          error.codigo = 'HASH_PDF_DIVERGENTE';
          throw error;
        }
        const lote = await client.query(
          `INSERT INTO confere.importacoes
             (id, area_id, enviado_por, status, arquivo_hash_sha256, arquivo_nome, arquivo_tamanho_bytes, criado_em)
           VALUES ($1, $2, $3, 'RECEBIDA', $4, 'relacao.pdf', $5, now())
           RETURNING id, area_id, status, arquivo_hash_sha256, criado_em`,
          [importacaoId, areaId, usuario.id, hash, armazenado.tamanhoBytes]
        );
        await client.query(
          `UPDATE confere.importacoes
              SET resumo = jsonb_set(COALESCE(resumo, '{}'::jsonb), '{arquivo_storage_key}', to_jsonb($2::text), TRUE)
            WHERE id = $1`,
          [importacaoId, arquivoChave]
        );
        await client.query('COMMIT');
        return res.status(201).json({
          ok: true,
          importacao: {
            id: lote.rows[0].id,
            areaId: lote.rows[0].area_id,
            status: lote.rows[0].status,
            hashArquivoSha256: lote.rows[0].arquivo_hash_sha256,
            tamanhoBytes: armazenado.tamanhoBytes,
            recebidoEm: lote.rows[0].criado_em
          }
        });
      } catch (error) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (arquivoSalvo && arquivoChave) await armazenamento.remover(arquivoChave).catch(() => {});
        return next(error);
      } finally {
        client?.release();
      }
    });

  router.post('/:importacaoId/validar', sessaoMiddleware, exigirSessao, exigirArmazenamento, async (req, res, next) => {
    try {
      const importacaoId = String(req.params.importacaoId || '');
      if (!/^[0-9a-f-]{36}$/i.test(importacaoId)) {
        return res.status(400).json({ ok: false, erro: 'IMPORTACAO_ID_INVALIDO' });
      }
      const consulta = await pool.query(
        `SELECT i.id, i.area_id, i.arquivo_hash_sha256, i.status, a.conta_codigo
           FROM confere.importacoes i
           JOIN confere.areas a ON a.id = i.area_id
          WHERE i.id = $1 AND a.ativa = TRUE`,
        [importacaoId]
      );
      const lote = consulta.rows[0];
      if (!lote) return res.status(404).json({ ok: false, erro: 'LOTE_NAO_ENCONTRADO' });
      const usuario = req.auth.user;
      if (usuario.perfil !== 'RESPONSAVEL_AREA' || !Array.isArray(usuario.areas) || !usuario.areas.includes(lote.area_id)) {
        return res.status(403).json({ ok: false, erro: 'SEM_PERMISSAO_VALIDAR_PDF' });
      }
      const arquivoChave = await pool.query(
        `SELECT resumo->>'arquivo_storage_key' AS arquivo_storage_key
           FROM confere.importacoes WHERE id = $1 AND area_id = $2`,
        [importacaoId, lote.area_id]
      );
      const chave = arquivoChave.rows[0]?.arquivo_storage_key;
      if (!chave) {
        return res.status(503).json({ ok: false, erro: 'REFERENCIA_ARQUIVO_AUSENTE' });
      }
      if (!podeOperarConta(usuario, lote.conta_codigo)) {
        return res.status(403).json({ ok: false, erro: 'SEM_ACESSO_A_CONTA' });
      }
      const senhaDiariaOk = await servicoSenhasDiarias.exigirValidacao({
        sessaoId: req.auth.sessionId,
        contaCodigo: lote.conta_codigo
      });
      if (!senhaDiariaOk) {
        return res.status(403).json({ ok: false, erro: 'SENHA_DIARIA_NAO_VALIDADA' });
      }
      const arquivo = await armazenamento.ler(chave);
      const resultado = await validarERegistrarTentativa({
        pool, servicoSenhasDiarias, ator: usuario, sessaoId: req.auth.sessionId,
        importacaoId, arquivoBuffer: arquivo.buffer
      });
      return res.json({ ok: true, validacao: resultado });
    } catch (error) {
      return next(error);
    }
  });
  return router;
}

module.exports = { criarRouterImportacaoPdf };
