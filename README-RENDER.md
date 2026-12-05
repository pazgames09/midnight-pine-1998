# Midnight Pine 1998 · Reborn 3.0

Desenvolvido pela PazGames.

## Web no Render

O blueprint usa Node.js, `npm start` e `/healthz`. Configure
`DATABASE_URL` no painel do Render com a conexão PostgreSQL do Neon.
Use um serviço de homologação e um banco separado para testar esta branch.
O processo usa o mesmo esquema da versão anterior e verifica as tabelas
na inicialização. O Three.js é servido pela própria aplicação.

Para jogar em grupo, use a mesma origem HTTPS e o mesmo código de sala.
O endereço WebSocket pode ficar vazio. O jogo então usa o `wss://` do
servidor que entregou a página. Uma sala comporta 16 jogadores. As salas
ficam em memória. Contas, garagem e ranking ficam no banco, e inventário,
documentos e missões ficam no armazenamento local do navegador ou WebView.
O plano gratuito do Render pode demorar a abrir após inatividade.

## APK de testes

O workflow **Reborn tests and Android APK** executa os testes e gera o
artefato `midnight-pine-reborn-3.0-debug` na aba Actions. O ZIP contém
`app-debug.apk`. O APK é assinado para testes.

Ao abrir o APK, **Jogar localmente** carrega o HTML e o Three.js incluídos
no build. **Conectar ao servidor web** abre a mesma origem HTTPS usada
pelos jogadores web e compartilha suas salas e contas. Informe a origem
do Render que hospeda esta revisão para experimentar Reborn 3.0 online.
O modo local e o modo online têm saves de sobrevivência separados por
origem. O botão Voltar abre a seleção de modo.

Para compilar localmente, instale JDK 17, Android SDK 35 e Gradle 8.10.2.
Execute `npm ci` na raiz e depois `gradle -p android :app:assembleDebug`.

## Verificação

- `npm ci && npm test` roda os testes Node.
- `npx playwright-core install chromium && npm run test:browser` verifica
  a inicialização WebGL, a partida, a interface touch e a pausa sem Neon.
  Para usar um Chromium já instalado, passe o caminho em `CHROMIUM_BIN`.
