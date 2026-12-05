# Arquitetura da Infinite World 4.0

## Execução

O HTML original mantém as interações, conteúdo, controles e ponto de entrada.
`infinite.js` fornece efeitos, câmeras, atores, regiões, streaming e telemetria.
É carregado no navegador e empacotado no APK. A função determinística
`region(index)` também é carregada no Node para validar destinos.
`server.js` mantém as sessões e rotas antigas da Road League. `transport.js`
negocia o escopo dos snapshots. `expedition.js` implementa um ledger separado.

### Three.js e GPU

Three.js r128 permanece fixado nesta release. A versão já é compartilhada pelo
APK e pela web. O código usa `CanvasTexture`, `sRGBEncoding`, PMREM,
`InstancedMesh`, passes customizados e materiais físicos. Migrar versões em
bloco alteraria a gestão de cor a partir da r152 e deixaria WebGL 1 fora do
renderizador a partir da r163. O caminho de migração é atualizar cor e
texturas primeiro, registrar capturas comparáveis dos dois renderizadores e
testar WebGL 2 em dispositivos reais antes de alterar a versão fixada.
[Guia de migração do Three.js](https://github.com/mrdoob/three.js/wiki/Migration-Guide)

A composição de bloom e oclusão usa um único passe de saída e só aloca o
render target quando algum efeito está habilitado. A oclusão amostra a
profundidade em quatro direções e requer WebGL 2. Ambos começam desativados.
A água usa ondulação no shader e uma estimativa do reflexo do horizonte. As
poças variam com o clima e a distância. O vento deforma as instâncias de
folhagem e pode ser pausado em Ajustes. A geometria de sombra não acompanha a
deformação de vento. A resolução dinâmica continua limitada pelos perfis.

## Câmera, veículos e mapa

- Pressione **C** ou abra **Comandos → Câmera**. Há três vistas a pé e
  quatro a bordo. A garagem orbita com arraste ou setas quando o quadro
  3D está em foco.
- Pressione **P** para o modo fotografia. Arraste para orbitar, use os
  botões de zoom e **Esc** para sair. A foto é um modo de enquadramento,
  sem arquivo de captura. O mundo online continua ativo.
- A pé, **Shift** corre e **Espaço** salta. A interface touch tem ações
  equivalentes. Jaqueta, pintura e rodas têm preferências locais.
- **M** abre o mapa. Escolha um destino para ver indicação de distância
  e direção. O GPS indica a direção geral, sem cálculo de rota curva a curva.
- As regiões têm 256 m no eixo longitudinal. Até cinco estruturas são
  reutilizadas, com uma carga por quadro. Malhas e materiais são agrupados
  por tipo. Árvores e janelas usam limites de visibilidade por distância.
  As colisões consultam os poucos grupos de obstáculos carregados.
- Os pontos de interesse são pequenos locais procedurais de 16 tipos.
  Hospital, cidade, laboratório e outros locais reutilizam uma gramática de
  construções. Pontes, túneis e aeródromo são ambientes exploráveis de
  pequena escala. O mapa mantém o eixo da rodovia e os conteúdos anteriores.

## Multiplayer, conta e economia

Clientes existentes continuam recebendo snapshots completos. Clientes que
negociam protocolo 4 recebem seu setor longitudinal de 256 m e os dois
vizinhos, com contagem total da sala. O painel de moderação mantém a visão
completa. As salas e a associação de comboio são efêmeras. Uma sala privada
usa uma frase de 8 a 64 caracteres, que o servidor compara por hash em memória.
O servidor só inclui salas públicas no diretório. A reconexão reaproveita as
configurações da sessão do navegador.

O limite permanece em **16 jogadores por sala** por padrão. `MAX_ROOM_PLAYERS`
pode ser ajustado até 64 para homologação. O servidor limita volume de
mensagens, tamanho dos pacotes e fila de envio. A posição do veículo ainda
é simulada pelo cliente. Saltos grandes ou movimento incompatível com o
tempo zeram a trilha elegível para recompensas. Isso preserva reinício,
resgate e teleporte administrativo. Essa validação é de plausibilidade
e não equivale a simulação autoritativa ou proteção completa contra trapaças.

O ledger de expedição começa desativado. Em uma instância de **homologação**,
prepare primeiro o esquema de contas da Reborn, execute
`db/expedition.sql` no banco separado e habilite `EXPEDITION_ENABLED=1`.
O deploy padrão não executa esse SQL. Recompensas têm valores definidos
pelo servidor e gravação idempotente por conta e evento. Compras usam
transação e bloqueio da linha da conta. A carteira antiga continua separada.
Cosméticos não alteram atributos e o catálogo só aceita créditos fictícios.

## Pendências específicas

| Etapa | Fora deste PR |
|---|---|
| Motor gráfico | Migração efetiva do Three.js, reflexos com geometria da cena, água com malha realmente deslocada, sombras com deformação de vento e calibração de efeitos em GPU móvel. |
| Personagem e câmera | Animação completa de entrada sincronizada com o assento, acessórios equipáveis, replicação de aparência e exportação do modo fotografia. |
| Veículos | Novos modelos originais de todas as classes pedidas, interiores personalizáveis, reflexo real nos retrovisores, deformação de malha e manutenção por peças. |
| Mundo | Centros urbanos extensos com interiores exclusivos, terreno navegável fora do corredor da rodovia, GPS com busca de caminho e travessia com altura sobre água e pontes. |
| Multiplayer e NPCs | Física autoritativa, tráfego e NPCs sincronizados pelo servidor, persistência e escala horizontal de salas, equipes persistentes, investigação cooperativa além do desafio de comboio e teste de longa duração. |
| Progressão e loja | Entregas, cargas, propriedades, garagens particulares persistentes e árvores amplas de conquistas. A expedição pede homologação com Render e Neon. |
| Android e otimização | Instalação física, retomada após o sistema encerrar o processo, validação de vibração no WebView e perfis de FPS, temperatura e consumo no Galaxy A55. |
