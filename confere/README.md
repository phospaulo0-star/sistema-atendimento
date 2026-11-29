# CONFERE DOS PAVILHÕES

Módulo em desenvolvimento isolado na branch `feature/confere-pavilhoes`.

## Regras de isolamento

- O CONFERE permanece no servidor e na estrutura próprios; não modifica os módulos do Sistema Atendimento.
- Não registrar rotas do CONFERE no servidor principal.
- Não executar SQL contra o Neon de produção nem usar `DATABASE_URL` como fallback.
- O serviço Render do CONFERE é separado, com deploy manual e auto-deploy desligado.
- Toda alteração permanece nesta branch até revisão e aprovação.

## Importação por PDF

- Um PDF separado por pavilhão/área; a área é informada explicitamente e conferida no servidor.
- A rota `POST /imports/upload?areaId=<id>` recebe o corpo binário do PDF (não aceita dados de extração enviados pelo navegador).
- O servidor exige sessão autenticada, perfil autorizado, vínculo à área, senha diária da conta e revalidação da sessão/vínculo durante a transação.
- O endpoint `POST /imports/:importacaoId/validar` lê a chave privada associada ao lote no campo JSONB `resumo`, recupera o arquivo do armazenamento e executa o parser exclusivamente no servidor. A permissão de validação é exclusiva do Responsável vinculado à área.
- Assinatura e tamanho (máximo 25 MB) são verificados e o hash SHA-256 é calculado no servidor.
- A resposta contém apenas identificadores e metadados mínimos do lote; não retorna nomes, linhas ou dados pessoais extraídos.
- O PDF original fica em armazenamento privado separado, não no PostgreSQL.
- Sem backend persistente configurado, o endpoint responde HTTP 503 e não aceita nem registra o PDF.
- A integração da rota foi implementada na branch, mas o CI e o teste de integração com o Neon de homologação ainda precisam confirmar a execução ponta a ponta.
- O backend local de desenvolvimento/testes grava com permissões restritas e nomes UUID. Em Render, filesystem local só pode ser usado sob volume persistente montado em `/var/data`; o disco efêmero é bloqueado.
- Adaptador S3 foi implementado com AWS SDK v3, envio/leitura/exclusão, hash SHA-256, limite de 25 MB e criptografia no servidor `AES256`. A região é validada como São Paulo (`sa-east-1`); endpoint customizado exige HTTPS. O SDK usa a cadeia padrão de credenciais (preferencialmente IAM Role), sem chaves no código.\n- O adaptador S3 permanece BLOQUEADO por padrão. Para habilitá-lo, além de bucket e região, é obrigatório definir `CONFERE_PDF_S3_READY=true` somente após checklist externo: bucket privado, bloqueio total de acesso público, criptografia e regra de ciclo de vida/retencao revisadas, credenciais mínimas e logs/auditoria. O bucket e a política de retenção ainda não foram escolhidos/configurados.\n- A aplicação não consegue provar sozinha que a política de acesso público ou o ciclo de vida do bucket está correto; o sinalizador `READY` é uma liberação operacional manual e não substitui a revisão no provedor.

## Validação e segurança dos dados

- O parser em `importacao/leitor-pdf.js` processa no servidor, limita 300 páginas e verifica a integridade.
- `servico-validacao-pdf.js` valida sessão, perfil, vínculo, senha diária e hash do arquivo, registrando apenas o envelope técnico mínimo.
- Extração estruturada precisa ser calibrada com PDFs sanitizados representativos das oito áreas.
- PDF incompleto/corrompido/ilegível ou com inconsistências relevantes não gera candidatos de ausência nem substitui a última fotografia válida.
- Nenhum interno será excluído automaticamente por ausência. Toda decisão depende de revisão humana e trilha de auditoria.

## Arquitetura

- `seguranca/`: autenticação, sessões, permissões e senhas diárias.
- `database/`: pool isolado e migrations do schema `confere`; aplicação não executa migrations automaticamente.
- `importacao/`: leitor, armazenamento privado, rotas e serviços de validação.
- `public/`: interface exclusiva do CONFERE.
- Senha diária válida das 08:00 às 08:00 em `America/Campo_Grande`.
- Sessões sem timeout por inatividade conforme decisão do projeto; logout manual revoga a sessão.

## Homologação

- Serviço exclusivo `confere-pavilhoes-homologacao`, branch `feature/confere-pavilhoes`, deploy manual.
- Build: `npm install --prefix confere --omit=dev`; inicialização: `node confere/server.js`.
- O serviço está no plano Free e não tem armazenamento persistente configurado. Portanto, mantenha `CONFERE_PDF_STORAGE` vazio. O upload responderá 503.
- Não carregar PDFs reais nesta fase.
- Não publicar nem sincronizar o Render automaticamente a partir deste trabalho.

## Testes

No diretório `confere/`:
- `npm test`: testes de autenticação, autorização, senha diária, importação e armazenamento.
- `npm run check`: verificação sintática dos arquivos JavaScript.

## Próximas decisões

1. Escolher armazenamento privado persistente e região compatível com os requisitos do projeto.
2. Definir retenção, expurgo e auditoria dos originais.
3. Provisionar credenciais no painel protegido, nunca no Git.
4. Testar upload e validação com PDFs sintéticos/sanitizados.
5. Calibrar extração estruturada, staging e tela de revisão.
6. Revisar migrations antes de qualquer alteração no Neon de homologação.
7. Integrar ao sistema principal somente após autorização expressa.
