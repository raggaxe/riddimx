# Extensões

Settings → EXTENSIONS. Parte do app que o DJ instala ou remove. O código de uma extensão que não está instalada não carrega.

O código vem dentro do app; o que é pesado (modelos de IA) baixa ao instalar. Instalação nova começa sem nenhuma; quem atualiza de uma versão anterior fica com o que já fazia parte do app. Extensão nova leva `fresh: true` e só entra quando o DJ instala.

## Como funciona

- `src/extensions.ts`: a lista (`EXTENSIONS`: nome, fornecedor, setor, páginas que ocupa), o que está instalado (`vx_extensions` no localStorage: `on` e `seen`; uma extensão que não está em `seen` era parte do app até então e fica ligada, a não ser que seja `fresh`) e os ganchos que o núcleo chama (`hooks`: PANIC, teclado MIDI).
- `src/ext/<nome>.ts`: o código da extensão. Exporta `code` com `pages` (abas e páginas), `parts` (peças sempre na tela, como LIVE na barra de cima), `install` (o que precisa baixar), `start`, `stop` e `busy` (o motivo para não poder sair agora, por exemplo a JAM tocando).
- O núcleo nunca importa direto o que é só de uma extensão. Um `import` esquecido (por exemplo de `engine/drums`) traz tudo de volta para o início: conferir no `npm run build` se o arquivo `jam-*.js` continua separado do `main-*.js`.
- Remover desliga na hora; a memória volta na próxima abertura. Os ajustes ficam guardados.

## AI Stems

- `electron/models.cjs` baixa os modelos, confere o SHA-256 e continua de onde parou se a rede cair. App instalado: pasta de dados do app, `models/`. Rodando do código: `public/models/`, e REMOVE não apaga os arquivos de lá.
- `src/engine/ai/models.ts` (`canSeparate`) diz se dá para separar. Stems já feitos, e os que o servidor fez, tocam sem a extensão.
- `htdemucs.onnx` fica na release `models-1` do GitHub, publicada uma vez só, como pré-release (sem isso ela vira a "última versão" e as apps param de achar atualização):
  ```bash
  gh release create models-1 public/models/htdemucs.onnx --repo raggaxe/riddimx --prerelease --title "AI models 1" --notes "Demucs htdemucs (MIT) em ONNX, baixado pela extensão AI Stems."
  ```
- `UVR_MDXNET_KARA_2.onnx` vem da release do próprio projeto UVR.
- Modelo novo: release nova (`models-2`), e trocar endereço, tamanho e SHA-256 em `electron/models.cjs`. `npm run release` para se algum modelo estiver fora do ar.

## Karaoke

- `src/karaoke.ts` (busca, tempos, o que fica guardado) e `src/components/KaraokeStage.tsx` (janela). Nada disso é importado pelo núcleo.
- Letras do LRCLIB: só título e artista são enviados. Muitas vêm com o tempo de cada palavra (campo `lyricsfile`, com `hasWordSync`); as outras acendem linha por linha. Entre as versões, ganha a que tem a duração da música.
- Clique na linha: JUMP, LOOP (compassos inteiros, `deck.loopRange`) ou SYNC (a letra inteira anda até a linha clicada; volta para JUMP depois de um clique).
- AI SYNC (`src/engine/lyricfit.ts`, em um worker): com os stems prontos, põe a letra na voz da música, sozinho. Tenta até 8 versões do catálogo; resolve atraso, outra velocidade e um corte. Se a voz não basta e o modelo do whisper está no Mac, confere com as palavras transcritas (15 a 25 s). Sem certeza, não mexe e avisa. Ajuste feito à mão nunca é trocado.
- Medido em 23 músicas com letra palavra por palavra: letra fora por 4 a 9 s volta para o lugar, erro típico de 0,1 s. Outra velocidade: cerca de 8 em 10. Letra com um corte: cerca de metade das músicas.
- O tempo por palavra do whisper é impreciso (perto de 0,5 s): serve para achar o lugar, e a voz faz o acerto fino.
- Letra sem tempo: TIME IT BY TAPPING, um toque por linha.
- Sem letra no catálogo: transcrição no Mac com o modelo do whisper (547 MB, baixado só se o DJ pedir).
- Letras e ajustes ficam no IndexedDB `vx-karaoke`, não no localStorage (o espaço de lá é da biblioteca).
- `LYRICS_ON` (letra na waveform) continua desligado e é outra coisa.
- Ideia para depois: a letra em uma segunda tela, com o app livre na primeira.

## Partes que dormem

`src/engine/nap.ts`: efeitos, AUX, echo, Dub Box e canais da JAM saem do grafo de áudio enquanto ninguém usa e acordam na hora. Parte nova do áudio que fica ligada sem uso deve usar um `Nap`.

## Ordem combinada

1. [x] Áudio parado dorme.
2. [x] Página EXTENSIONS com JAM (Performance) e Downloads (Sources), fornecedor RiddimX.
3. [x] AI Stems: os modelos (217 MB) baixados à parte, da release `models-1` (publicada em 26/12/2026).
4. [x] Drops: a aba onde se fazem os drops. O banco de drops, a tecla DROP e os pads são do núcleo: o que já foi feito toca sem ela.
5. [x] Go Live e convidado (LIVE e JOIN na barra de cima). `src/relay.ts` é do núcleo: o Phone também usa.
6. [x] Karaoke (Performance): letra sincronizada em janela ou tela cheia.
7. [x] Playlist (Performance): lista que toca sozinha, ver abaixo.
8. [ ] Phone, Export Stems, Dub Pro (AUX do STEMS e DUB AI).
9. [ ] Terceiros, primeiro só conteúdo (sons, skins, mapeamentos). Código de terceiros exige assinatura e permissões.

O Server fica no núcleo: é parte da biblioteca. `src/downloads.ts` também, porque a música do servidor chega por ele.

## Downloads

- Em andamento em cima, histórico embaixo (200 itens, guardado no app em `vx_downloads`; limpar não apaga arquivos).
- Playlist do Spotify baixa no servidor Sunnify. O progresso vem do registro de cada fila (`GET /api/tasks`, lido em `electron/sunnifyjobs.cjs`), nunca da contagem de arquivos novos na pasta: com duas filas juntas, a contagem (`/api/riddimx/tasks`) dá a cada uma as faixas da outra.
- As filas seguem no servidor com o app fechado, e as enviadas de outro computador também aparecem.
- Nome e capa vêm do oEmbed do Spotify / YouTube.

## Playlist

Lista que toca sozinha, uma música atrás da outra. Motor em `src/playlist.ts`, tela em `src/components/PlaylistPanel.tsx`, registro em `src/ext/playlist.ts`.

- Usa os dois decks em revezamento: enquanto um toca, a próxima já espera pronta no outro. FADE (Cut, 4, 8, 12 s) é quanto uma entra por cima da outra; o silêncio no começo e no fim do arquivo é pulado. Não acerta BPM.
- Começar com um deck tocando: a primeira da lista entra por cima dele. Com os dois tocando, pede para parar um.
- A pessoa manda sempre: carregar outra música em um dos decks encerra a playlist e o som continua; mexer no crossfader durante a passagem deixa o crossfader com ela; dar play à mão na próxima vale como passagem. Deck em LOOP não passa para a próxima até sair do loop.
- Música que falta, não abre ou não chega do servidor é pulada, com o motivo na linha.
- Listas em `localStorage` (`vx_playlists`), guardando o id da música na biblioteca, não o arquivo.
- "ADD TO …" no menu da linha da biblioteca vem de `hooks.trackMenu`; o indicador na aba (`2/14`), de `badges`. Os dois servem para outras extensões.
- Não funciona como convidado no set de outra pessoa.
