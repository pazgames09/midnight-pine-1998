# Testes e desempenho

## Reproduzir

- `npm ci && npm test` executa regressões da Reborn e da Infinite World.
  O ledger é testado com PostgreSQL embarcado em memória (PGlite).
- `npx playwright-core install chromium && npm run test:browser` testa
  o jogo real com WebGL em Chromium. O fixture local fornece sessão de
  convidado. `CHROMIUM_BIN` seleciona um Chromium instalado.
- `npm run test:load` usa conexões WebSocket reais em loopback e configura
  a capacidade experimental para 64. Aponte `REBORN_BASELINE` para um checkout
  instalado em `dff3c08` para repetir a linha de base de 8 e 16 pilotos.
  O fixture substitui o driver PostgreSQL antes de iniciar o servidor.
- O workflow do GitHub executa os testes Node e Chromium e compila
  `assembleDebug`. Abra o artefato da revisão desejada para obter `app-debug.apk`.

## Comparação medida

Uma rodada local por configuração, 3,2 s de captura após estabilizar a entrada.
Clientes distribuídos em quatro grupos, separados por 1.600 m, com atualização
de posição a cada 100 ms. Valores em **kB/s decimais** da aplicação, somados entre
todos os destinos e contabilizando apenas JSON de snapshots recebidos.
Reborn não oferece cenário acima de 16 jogadores, portanto a referência de
32 e 64 é o protocolo de snapshot completo da própria 4.0.

| Pilotos simulados | Reborn 3.0 | 4.0 protocolo completo | 4.0 escopo espacial | Avatares no snapshot espacial, por cliente |
|---:|---:|---:|---:|---:|
| 8 | 106,4 | 164,6 | 34,7 | 2 |
| 16 | 480,6 | 498,4 | 131,7 | 4 |
| 32 | — | 2.501,6 | 512,7 | 8 |
| 64 | — | 8.243,7 | 2.026,7 | 16 |

A 4.0 espacial enviou **72,6% menos bytes que a Reborn com 16 clientes** neste
cenário. Comparada ao próprio protocolo completo, enviou **75,4% menos com
64**. Quando todos estão próximos, o conjunto relevante pode conter a sala
inteira. O p95 do eco WebSocket espacial na mesma máquina ficou entre **0,66 e
1,23 ms**. Esses valores excluem internet, TLS, Render e PostgreSQL e não são
estimativas de latência para jogadores.

Não houve benchmark representativo de GPU, memória do processo Android,
consumo, aquecimento ou FPS no Galaxy A55. O diagnóstico mede tempo entre
quadros apresentados e o tempo de submissão pelo CPU, além dos contadores
do renderizador. Homologue salas longas, perda de conexão, ocupação concentrada,
APK com navegador no mesmo serviço, e consultas no Neon de teste antes de
usar esses resultados para dimensionamento.
