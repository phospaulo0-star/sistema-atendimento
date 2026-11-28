# CONFERE DOS PAVILHÕES

Módulo em desenvolvimento isolado na branch `feature/confere-pavilhoes`.

## Objetivo desta pasta

Concentrar o código próprio do CONFERE DOS PAVILHÕES sem alterar o funcionamento dos módulos atuais do Sistema Atendimento CPAIG.

## Regras de isolamento

- Não modificar `servidor.js`, `server.js`, `package.json` ou arquivos existentes de `public/` nesta etapa.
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

- A configuração de conexão isolada está documentada em `database/pool.js`; ela exige `CONFERE_DATABASE_URL`, ambiente explicitamente de desenvolvimento/teste e hostname permitido, sem fallback para `DATABASE_URL`.
- O modelo relacional e as migrations 001–006 estão versionados para revisão.
- As migrations 003 e 004 tiveram testes comportamentais em branch temporária com dados sintéticos.
- As regras puras de pré-validação da importação PDF estão em `importacao/regras-aplicacao.js`.
- A primeira camada de autorização de domínio está em `seguranca/autorizacao.js`, com testes em `seguranca/autorizacao.test.js`.
- O contrato de autenticação, sessão e senha diária está especificado em `seguranca/CONTRATO-AUTENTICACAO-SESSAO-SENHA-DIARIA-V1.md`.
- A migration `database/migrations/007-sessoes-persistentes.sql` foi validada em branch temporária e aplicada ao banco Neon `confere-dev`; a tabela `confere.sessoes` foi conferida após a aplicação.
- A migration `database/migrations/008-rate-limit-login.sql` cria controle persistente de tentativas de login e foi aplicada ao banco `confere-dev`.
- A migration `database/migrations/009-validacao-senha-diaria-sessao.sql` cria a validação da senha diária por sessão/conta e foi aplicada ao banco `confere-dev`.
- O serviço de sessão, hash de senha pessoal (`scrypt`), rotas de login/restauração/logout, administração de usuários, geração/validação de senha diária e servidor HTTP isolado estão em `seguranca/` e `server.js`.
- A primeira interface web está em `public/index.html` e `public/app.js`, servida somente pelo servidor isolado do CONFERE; inclui login pessoal, restauração da sessão, seleção de conta, validação da senha diária, geração de senha por perfis autorizados e logout manual.
- O primeiro administrador pode ser provisionado manualmente pelo script `scripts/criar-primeiro-admin.js`, somente quando a tabela de usuários estiver vazia; a senha é fornecida por variável de ambiente e nunca é registrada.
- A senha diária é gerada com aleatoriedade criptográfica por conta A/B/C/D/VIRTUAL e tem janela de validade calculada no PostgreSQL no fuso `America/Campo_Grande`, das 08:00 às 08:00. A validação é registrada por sessão e conta.
- O cookie de sessão é `HttpOnly`, `Secure`, `SameSite=Lax`, persistente por até 400 dias no navegador e renovado durante uso autenticado; esse prazo do cookie não cria expiração por inatividade no banco. O logout revoga o token no servidor.
- O login ainda depende de usuários cadastrados com hashes válidos e de configuração segura das variáveis de ambiente. Os testes automatizados cobrem sessões, autenticação HTTP com roteadores simulados, autorização da senha diária e bloqueio de alterações sem validação; a execução dos novos testes ainda precisa de confirmação na CI.
- O plano de privilégios do banco está em `database/PLANO-PERMISSOES-RUNTIME-2026-11-26.md`.

**Limite atual:** as rotas de autenticação, administração e senha diária foram implementadas, mas ainda não foram executadas em homologação HTTP/Node nem integradas a uma interface ou serviço Render exclusivo. Não há usuários reais cadastrados. Ainda faltam testes de integração HTTP, middleware aplicado às futuras rotas de alteração do domínio, parser PDF e telas operacionais dos pavilhões. A camada de autorização criada é lógica de domínio e não substitui revalidação transacional.

## Próximas etapas

1. Executar e corrigir os testes Node e a verificação de sintaxe na CI.
2. Criar o primeiro administrador em ambiente controlado, sem inserir credenciais no repositório.
3. Confirmar na CI os testes automatizados de login, restauração de sessão, logout, cadastro de usuários, senha diária e middleware de bloqueio das operações.
4. Definir recuperação/troca da senha pessoal e contingência para indisponibilidade do Neon na virada das 08:00.
5. Preparar e testar privilégios mínimos em branch Neon temporária.
6. Aplicar o middleware de senha diária e autorização em cada endpoint mutável do domínio.
7. Implementar serviços, repositórios e endpoints do domínio.
8. Criar parser PDF, interface própria e ambiente de homologação separado.
9. Integrar/deploy somente após revisão de segurança e autorização expressa.
