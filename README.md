# Fazenda Alto Alegre — Controle Financeiro

Sistema existente em Node.js/Express, PostgreSQL e HTML/CSS/JavaScript com Chart.js local.

## Desenvolvimento

### Opção local pronta para uso

Com PostgreSQL instalado no Windows (ou binários no PATH em Linux), execute:

```sh
npm run local:setup
npm start
```

O configurador cria um cluster persistente exclusivo em `.local-db/data`, acessível apenas em `127.0.0.1:5432`, com autenticação SCRAM e senhas aleatórias. Cria o banco `fazenda_alto_alegre` e o usuário de banco `fazenda_app`, sem privilégios de superusuário ou criação de bancos. Preserva a configuração anterior em `.env.before-local-*` e grava a conexão no `.env`. Não importa dados do banco anterior e não utiliza o cluster de testes `.local-pg`.

Login da aplicação: `admin`. A senha exclusiva está no campo `SEED_PASSWORD` do `.env`. Não envie esse arquivo ao GitHub. O `npm start` inicia automaticamente esse PostgreSQL quando `LOCAL_POSTGRES=1`, inclusive após reiniciar o computador; o terminal deve permanecer aberto para manter o servidor web ativo. O banco não é instalado como serviço do Windows.

`npm run local:db:start` inicia apenas o banco. `npm run local:db:stop` desliga o banco preservando os arquivos; encerre antes o servidor web com Ctrl+C. Nunca apague `.local-db`, pois ela contém os dados locais. Mantenha backups externos. `PG_BIN` permite informar outro diretório de binários PostgreSQL.

Com o sistema ativo, `node scripts/verify-local.cjs` verifica o login e o CRUD no banco local; ele remove a própria movimentação de teste ao terminar. Em produção, `LOCAL_POSTGRES` deve ficar ausente ou igual a `0`: o inicializador local não executa em `NODE_ENV=production`.

### Conexão PostgreSQL fornecida manualmente

Requisitos: Node.js 22 ou 24 e PostgreSQL 16+. Copie `.env.example` para `.env`, configure a conexão `DATABASE_URL` e gere uma chave aleatória:

```sh
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
npm ci
npm start
```

Configure `JWT_SECRET` com a chave gerada. Para criar o primeiro usuário, configure `SEED_USERNAME` e `SEED_PASSWORD` (exclusiva, com pelo menos 12 caracteres). O servidor prepara o schema e, quando essas duas variáveis estão presentes, cria usuário e categorias sem substituir dados existentes. `npm run db:seed` executa a mesma preparação manualmente. Não existe senha padrão, nem geração automática de movimentações fictícias. Remova as variáveis `SEED_*` depois da criação do usuário; o usuário existente permanece no banco.

Com PostgreSQL via Docker opcional: `docker compose up -d`. Configure a URL correspondente no `.env`; as credenciais do compose são apenas para desenvolvimento local.

## Páginas

A aplicação abre na **Home**: boas-vindas personalizada, resumo do dia (saldo e pendências, rebanho, silagem e tarefas do checklist) e atalhos para as demais seções. O Dashboard, Transações, Relatórios, Planejamento, Gado & Rebanho, Silagem, Manutenção, Checklist, Contas a Pagar e Resultados ficam no menu lateral (ou na barra inferior no celular).

## Comportamento financeiro

- Receitas, despesas, saldo, gráficos, relatórios e gasto dos orçamentos usam movimentações **pagas**. Pendências ficam separadas e cancelamentos não compõem o caixa.
- Vendas de gado ficam no módulo Gado & Rebanho e não entram no saldo nem na série financeira do Dashboard; a Home apresenta o estoque de silagem em quilogramas.
- O Dashboard projeta o caixa pelos próximos 30 dias, considerando o saldo acumulado ou um saldo inicial configurado, receitas pendentes, contas parceladas em aberto e despesas projetadas. Ao informar o saldo inicial, escolha a data-base e informe um valor que já inclua as movimentações dessa data; movimentações pagas posteriores são somadas. Despesas pendentes sem vencimento são consideradas para hoje. Evite cadastrar a mesma despesa nos dois módulos de pendências.
- Em Silagem, o limite mínimo configurável em quilogramas gera um lembrete na Home quando o estoque calculado fica abaixo do limite; 0 desativa o alerta.
- A Home mostra contas não pagas vencidas ou com vencimento nos próximos cinco dias, além de prazos de etapas, projetos e metas ainda abertas.
- Manutenção permite cadastrar máquinas, veículos, poço e irrigação; agendar serviços por data e/ou horímetro; atualizar a leitura atual; e guardar custos e histórico. A Home alerta para serviços vencidos ou próximos e para horímetros atingidos. O custo é mantido no histórico de manutenção e não gera lançamento financeiro automático, evitando duplicidade. Serviços concluídos não podem ser apagados; equipamentos podem ser arquivados sem perder o histórico.
- Os filtros de mês/ano controlam dashboard, transações, relatórios e contas. Contas consideram a data de lançamento no filtro e o vencimento para detectar atraso.
- Planejamento inclui orçamentos mensais, metas, despesas projetadas e projetos gerais da fazenda com orçamento, prazo e etapas acompanháveis. Despesas podem ser vinculadas a um projeto para comparar valores pagos e pendentes com o orçamento estimado; custos de etapas são exibidos separadamente. Resultados apresentam comparação dos dois anos, tomando o ano selecionado como referência.
- O dashboard abre o formulário de lançamento completo e atualiza seus valores após salvar.
- A conversão de projeção em despesa usa transação e bloqueio de linha, impedindo duplicação em cliques simultâneos.
- O banco mantém valores `NUMERIC(12,2)` e datas civis sem conversão de fuso. Os totais são apresentados em reais.

## Testes

```sh
npm test
```

Sem `TEST_DATABASE_URL`, os testes de integração são explicitamente marcados como ignorados. Para testar as rotas com PostgreSQL real, crie um banco exclusivo com nome terminado em `_test` e defina essa variável. A suíte cria e remove apenas um schema aleatório nesse banco; nunca use dados de produção.

Exemplo no PowerShell:

```powershell
$env:TEST_DATABASE_URL='postgres://usuario:senha@localhost:5432/fazenda_review_test'
$env:TEST_BROWSER='1'
npm test
```

`TEST_BROWSER=1` habilita o Chrome headless via `playwright-core`. No Windows, utiliza o Chrome instalado em `C:/Program Files/Google/Chrome/Application/chrome.exe`; ajuste `CHROME_PATH` se necessário. Em Linux, instale o navegador com `npx playwright-core install --with-deps chromium`. As capturas e o backup ficam em `artifacts/`, ignorado pelo Git. O workflow `.github/workflows/test.yml` configura PostgreSQL e navegador para executar essa suíte; sua execução remota depende do futuro push.

## Segurança

As rotas financeiras exigem sessão JWT assinada com HS256 e registrada no PostgreSQL. Logout revoga a sessão, inclusive o token Bearer anteriormente emitido. O navegador usa cookie HttpOnly/SameSite Strict (Secure em produção), sem gravar token em localStorage. Login limita tentativas; consultas usam parâmetros e recursos financeiros são filtrados por usuário. Entradas, datas, categorias, valores e cores são validados. Conteúdo é escapado e a política CSP bloqueia scripts inline. Categorias são compartilhadas; movimentações, metas, orçamentos e projeções são privadas por usuário.

`DATABASE_URL`, `JWT_SECRET` e senhas devem ficar nas variáveis de ambiente. A chave JWT deve permanecer estável entre deploys. Conexões TLS validam o certificado; use `PGSSLMODE=verify-full` ou `sslmode=verify-full` quando o provedor exigir TLS. O pool limita conexões e define tempo máximo de conexão/consulta. Nunca publique `.env`, backups ou o diretório do PostgreSQL.

## GitHub e Render

Configuração escolhida: **Render Free + Neon Free**, sem serviços pagos. Consulte [DEPLOY-RENDER.md](DEPLOY-RENDER.md). O monitoramento usa `/live`, que não consulta o banco; `/health` continua disponível para diagnóstico pontual. O servidor pode suspender por inatividade e os dados permanecem no PostgreSQL externo.

O repositório local está inicializado na branch `main`. Revise os arquivos, faça um commit e configure seu remoto quando desejar. Nenhum push faz parte desta revisão.

O `render.yaml` prepara somente um web service gratuito, usa Node.js 24, `npm ci --omit=dev`, `npm start` e `/health`. O endpoint responde 200 com banco acessível e 503 em falhas. O servidor não começa a atender antes da preparação do schema; falhas de preparação encerram a inicialização.

Antes de publicar, informe no Render:

- `DATABASE_URL`: conexão de um PostgreSQL persistente já provisionado.
- `SEED_PASSWORD`: senha inicial exclusiva (remova depois da criação do usuário).
- `JWT_SECRET`: gerado pelo Blueprint; preserve o valor em novos deploys.

O Blueprint não cria banco nem serviço pago. O PostgreSQL gratuito do Render expira após 30 dias e não oferece backups, conforme a [documentação oficial](https://render.com/docs/free). Escolha um armazenamento com retenção e backups adequados antes de usar dados financeiros reais. A configuração de health segue a [documentação de health checks](https://render.com/docs/health-checks). Não foi realizado deploy nesta revisão.

## Preservação e backup

Deploys devem reutilizar a mesma `DATABASE_URL`. O schema é idempotente e o seed preserva movimentações, metas, projeções e orçamentos existentes. Nunca coloque dados no filesystem do web service, que é efêmero. A retenção do banco e a manutenção de backups continuam sendo responsabilidades de infraestrutura.

```sh
npm run db:backup
```

Requer `pg_dump` compatível com o servidor no PATH, ou `PG_DUMP_PATH` apontando para o executável. A senha é transmitida por variável de ambiente, sem aparecer nos argumentos do processo. O dump é salvo em `artifacts/`; transfira uma cópia para armazenamento externo protegido. Para restaurar, use `pg_restore --no-owner --no-acl --dbname <banco-destino> <arquivo.dump>` em um banco vazio, com credenciais por variáveis `PG*`. Valide a restauração em ambiente separado antes de depender do backup.

Veja [REVISAO-TECNICA.md](REVISAO-TECNICA.md) para os resultados e limites da revisão.
