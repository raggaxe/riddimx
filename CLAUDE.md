# RiddimX

App de DJ para reggae, dub e sound system (macOS). Electron, React, TypeScript, Vite; o áudio é todo em Web Audio. Duas pessoas trabalham neste repositório em paralelo.

## Preparar um computador

1. `npm install`
2. Modelos de IA dos stems em `public/models/` (217 MB, fora do git e fora do pacote do app): rodar o app e instalar AI Stems em Settings → Extensions, que baixa os dois para lá. Sem eles a separação não roda; a música toca com o som original.
   - `htdemucs.onnx`: também dá para gerar, como o `README.md` explica ("Modelo de stems").
   - `UVR_MDXNET_KARA_2.onnx` (voz principal / coro): vem direto do projeto UVR; licença do modelo não declarada.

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
src/desk.ts       o que as telas e controladoras importam do motor (JAM: src/deskJam.ts), nunca direto de engine/: é o que deixa o convidado do GO LIVE usar as telas originais; método novo do motor entra na regra dele ali. Ver docs/LIVE-CODJ.md
src/ext/          extensões (JAM, AI Stems, Drops, Karaoke, Go Live, Downloads): só carregam se instaladas; registro em src/extensions.ts, ver docs/EXTENSIONS.md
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

- Design system em `src/ui/`: `tokens.css` (primitivo → semântico → componente; escalas fechadas de fonte 9/10/11/13/16/20, espaço 2/4/6/8/12/16/24, canto 0/6/redondo), `kit.tsx` + `ui.css` (componentes base `.ui-*`) e skins por `data-skin` (classic, roots, dubplate, só no UI KIT). As skins do app ficam em `src/skins.ts` (DARK e WHITE, com atalho na barra de cima; `html[data-theme]`). Tela nova usa esses componentes; tela antiga migra aos poucos.
- UI KIT: Settings → UI KIT (só em dev) mostra cada componente em cada estado e skin, dados extremos e uma varredura da tela. `npm run ui:audit` conta cor solta, fonte fora da escala e label abaixo de 9px; `src/ui/` fica em 0.
- Teclas com cantos de 6px.
- **Todo botão é uma tecla física** (`src/ui/keys.css`): tampa com face afundada, soquete, afunda ao apertar, acende quando ligada. Vale para botão novo sem fazer nada. Ficam planos: abas, chaves de modo, linhas de lista e ícones soltos; botão novo que deva ser plano (inclusive área de clique invisível sobre um pad) leva `class="flat"`, tecla que não é `<button>` leva `class="key"`. Não escrever `box-shadow` de tecla por tela: cores do material são os tokens `--cap-*`.
- Pads (sampler, DUB, deck): no DARK são neutros e a cor deles só aparece enquanto tocam ou estão apertados. Pad colorido em repouso é coisa de skin (WHITE).
- Abas sempre em maiúsculas com espaçamento (como MIXER / DUB / JAM / MIC).
- Tecla desligada é neutra; ação (ADD, + LIST) também é neutra. Dourado só no que está ligado.
- Contagem zero não aparece; item desligado diz o que falta para ligar.
- Painéis com moldura só no centro do mixer. Exceção: a trilha do fader de pitch tem moldura, para não ser confundida com o volume (que fica sem).
- Deck A vermelho, deck B azul.
- Pouca cor: teclas neutras. Aba de navegação (centro e páginas de baixo) escolhida = tecla neutra mais clara, sem cor.
- Cor por função: tecla ligada acende a face na cor da família (texto escuro); arco do knob e opção de chave usam a mesma cor, como tinta escura com texto colorido. MIX (mixer, master, stems, JAM, MIC, biblioteca) amarelo `--fam-mix` (não usar ciano no lugar), FX (Dub FX, echo, plug-ins) laranja `--fam-fx`, DUB (centro DUB, Dub Box, sampler, drops) amarelo `--fam-dub` (não usar verde no lugar). A área define `--fam` (bloco "Colour by function" no fim do `styles.css`); botão novo com estado ligado entra no bloco "Navigation tab vs function that is on". MIX e DUB são amarelos; aba de navegação nunca fica amarela.
- O que é apoio e não é a música (metrônomo, MON, CUE de fone; CUE com +M é vermelho) acende **branco**, não na cor da família: `class="lit-plain"` (no WHITE o branco vira escuro, para aparecer).
- Chave de modo (2 ou 3 opções: HOLD/LATCH, KEEP/CUT…) = trilho fundo com a opção em uso em relevo (bloco "Switches" no fim do `styles.css`). Preset (Classic, Dry…) e página continuam teclas soltas: nunca parecer igual a chave.
- Knobs: arco com trilho visível e ponteiro branco; label sempre 6px abaixo; nunca menor que 24px; no centro do mixer 34px (30px em janela estreita).
- Barra de cima em zonas: SHOW (REC, PANIC, MIC, nível), contador de compasso, SET (relógio, notas), APP (modo, ajustes).
- Vermelho: FIRE, o KILL do isolador ligado (pulsando) e o mic no ar (TALK = ON AIR, degradê vermelho). Fechado, o TALK é uma tecla creme (branca).
- No ar, o app inteiro ganha moldura (`LiveFrame.tsx`, `.air`): host vermelha, convidado verde (só aqui o verde é cor de estado), com brilho que segue a música do set. O selo LIVE / GUEST da barra de cima usa a mesma cor. Nada mais usa moldura na janela toda.
- Exceção de cor: os 4 AUX do STEMS são grupos e têm cor própria (`--aux1…4`: creme, ciano, verde, laranja, as cores da paleta), a mesma em cada envio, retorno e número.
- Labels de no mínimo 9px.
- Nada encostando de lado; as páginas cabem sem scroll (testar em 1440×900, 1280×800 e 1280×690, que é o que sobra numa tela de 13" com a barra de menu e o Dock; com todas as extensões instaladas, músicas na biblioteca e nos decks).
- Janela mínima: 960×600 (`electron/main.cjs`). Abaixo de 1280 de largura ou 780 de altura o app encolhe inteiro até 75%; menor que 960 os controles são cortados, e isso fica para um modo mobile (ainda não existe).
- Centro (em cima) é acesso rápido: só o que se usa ao vivo ou tem atalho. O que é detalhe ou ajuste fino fica nas abas de baixo; não repetir no centro o que já existe nelas ou no deck.
