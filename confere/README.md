# CONFERE DOS PAVILHÕES

Módulo em desenvolvimento isolado na branch `feature/confere-pavilhoes`.

## Objetivo

Desenvolver o CONFERE sem alterar os módulos atuais do Sistema Atendimento CPAIG.

## Regras de isolamento

- Não modificar o servidor principal nem os arquivos atuais de `public/`.
- Não registrar rotas do CONFERE no servidor principal nesta etapa.
- Não executar SQL contra o Neon de produção.
- Não armazenar credenciais, tokens ou dados operacionais no repositório.
- O serviço Render do CONFERE é independente e tem sincronização/deploy manual.
- Toda alteração permanece nesta branch até revisão e aprovação.

## Importação da relação por PDF

- A entrada será **um PDF separado para cada pavilhão/área**.
- Não haverá campo nem etapa de RGI. O módulo trabalhará com os dados presentes na relação: nome do interno, cela, data de entrada, procedência e setor de trabalho.
- O PDF enviado para desenvolvimento do Pavilhão A tem 11 páginas, em formato A4, com texto selecionável e cabeçalhos de cela/totais. Esse arquivo foi usado apenas como referência técnica; seus registros pessoais não foram carregados no banco.
- O primeiro leitor está em `importacao/leitor-pdf.js`. Ele valida assinatura e tamanho do arquivo, limita a 300 páginas, extrai texto por página, agrupa itens por linha, identifica cabeçalhos de cela/totais e calcula hashes SHA-256.
- O leitor é uma primeira camada técnica: ainda não transforma todas as linhas em cadastros definitivos. O reconhecimento de registros por coluna precisa ser calibrado e testado com outros PDFs de layout representativo.
- Páginas sem texto são sinalizadas; não será presumido que estejam vazias sem revisão. OCR só será considerado se outros modelos forem digitalizados como imagem.
- A importação precisa conferir sequência e quantidade de páginas, totais impressos, duplicidades e divergências. Arquivo incompleto ou inconsistências relevantes impedem a aplicação.
- Nenhum interno será excluído ou marcado como ausente automaticamente por não aparecer no PDF. Toda inclusão, atualização, movimentação ou baixa exige revisão e decisão humana registrada.
- A extração usa `pdfjs-dist` em dependência isolada no pacote `confere/`; não altera dependências do Sistema Atendimento principal.

## Arquitetura e segurança

- `seguranca/`: autenticação, sessões, senhas diárias e administração.
- `database/`: migrations do schema isolado `confere`, sujeitas a revisão antes de aplicação.
- `public/`: interface exclusiva do CONFERE.
- `importacao/`: leitura PDF, validação e regras de aplicação.
- A configuração de conexão exige `CONFERE_DATABASE_URL`, ambiente de desenvolvimento/teste e hostname permitido; não há fallback para `DATABASE_URL`.
- As migrations 005 e 006, que criam rastreabilidade por página, fotografias e confirmação de completude/idempotência, ainda precisam de revisão e aplicação controlada no Neon de homologação.
- As migrations 007, 008 e 009 foram aplicadas ao banco Neon dedicado `confere-pavilhoes-dev`, branch `confere-dev`.
- O estado conferido do Neon após o cadastro inicial foi: 8 áreas ativas, 0 usuários e 0 sessões ativas.
- A role `confere_app` tem privilégios mínimos; DELETE só está liberado em `confere.tentativas_login` para limpeza de tentativas expiradas.
- A senha diária é gerada por conta A/B/C/D/VIRTUAL e tem validade das 08:00 às 08:00 no fuso `America/Campo_Grande`.
- A sessão permanece ativa sem timeout por inatividade, conforme decisão do usuário; logout manual revoga o token.

## Homologação

- O serviço Render exclusivo `confere-pavilhoes-homologacao` está `live`, na branch `feature/confere-pavilhoes`, com deploy manual e health check `/health`.
- Build: `npm install --prefix confere --omit=dev`; inicialização: `node confere/server.js`.
- A auditoria anterior das dependências isoladas `express` e `pg` encontrou zero vulnerabilidades. A nova dependência do leitor PDF precisa passar pela CI/auditoria após este commit.
- Nenhum usuário real foi cadastrado e o primeiro administrador ainda não foi provisionado.
- Ainda faltam upload HTTP seguro, armazenamento temporário controlado, extração estruturada dos registros, tela de revisão, endpoints operacionais e testes de integração.
- Não carregar dados reais até concluir os testes com PDFs sanitizados e a revisão de segurança.

## Próximas etapas

1. Testar o leitor PDF e sua auditoria de dependências na CI.
2. Calibrar a extração estruturada com PDFs sanitizados de outros pavilhões/áreas.
3. Revisar e aplicar controladamente as migrations 005 e 006 no Neon de homologação.
4. Implementar upload seguro, hash, rastreabilidade por página e fila de revisão.
5. Criar a tela de conferência de nomes, celas, datas, procedências e setores.
6. Implementar aplicação transacional, idempotente e auditável após confirmação do responsável.
7. Homologar com dados sintéticos; integrar ao sistema principal somente após autorização expressa.
