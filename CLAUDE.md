# RiddimX

App de DJ para reggae, dub e sound system (macOS). Electron, React, TypeScript, Vite; o áudio é todo em Web Audio. Duas pessoas trabalham neste repositório em paralelo.

## Preparar um computador

1. `npm install`
2. Modelo de stems em `public/models/htdemucs.onnx` (166 MB, fora do git). Sem ele a separação de stems não roda; a música toca com o som original.
   - Com a RiddimX instalada em Aplicativos, dá para copiar de lá:
     ```bash
     mkdir -p public/models && (cd public/models && ../../node_modules/.bin/asar extract-file /Applications/RiddimX.app/Contents/Resources/app.asar dist/models/htdemucs.onnx)
     ```
   - Sem a app instalada, gere o modelo como o `README.md` explica ("Modelo de stems").
3. Modelo de voz principal / coro (LEAD + BACKING do EXPORT STEMS) em `public/models/UVR_MDXNET_KARA_2.onnx` (50 MB, fora do git, do projeto UVR; licença do modelo não declarada):
   ```bash
   curl -L -o public/models/UVR_MDXNET_KARA_2.onnx https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR_MDXNET_KARA_2.onnx
   ```

## Rodar e conferir

| Comando | O que faz |
| --- | --- |
| `npm run desktop:dev` | App em desenvolvimento na porta 5174. Pode ficar aberto junto com a RiddimX instalada. |
| `npm run desktop` | App em desenvolvimento na porta 5173. Se a RiddimX instalada estiver aberta, ele mostra a versão instalada, não o código. |
| `npm run dev -- --port 5174` | Só a interface, no navegador (sem stems nem as outras funções do desktop). |
| `npm run build` | Checa os tipos e gera o `dist/`. |

Não há testes automáticos nem lint. Antes de abrir um pull request: `npm run build` e conferir no app a tela que mudou.

- Se outro programa já estiver na porta, o app carrega o que estiver lá. Confira com `lsof -nP -iTCP:5174 -sTCP:LISTEN`.
- Os dados do app (biblioteca, ajustes) são guardados por endereço: o que se salva na 5174 não aparece na 5173.
- Spotify em `desktop:dev`: o endereço de retorno é `http://127.0.0.1:5174/` e precisa estar cadastrado no painel do Spotify.
- Para testar sem tocar nos dados de ninguém: `VX_USER_DATA=<pasta vazia>`.

## Onde fica cada coisa

```
src/engine/       áudio: decks, mixer, efeitos, dub box, transições, IA
src/components/   interface (React)
src/styles.css    todo o CSS, em um arquivo só
electron/         janela, servidor local, stems e letras no lado do Mac
server/           servidor de retransmissão do GO LIVE (ver server/README.md)
docs/             roadmap, planos e handoffs
```

Desligados no código, ver `docs/ROADMAP.md`: letras (`LYRICS_ON`) e auto dub no rack (`AUTO_DUB_ON`).

## Trabalho em dupla

- Cada pessoa trabalha na própria branch. A `main` só recebe mudanças por pull request.
- Antes de começar e antes de abrir o pull request, trazer a `main`: `git fetch origin` e `git merge origin/main`.
- Pull requests pequenos e frequentes.
- `src/styles.css`, `src/engine/dubbox.ts`, `src/engine/deck.ts` e `src/components/CentrePages.tsx` são grandes: avisar a outra pessoa antes de mexer neles, e não reformatar o que não faz parte da tarefa.
- Estado de um trabalho que continua depois vai para `docs/`. A pasta `.claude/` e a memória do Claude ficam só em um computador; regra que vale para as duas pessoas vem para este arquivo.

## Versões

- `npm run release` publica no GitHub, e as apps instaladas se atualizam sozinhas. Só uma pessoa publica por vez, a partir da `main`, depois de combinar com a outra.
- Não mudar `"version"` no `package.json` nem `release-notes.md` em branch de funcionalidade.

## Regras para o Claude

- Respostas em português (PT-BR), curtas. Texto da interface em inglês, com termos de DJ.
- Commit só quando a pessoa pedir; perguntar antes de push e de publicar.

## Design

- Teclas com cantos de 6px.
- Painéis com moldura só no centro do mixer. Exceção: a trilha do fader de pitch tem moldura, para não ser confundida com o volume (que fica sem).
- Deck A vermelho, deck B azul.
- Pouca cor: teclas neutras. Amarelo sólido é só das abas de navegação; função ligada ou opção escolhida = tecla escura com dourado discreto (tokens `--sel-*`). Botão novo com estado ligado entra no bloco "Navigation tab vs function that is on" do `styles.css`.
- Vermelho: FIRE e o KILL do isolador ligado (pulsando).
- Labels de no mínimo 9px.
- Nada encostando de lado; as páginas cabem sem scroll (testar em 1440×900 e 1280×800).
- Centro (em cima) é acesso rápido: só o que se usa ao vivo ou tem atalho. O que é detalhe ou ajuste fino fica nas abas de baixo; não repetir no centro o que já existe nelas ou no deck.
