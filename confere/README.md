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
- O serviço de sessão, hash de senha pessoal (`scrypt`), rotas iniciais de login/restauração/logout e servidor HTTP isolado estão em `seguranca/` e `server.js`.
- O cookie de sessão é `HttpOnly`, `Secure`, `SameSite=Lax`, persistente e renovado durante uso autenticado; a sessão no banco não expira por inatividade. O logout revoga o token no servidor.
- O login ainda depende de usuários cadastrados com hashes válidos e de configuração segura das variáveis de ambiente; os testes automatizados foram escritos, mas ainda não executados em runtime.
- O plano de privilégios do banco está em `database/PLANO-PERMISSOES-RUNTIME-2026-11-26.md`.

**Limite atual:** as rotas iniciais de login, restauração e logout foram implementadas, mas ainda não foram integradas a uma interface nem homologadas em um serviço Render exclusivo. Não há usuários reais cadastrados, validação da senha diária, endpoints operacionais do domínio, parser PDF ou interface web. A camada de autorização criada é lógica de domínio e não substitui revalidação transacional.

## Próximas etapas

1. Executar os testes Node dos módulos puros e das rotas, corrigindo eventuais falhas.
2. Definir recuperação/troca da senha pessoal e contingência para indisponibilidade do Neon na virada das 08:00.
3. Preparar e testar privilégios mínimos em branch Neon temporária.
4. Implementar e testar o verificador da senha diária compartilhada e o bloqueio de mutações até a validação.
5. Criar provisionamento administrativo seguro de usuários e primeiro acesso.
6. Implementar serviços, repositórios e endpoints do domínio.
7. Criar parser PDF, interface própria e ambiente de homologação separado.
8. Integrar/deploy somente após revisão de segurança e autorização expressa.
