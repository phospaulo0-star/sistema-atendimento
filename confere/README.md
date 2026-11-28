# CONFERE DOS PAVILHÕES

Módulo em desenvolvimento isolado na branch `feature/confere-pavilhoes`.

## Objetivo desta pasta

Concentrar o código próprio do CONFERE DOS PAVILHÕES sem alterar o funcionamento dos módulos atuais do Sistema Atendimento CPAIG.

## Regras de isolamento

- Não modificar `servidor.js`, `server.js` principal ou arquivos existentes de `public/` nesta etapa.
- Não registrar rotas do CONFERE no servidor principal até existir ambiente de homologação próprio e revisão de segurança.
- Não executar comandos SQL contra o Neon de produção.
- Não armazenar credenciais, tokens, URLs privadas ou dados operacionais neste repositório.
- Não conectar este branch ao serviço Render atualmente usado pelo Sistema Atendimento.
- Toda alteração futura deverá permanecer nesta branch até revisão e aprovação.

## Arquitetura planejada

- `routes/`: rotas HTTP exclusivas do módulo.
- `services/`: regras de negócio e validações.
- `repositories/`: acesso a dados por meio de conexão própria.
- `middleware/`: autenticação e autorização específicas.
- `database/`: migrações SQL para o schema `confere`, executadas somente em banco de testes após validação.
- `public/`: telas próprias do módulo.
- `jobs/`: tarefas agendadas no fuso `America/Campo_Grande`.
- `tests/`: testes automatizados e cenários de homologação.
- `seguranca/`: políticas de autorização e testes de domínio.

## Estado atual

- A configuração de conexão isolada exige `CONFERE_DATABASE_URL`, ambiente explicitamente de desenvolvimento/teste e hostname permitido, sem fallback para `DATABASE_URL`.
- O modelo relacional e as migrations 001–006 estão versionados para revisão.
- As migrations 003 e 004 tiveram testes comportamentais em branch temporária com dados sintéticos; suas funções/triggers ainda não foram instaladas na branch permanente.
- As regras puras de pré-validação da importação PDF estão em `importacao/regras-aplicacao.js`.
- A primeira camada de autorização de domínio está em `seguranca/autorizacao.js`, com testes em `seguranca/autorizacao.test.js`.
- As migrations 007, 008 e 009 foram aplicadas ao banco Neon dedicado `confere-pavilhoes-dev`, branch `confere-dev`, criando sessões persistentes, controle de tentativas de login e validação da senha diária por sessão/conta.
- Em 28/11/2026 foram cadastradas e conferidas as oito áreas operacionais: Pavilhão A (A), Pavilhão B (B), Pavilhão C, Disciplinar Risco e Disciplinar (C), Pavilhão D e CP (D), e Virtual (VIRTUAL). A operação foi idempotente; nenhuma área existente foi alterada.
- O serviço de sessão, hash de senha pessoal (`scrypt`), rotas de login/restauração/logout, administração de usuários, geração/validação de senha diária e servidor HTTP isolado estão em `seguranca/` e `server.js`.
- A primeira interface web está em `public/index.html` e `public/app.js`, servida somente pelo servidor isolado do CONFERE; inclui login pessoal, restauração da sessão, seleção de conta, validação da senha diária, geração de senha por perfis autorizados e logout manual.
- O primeiro administrador pode ser provisionado pelo script `scripts/criar-primeiro-admin.js`, somente quando a tabela de usuários estiver vazia. Login, nome e senha são lidos de variáveis de ambiente; a senha não deve ser enviada por chat, incluída no repositório ou impressa em logs.
- A senha diária é gerada com aleatoriedade criptográfica por conta A/B/C/D/VIRTUAL e tem janela de validade calculada no PostgreSQL no fuso `America/Campo_Grande`, das 08:00 às 08:00. A validação é registrada por sessão e conta.
- O cookie de sessão é `HttpOnly`, `Secure`, `SameSite=Lax`, persistente por até 400 dias no navegador e renovado durante uso autenticado; esse prazo do cookie não cria expiração por inatividade no banco. O logout revoga o token no servidor.
- A CI do commit `fa85bb90b2405190eff6d74ce296084418c7bf68` aprovou testes e sintaxe, e a auditoria isolada do CONFERE identificou zero vulnerabilidades nas dependências `express` e `pg`. A execução posterior `46182690704` para o commit `cb0f7eeeae382ecd844c1177d9d3fea53698f18` também concluiu com sucesso, repetindo os testes e a auditoria isolada (0 vulnerabilidades).
- O estado do Neon após o cadastro inicial foi conferido: 8 áreas ativas, 0 usuários e 0 sessões ativas.
- Em 28/11/2026 foi criado e aprovado o Blueprint `CONFERE - Homologação` (`exs-dc5iu5gu01pc738u327g`), com sincronização manual e auto-sync desligado. O Blueprint gerencia somente o serviço `confere-pavilhoes-homologacao`.
- O segundo deploy do serviço (`dep-dc5ivr15efls73fnflc0`) terminou como `live` em 28/11/2026. Build: `npm install --prefix confere --omit=dev`; inicialização: `node confere/server.js`; health check HTTP: `/health`. Os logs confirmaram `found 0 vulnerabilities` e `CONFERE isolado ouvindo na porta 10000`.
- A role de aplicação `confere_app` tem privilégios mínimos. DELETE está liberado exclusivamente em `confere.tentativas_login` para limpeza de tentativas expiradas; não está liberado nas tabelas operacionais.

**Limite atual:** o serviço exclusivo está `live`, mas a homologação funcional ainda não terminou. A rota `/health` está configurada como health check do Render; não foi possível fazer uma chamada HTTP externa independente nesta sessão. Nenhum usuário real foi cadastrado e o primeiro administrador ainda não foi provisionado. Ainda faltam testes de integração HTTP de login/sessão/senha diária, middleware aplicado às futuras rotas de alteração do domínio, parser PDF e telas operacionais dos pavilhões. Não carregar dados reais ainda. A camada de autorização criada é lógica de domínio e não substitui revalidação transacional.

## Próximas etapas

1. Verificar a rota `/health` por HTTP e confirmar que o Render a está usando como health check.
2. Provisionar o primeiro administrador por ambiente protegido, remover as variáveis temporárias e validar login, sessão, logout e senha diária.
3. Aplicar autorização e validação da senha diária em cada endpoint mutável do domínio.
4. Implementar serviços, repositórios e endpoints operacionais.
5. Criar parser PDF e telas dos pavilhões.
6. Testar com dados sintéticos; não importar dados reais antes de completar a revisão de segurança.
7. Integrar ao Sistema Atendimento principal somente após autorização expressa.
