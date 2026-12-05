# Midnight Pine 1998 · Infinite World 4.0

Desenvolvido pela PazGames.

## Web no Render

O blueprint usa Node.js, `npm start` e `/healthz`. Configure
`DATABASE_URL` no painel do Render com a conexão PostgreSQL do Neon.
Mantenha o `DATABASE_URL` do serviço existente ao trocar de branch. Use um
banco separado para testar migrações ou ativar a expedição.
No Render, a inicialização verifica as tabelas da Road League com consultas
somente de leitura. Para preparar um banco **novo** de homologação, defina
`MP98_DB_STARTUP=bootstrap` no serviço de teste e remova a variável depois
da inicialização. A expedição usa migração separada e começa desativada. O Three.js é servido pela própria aplicação.

Para jogar em grupo, use a mesma origem HTTPS e o mesmo código de sala.
O endereço WebSocket pode ficar vazio. O jogo então usa o `wss://` do
servidor que entregou a página. Uma sala comporta 16 jogadores na configuração padrão. As salas
ficam em memória. Contas, garagem e ranking ficam no banco, e inventário,
documentos e missões ficam no armazenamento local do navegador ou WebView.
O plano gratuito do Render pode demorar a abrir após inatividade.

## APK de testes

O workflow **Infinite World tests and Android APK** executa os testes e gera o
artefato `midnight-pine-infinite-world-4.0-debug` na aba Actions. O ZIP contém
`app-debug.apk`. O APK é assinado para testes. Atualizar o app instalado exige uma
assinatura compatível. Builds de depuração de runners diferentes podem ter
assinaturas diferentes, e remover o app apaga os saves locais do WebView.

Ao abrir o APK, **Jogar localmente** carrega o HTML e o Three.js incluídos
no build. **Conectar ao servidor web** abre a mesma origem HTTPS usada
pelos jogadores web e compartilha suas salas e contas. Informe a origem
do Render que hospeda esta revisão para experimentar Infinite World 4.0 online.
O modo local e o modo online têm saves de sobrevivência separados por
origem. O botão Voltar abre a seleção de modo.

Para compilar localmente, instale JDK 17, Android SDK 35 e Gradle 8.10.2.
Execute `npm ci` na raiz e depois `gradle -p android :app:assembleDebug`.

## Verificação

- `npm ci && npm test` roda os testes Node.
- `npx playwright-core install chromium && npm run test:browser` verifica
  a inicialização WebGL, a partida, a interface touch e a pausa sem Neon.
  Para usar um Chromium já instalado, passe o caminho em `CHROMIUM_BIN`.

Consulte a [arquitetura](docs/INFINITE-WORLD.md), o [changelog](CHANGELOG.md)
e o [relatório de testes e desempenho](docs/TESTS.md).
