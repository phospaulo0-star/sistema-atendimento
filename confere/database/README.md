# Banco de testes do CONFERE

Este módulo de conexão é isolado e não está integrado ao servidor principal.

## Variáveis obrigatórias

Configurar somente no futuro serviço de desenvolvimento/homologação do CONFERE:

- `CONFERE_DATABASE_URL`: URL do PostgreSQL exclusivo de desenvolvimento/teste.
- `CONFERE_DB_ENV`: deve ser `development` ou `test`.
- `CONFERE_DB_ALLOWED_HOST`: hostname exato autorizado para a conexão do CONFERE.

A variável `DATABASE_URL` existente pertence ao Sistema Atendimento e nunca será usada como fallback.

## Proteções implementadas

1. Recusa ausência de qualquer configuração obrigatória.
2. Recusa ambiente diferente de `development` ou `test`.
3. Compara o hostname da URL com a allowlist exata.
4. Recusa reutilizar a mesma URL de `DATABASE_URL`.
5. Aceita somente URLs PostgreSQL.
6. Não conecta automaticamente ao importar o módulo.
7. Não cria schema ou tabelas e não executa migrações.
8. O teste de conexão executa somente uma consulta `SELECT` de identificação.

## Uso futuro

```js
const {
  testarConexaoConfere,
  fecharPoolConfere
} = require('./database/pool');

try {
  const diagnostico = await testarConexaoConfere();
  // Exibir somente informações não sensíveis ao administrador.
} finally {
  await fecharPoolConfere();
}
```

Não imprimir `CONFERE_DATABASE_URL`, credenciais, tokens ou objetos de configuração nos logs.

## Antes de configurar

- Criar um banco/branch Neon exclusivo para desenvolvimento ou homologação.
- Confirmar o hostname diretamente no painel do Neon.
- Configurar as três variáveis somente no serviço Render exclusivo do CONFERE.
- Não copiar a URL de produção.
- Testar a conexão antes de criar qualquer schema.
- Executar migrações somente após revisão e autorização explícita.

Nenhuma conexão é realizada por este arquivo enquanto ele não for chamado pela aplicação.


## Documentos do fluxo de importação PDF

- `ESPECIFICACAO-VALIDACAO-PDF-COMPLETO-V1.md`: critérios para aceitar somente PDFs completos e impedir ausências em arquivos parciais.
- `FLUXO-IMPORTACAO-CONCILIACAO-PDF-V1.md`: etapas de upload, staging, conciliação, revisão humana e aplicação.
- `migrations/TESTES-COMPORTAMENTAIS-IMPORTACAO-RODADA-1.md`: resultados dos testes estruturais isolados em branch Neon temporária.
- `CONTRATO-TRANSACIONAL-APLICACAO-IMPORTACAO-V1.md`: bloqueios, validações, idempotência, fotografia-base, rollback e matriz de testes para a futura API.

Esses documentos são especificações e relatórios; não significam que o parser, os endpoints ou o serviço de aplicação já estejam implementados.


## Módulo inicial de regras de importação

Foi criado `../importacao/regras-aplicacao.js` com validações puras de pré-condições para a futura aplicação de lotes e `../importacao/regras-aplicacao.test.js` com testes usando o módulo nativo `node:test`.

Para executar localmente a partir da raiz do repositório:

```bash
node --test confere/importacao/regras-aplicacao.test.js
```

**Limite importante:** essas regras não fazem autenticação, consultas, bloqueios, transação, parser de PDF nem escrita no banco. A API deverá consultar os dados sob bloqueio no PostgreSQL e só então chamar a validação. Os testes unitários deste módulo foram executados pela automação GitHub Actions na branch `feature/confere-pavilhoes` e passaram na execução registrada em 28/11/2026. Isso confirma somente os testes automatizados incluídos no workflow; não substitui testes de integração com PostgreSQL nem testes HTTP/browser.


### Reforços da pré-validação (rodada seguinte)

O módulo `confere/importacao/regras-aplicacao.js` também verifica:
- vínculo de cada linha com uma página física válida;
- reconciliação da quantidade de linhas por página;
- página marcada como vazia sem linhas extraídas;
- autoria das decisões pelo Responsável autenticado;
- presença de cadastro-alvo para ATUALIZAR, MOVER, EXCLUIR e VINCULAR.

Os testes correspondentes foram acrescentados em `confere/importacao/regras-aplicacao.test.js` e passaram na execução de CI registrada em 28/11/2026. Ainda precisam ser ampliados para cobrir os bloqueios adicionais e repetidos como testes de integração com PostgreSQL. A função permanece uma pré-validação pura: não substitui transação, locks, autorização consultada no banco nem idempotência do comando.


## Estado real do ambiente Neon

- `ESTADO-REAL-NEON-2026-11-26.md`: fotografia de estado do banco dedicado, objetos encontrados, migrations ausentes e próximos passos seguros. Este relatório é somente diagnóstico; não autoriza aplicar migrations.

- `migrations/VALIDACAO-003-004-2026-11-26.md`: revisão e testes comportamentais das migrations 003 e 004 em branch Neon temporária descartada; a branch permanente não foi alterada.


## Regra de transferência entre áreas (revisada em 26/11/2026)

- Entre áreas da mesma conta (C ou D): Responsável da área de origem efetiva diretamente, sem aceite do destino.
- Entre contas distintas: exige aceite do Responsável da área de destino.
- A revisão e os testes sintéticos estão registrados em `migrations/REVISAO-MIGRACAO-004.md`.
- A função SQL está versionada, mas não foi aplicada à branch permanente `confere-dev`.


## Situação das migrations de importação

- As estruturas correspondentes às migrations 005 e 006 foram encontradas na branch permanente `confere-dev` durante inspeção de schema em 29/11/2026 (tabelas `importacao_paginas`, `fotografias_area`, `importacao_operacoes`, colunas de completude e constraints relacionadas). A documentação anterior que dizia que 005/006 não estavam aplicadas estava desatualizada e foi corrigida por esta observação.
- A migration 005 registra páginas, fotografias e identificador idempotente por linha.
- A migration 006 registra confirmação formal de completude e idempotência do comando de aplicação do lote.
- No contrato transacional, o identificador do comando (`importacao_operacoes.operation_id`) é distinto dos identificadores únicos por linha (`importacao_linhas.operation_id` e `historico_eventos.operation_id`). A API também deve correlacionar auditorias pelo identificador do comando.
- Nenhuma migration será aplicada, nem haverá deploy ou carga de dados reais, sem autorização específica.


### Bloqueios adicionais da pré-validação do PDF (29/11/2026)

A função `validarPreCondicoesAplicacao` passou a exigir uma projeção técnica confiável do parser, montada exclusivamente pela API: hash igual ao arquivo do lote, quantidade de páginas igual à confirmação humana, totais aprovados e lista de pendências vazia. Foram acrescentados testes negativos para ausência de validação, hash divergente, totais não aprovados, pendências estruturais e divergência de páginas. A execução GitHub Actions `46205185758` concluiu com sucesso. A persistência do envelope mínimo de validação ainda requer desenho de schema; não se deve guardar o resultado integral do parser nem confiar em dados enviados pelo navegador. Testes de integração PostgreSQL e HTTP continuam pendentes.


### Envelope mínimo de validação técnica (29/11/2026)

- `migrations/007-envelope-validacao-pdf.sql` propõe a tabela `importacao_validacoes`, com histórico por tentativa, hash do arquivo, motor/versão, contagens, aprovação dos totais, resumo numérico e pendências sanitizadas. É somente um rascunho versionado; não foi aplicado ao Neon.
- `../importacao/envelope-validacao-pdf.js` converte a saída do parser em metadados mínimos e remove conteúdo extraído, nomes, dados brutos e campos não permitidos.
- `../importacao/envelope-validacao-pdf.test.js` verifica a sanitização e os campos obrigatórios.
- A API deverá criar cada tentativa sob lock do lote, consultar a última tentativa por número e tratar a tabela como append-only. A role da aplicação deverá ter somente SELECT/INSERT nessa tabela.
- A migration 007 ainda exige revisão de schema, privilégios e testes em branch Neon temporária. Não foi aplicada à branch permanente nem houve alteração no Render.

- `../importacao/repositorio-validacao-pdf.js` implementa a gravação parametrizada do envelope sob `SELECT ... FOR UPDATE` no lote, aloca tentativa sequencial, confere o SHA-256 com o arquivo da importação e projeta o registro persistido para a pré-validação. O chamador é responsável por abrir/confirmar/reverter a transação e autenticar o operador.
- `../importacao/repositorio-validacao-pdf.test.js` usa um cliente PostgreSQL simulado para verificar a ordem das consultas, sequência, hash, lote encerrado e projeção. Esses testes são unitários com mock; ainda não comprovam comportamento real do PostgreSQL, locks concorrentes, constraints ou rollback real.


### Teste de integração da migration 007 (29/11/2026)

A migration 007 foi preparada e testada em uma branch Neon temporária derivada de `confere-dev`, sem aplicar alterações à branch permanente. Foram verificados:

- criação da tabela, colunas, FKs, checks, índice de consulta e unicidade por `(importacao_id, tentativa)`;
- `confere_app` com SELECT/INSERT e sem UPDATE/DELETE/TRUNCATE;
- inserção sintética válida, sem dados de internos;
- bloqueio de tentativa duplicada pela constraint única;
- bloqueio de divergência entre `quantidade_pendencias` e o tamanho do array JSON;
- rollback transacional: após falha por tentativa duplicada, a tentativa anterior da mesma transação não permaneceu gravada;
- duas transações concorrentes que bloquearam o mesmo lote receberam tentativas sequenciais 2 e 3;
- descarte da branch temporária ao final dos testes.

A migration 007 continua apenas versionada no GitHub. Nenhuma tabela foi criada na branch permanente `confere-dev`. O relatório detalhado está em `migrations/VALIDACAO-007-2026-11-29.md`.
