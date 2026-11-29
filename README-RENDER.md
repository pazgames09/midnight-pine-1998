# Midnight Pine 1998 — Render

## Publicar
1. Extraia este ZIP.
2. Envie o conteúdo da pasta para um repositório GitHub (os arquivos `server/` originais podem permanecer, mas não são usados na implantação nova).
3. No Render, escolha **New + → Blueprint** e conecte o repositório que contém `render.yaml`.
4. O Render criará o serviço `midnight-pine-1998`. Aguarde o deploy ficar Live.
5. Abra `https://SEU-SERVICO.onrender.com/` para carregar o jogo.

## Multiplayer
- No menu do jogo, informe um apelido e o mesmo código de sala para os amigos.
- O campo de endereço do servidor pode ficar vazio: o jogo usa automaticamente o mesmo domínio, com `wss://` quando publicado em HTTPS.
- Se preferir preencher manualmente, use `wss://SEU-SERVICO.onrender.com`.
- O servidor permite até 16 jogadores por sala nesta configuração.

## Teste
- `https://SEU-SERVICO.onrender.com/healthz` deve responder `ok`.
- Abra o jogo em dois navegadores/dispositivos, conecte ambos com o mesmo código de sala e inicie a partida.

## Observações
- Salas e jogadores ficam em memória; reiniciar o serviço encerra as sessões. Não há persistência de contas/progresso nesta versão.
- O plano gratuito do Render pode suspender o serviço após inatividade; a primeira abertura pode demorar enquanto ele inicia.
- A sincronização atual envia posição, rotação, estado a pé/veículo, velocidade e modelo selecionado. Não é um servidor autoritativo contra trapaças.
