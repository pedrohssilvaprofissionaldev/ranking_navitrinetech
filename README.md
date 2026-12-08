# Ranking de vendas | Piloto Levíssimo

## Mapeamento verificado no NETUNO.FDB

A cópia analisada contém 159 tabelas de usuário. O Firebird é da família 2.5 (ODS 11.2) e a base usa dialeto 1. O agente usa dialeto de cliente 3 para converter a data do movimento para um campo sem hora.

| Dados | Firebird |
| --- | --- |
| Operador | TBOPE.NUMERO, TIPO e nome de exibição |
| Garçom | TBTIPO_OPE descreve L como GARCON e N como EXCLUÍDO |
| Conta e dia operacional | TBCABCONTA.NUM_CONTROLE, DT_MOV, STATUS |
| Item e garçom responsável | TBDETCONTA.NUM_CONTROLE, SEQUENCIAL, GARCON |
| Valor e ajustes | TBDETCONTA.OPERACAO, NQUANT, NPRECO, DESC_ITEM, CANCELA e TBCABCONTA.DESCONTO |

Foram encontrados 17 cadastros do tipo L no piloto. O agente sincroniza operadores dos tipos L e C e preserva a ativação e a participação nas metas configuradas no painel. Operadores que deixam de pertencer aos dois tipos saem do ranking atual após o próximo ciclo.

A consulta piloto considera contas e itens com status 2 e operações IN e CA, usa quantidade × preço assinados e subtrai os registros CA. Seus valores são pré-descontos. A semântica de CANCELA, descontos, transferências e eventuais estornos fora dessas linhas precisa ser conciliada com o relatório oficial do caixa. A data usada é a do movimento da conta.

## Importação no MySQL

1. No banco de destino MySQL 8 (8.0.16 ou superior), execute sql/mysql.sql, seguido de sql/levissimo.sql.
2. Habilite o acesso remoto para a máquina do agente e obtenha o servidor, a porta e a configuração de TLS do provedor. O agente verifica a identidade do servidor.
3. Na máquina que acessa o Firebird, instale Python 3.10+ e o cliente Firebird compatível com a arquitetura do Python. Instale os pacotes com python -m pip install -r requirements.txt.
4. Configure as variáveis no ambiente da conta que executará o agente. Use FB_DSN (por exemplo localhost:NETUNO, com alias cadastrado no Firebird), FB_USER, FB_PASSWORD, MYSQL_HOST, MYSQL_PORT, MYSQL_DATABASE, MYSQL_USER, MYSQL_PASSWORD, ESTABELECIMENTO=levissimo e ORIGEM=netuno. FB_CLIENT_LIBRARY permite indicar o caminho completo para a DLL. MYSQL_SSL_CA permite informar o certificado da autoridade certificadora quando necessário.
5. Faça uma carga inicial com python agente.py --inicio 2026-11-26 --fim 2026-11-27. Use um período com vendas no servidor conectado. Fim é exclusivo.
6. Execute python agente.py para sincronização contínua. A configuração padrão relê sete dias de movimento a cada cinco minutos após o fim de cada ciclo. SYNC_DAYS e SYNC_SECONDS permitem ajuste. Para correções em datas anteriores à janela ou recuperação de indisponibilidade prolongada, execute uma carga explícita do período. Configure a máquina com o fuso da unidade.

A carga substitui o período da origem em uma transação. Se o ciclo falhar, a carga anterior continua disponível. A releitura propaga alterações e exclusões no intervalo. Registros sem DT_MOV ficam fora da extração. Cada estabelecimento tem seu código e pode ter uma ou mais origens. Use uma conta Firebird de leitura e uma conta MySQL de execução com acesso às tabelas operacionais.

## Metas e ranking

meta_mensal armazena a meta geral da unidade. meta_diaria_operador armazena a distribuição por dia e colaborador. A soma das parcelas deve fechar a meta mensal. painel/ranking-piloto.sql compara vendas e metas por intervalo, incluindo garçons ativos sem vendas. Use os limites do dia, da semana ou do mês conforme a consulta desejada. Percentual sem meta positiva fica em branco.

O formulário de configuração e o rateio automático pertencem à etapa do painel. O piloto escreve diretamente no MySQL e requer que a hospedagem aceite conexões remotas.

## Painel e controle de acesso

O agente usa srv719.hstgr.io como MYSQL_HOST para validar o certificado. As tabelas adicionais de login e permissões ficam em sql/acesso.sql.

1. Em painel/, instale as dependências com npm ci.
2. Defina MYSQL_HOST, MYSQL_DATABASE, MYSQL_USER e MYSQL_PASSWORD no ambiente do painel. Defina também SESSION_SECRET com um valor aleatório de pelo menos 32 caracteres.
3. Crie o primeiro administrador com node criar-admin.cjs email@exemplo.com. A senha é lida pelo terminal sem eco.
4. Execute npm start. A configuração local padrão escuta em 127.0.0.1:3000. Para produção, use HTTPS, NODE_ENV=production e configure TRUST_PROXY=1 quando houver um proxy reverso confiável diretamente à frente do Node. Sessões ficam em memória e são encerradas ao reiniciar o processo.
5. Entre como Dono e use Usuários para escolher o perfil e vincular estabelecimentos. Dono gerencia todas as lojas, metas e contas. Gerente vê o ranking e edita as metas das lojas vinculadas. Normal vê o ranking das lojas vinculadas. O ranking abre em Diário e oferece também Semanal e Mensal.

## Publicação do painel na Vercel

1. Importe o repositório GitHub no projeto da Vercel, escolha `painel` em Root Directory e use o preset Express.
2. Em bancos existentes, execute `sql/acesso.sql` para garantir a tabela `sessao_painel` e `sql/metas-e-permissoes.sql` para atualizar perfis, participantes e a visão de vendas. O usuário MySQL do painel precisa de acesso de leitura e gravação na tabela de sessões. Atualize o agente de cada loja para coletar operadores do tipo C.
3. Em Settings → Environment Variables, cadastre `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD` e `SESSION_SECRET` para Production. Use um segredo aleatório de pelo menos 32 caracteres. O MySQL precisa aceitar as conexões TLS originadas pela Vercel.
4. Faça o deploy, teste o login e o ranking e adicione o domínio em Settings → Domains. Copie os registros solicitados pela Vercel para o provedor de DNS do domínio.

O agente Windows continua rodando na máquina que alcança o Firebird. Na Vercel, as sessões ficam no MySQL. A rotina de manutenção do banco pode remover sessões expiradas com `DELETE FROM sessao_painel WHERE expires < UNIX_TIMESTAMP();`.

## Configuração de lojas e metas

Entre como administrador global e abra Lojas e metas. Cada loja cadastrada recebe uma origem netuno. O formulário exibe os códigos que devem ser usados em ESTABELECIMENTO e ORIGEM na instalação do agente.

O agente coleta operadores dos tipos L e C. Use Incluir na meta ou Retirar da meta para definir a participação de cada operador. Operadores recém-importados começam sem participação. Em bancos existentes, a migração mantém os operadores L ativos e presentes na origem inicialmente incluídos e preserva os rateios já gravados.

Selecione o mês, informe a meta mensal e marque os dias da semana em que a loja funciona. O painel divide o valor entre os operadores ativos incluídos no rateio e distribui a parcela de cada um pelo calendário selecionado. Para recalcular um mês após alterar participantes, salve a meta novamente.

## Primeira carga e operação contínua do Levíssimo

O agente foi executado contra uma cópia do NETUNO.FDB, em uma transação Firebird somente leitura. O intervalo de 2026-11-01 até 2026-12-01 (fim exclusivo) enviou 17 operadores e 7.998 itens ao MySQL. O Firebird da operação precisa ser informado em FB_DSN, com sua conta de leitura. Execute o agente na máquina que alcança esse servidor, sem os argumentos de data, para ativar o ciclo automático. A cópia usada para a primeira carga contém um retrato das vendas e não recebe novos movimentos do caixa.


## Instalar o agente no Windows da loja

Coloque o projeto numa pasta fixa na máquina que hospeda o Firebird do Netuno. O instalador usa C:\MvarandasTecnologia\Database\NETUNO.FDB por padrão e consulta o arquivo através do serviço Firebird local (localhost:). Tenha o Python 3.10+ e um cliente Firebird com a mesma arquitetura do Python. Se a DLL não estiver disponível no PATH, passe seu caminho completo em -ClienteFirebird.

No PowerShell, dentro da pasta do projeto, rode:

    .\instalar-agente.ps1 -Loja levissimo

Para uma máquina que precisa sincronizar mesmo depois que o usuário sair do Windows, use:

    .\instalar-agente.ps1 -Loja levissimo -ExecutarSemLogin

Informe nos prompts a conta de leitura do Firebird e a credencial do MySQL. A opção sem login também solicita a senha da conta Windows que executa a instalação. O instalador executa a primeira carga, guarda as credenciais protegidas pelo Windows para a mesma conta e registra RankingVendasPro-levissimo no Agendador de Tarefas para executar a cada cinco minutos. A instalação padrão executa com a conta Windows conectada. Para outra loja, use o código exibido em Lojas e metas.

Para rodar manualmente um ciclo já configurado:

    .\instalar-agente.ps1 -Modo Executar -Loja levissimo

Acompanhe Última carga no painel e veja o log em %LOCALAPPDATA%\RankingVendasPro\levissimo\agente.log.


## Agente Windows em executável

O arquivo dist/RankingVendasPro-Agente.exe é o mesmo para todas as lojas e inclui Python e o cliente Firebird. Use em Windows x64. Cadastre cada loja em Lojas e metas antes de instalar o agente.

1. Na máquina que hospeda o Netuno, abra o EXE. Ele consulta o serviço Firebird local para ler C:\MvarandasTecnologia\Database\NETUNO.FDB. Informe uma conta com leitura em TBESTABELECIMENTO, TBLOJA, TBOPE, TBCABCONTA e TBDETCONTA.
2. Confira o nome detectado. Informe a credencial MySQL quando solicitado e confirme o código da loja da nuvem. Se o nome do Netuno e o nome do painel forem diferentes, digite o código exibido em Lojas e metas.
3. O EXE executa a primeira carga, salva as credenciais protegidas pela conta Windows e registra uma tarefa que repete a cada cinco minutos. Confirme Última carga no ranking e, se necessário, consulte %LOCALAPPDATA%\RankingVendasPro\CODIGO-DA-LOJA\agente.log.

Para reconhecimento sem gravação, execute .\RankingVendasPro-Agente.exe --detectar. Se o serviço Firebird usar outro caminho, alias ou porta, passe --dsn com a conexão. Para instalação com a sessão Windows encerrada, use --sem-login. Se houver uma tarefa anterior instalada pelo script para a mesma loja, o executável atualiza a tarefa de mesmo nome.

O reconhecimento requer um único estabelecimento com nome e CNPJ no banco Netuno. Quando o cadastro é ambíguo, a instalação para antes de enviar vendas. Uma instalação já vinculada revalida a identidade no início de cada execução.

Para compilar novamente, instale PyInstaller no ambiente de build e rode gerar-exe.ps1 com -FirebirdDir apontando para o kit ZIP oficial Firebird 2.5 x64 completo.
