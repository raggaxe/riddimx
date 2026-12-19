# DRUMS: nova janela (2026-12-13)

**Estado:** o centro está no código (ainda sem commit). Falta a aba de baixo, que fica para antes do commit.

App de verdade: [bateria inteira no AUX 2 com CL HAT escolhido](app-aux-1440.jpg), [nível geral](app-kit-1440.jpg) (1280: [aux](app-aux-1280.jpg), [geral](app-kit-1280.jpg)). As imagens numeradas abaixo são os mockups.

Mockups montados sobre o app. Base: desenho do ChatGPT (teclas de step no estilo Roland, transporte no estilo MPC, ícones no estilo Teenage Engineering) e o metrônomo como ícone do CLICK.

| Imagem | 1440×900 | 1280×800 |
| --- | --- | --- |
| Centro (tocando) | [1-centro-1440](1-centro-1440.jpg) | [1-centro-1280](1-centro-1280.jpg) |
| Aba JAM embaixo, DRUMS | [2-aba-jam-drums-1440](2-aba-jam-drums-1440.jpg) | [2-aba-jam-drums-1280](2-aba-jam-drums-1280.jpg) |
| Aba JAM embaixo, BASS (piano roll) | [3-aba-jam-piano-1440](3-aba-jam-piano-1440.jpg) | [3-aba-jam-piano-1280](3-aba-jam-piano-1280.jpg) |

O centro tem 475×276 px (452 em 1280×800), cerca de 3,5× menos que o desenho do ChatGPT. Por isso o editor completo fica na aba de baixo.

## O que fica onde

- **Centro** (sobre o 3º desenho do ChatGPT, com os ajustes do Henrique): REC, STOP, PLAY; uma caixa com BPM e, embaixo, SYNC **A / B / INT**; SWING ao lado; CLICK (metrônomo); A–D (tracejado = o próximo na fila); KIT; grade de 16 passos com tracinho branco no passo ligado e medidor por voz; tamanho (2 BARS) e compasso à vista (1 2); COPY, PASTE, UNDO, CLEAR; GROOVES (com VARY, FILL, FROM DECK, MORE, LESS dentro); EDITOR (abre a aba JAM; o botão SOUND saiu).
- **Um fader só, à direita**, com o nome do que está selecionado em cima: DRUMS (nada selecionado) ou a voz (tocar no nome; tocar de novo volta para DRUMS). Amarelo = LEVEL. Tocar num AUX 1–4 faz o mesmo fader virar o envio para aquele AUX, na cor dele; tocar de novo volta para LEVEL. Não há popup. Imagens: [DRUMS](1-centro-1440.jpg), [uma voz](1a-centro-peca-1440.jpg), [voz + AUX 2](1b-centro-aux-1440.jpg) (1280: [1](1-centro-1280.jpg), [2](1a-centro-peca-1280.jpg), [3](1b-centro-aux-1280.jpg)).
- **AUX por voz não existe no motor hoje** (só o AUX da bateria inteira, no canal DRUMS). Precisa de código novo em `src/engine/drums.ts` (arquivo grande: avisar o Rafael).
- Saíram do centro: CUE e saída A / B / M da bateria (ficam na sub-aba MIX e na aba JAM) e a posição (1.3).
- **Próximo passo:** o foco é o centro. A aba de baixo fica para depois, mas antes de commitar. As imagens 2 e 3 ainda mostram o centro antigo.
- **Aba JAM embaixo** (uma só, no lugar do Piano Roll, com DRUMS | BASS | ORGAN | LEAD na linha das abas; decisão do Henrique: piano roll e drum machine juntos, para não multiplicar abas). Em DRUMS: 32 passos à vista, FROM DECK, medidor por voz, volume, CUE, saída A / B / M, EDIT SOUND da voz escolhida (LEVEL, TUNE, DECAY, PUNCH, DRIVE, PAN, LOW, MID, HIGH, FILTER, REVERSE, LOAD FILE, FROM PAD) e os envios AUX da bateria.

## Acrescentado depois ("tá faltando coisas")

A primeira versão tinha esquecido o que o app já faz: volume, CUE e saída A / B / M da bateria (só havia na sub-aba MIX), MORE, LESS, FILL de 2 tempos, FROM DECK no centro e o padrão na fila.

## O que saiu do desenho do ChatGPT

- OVR: o REC nunca apaga, já é overdub.
- START: STOP e PLAY já recomeçam do início (com SYNC em INT).
- REDO, QUANT, LOOP: não existem ou não mudam nada (REC sempre em 1/16; o padrão sempre repete).
- TUNE / DECAY / FILTER / DRIVE ao lado do kit: no motor são por voz, não do kit. Vão para EDIT SOUND.
- CUE / +M: é da mesa, não da bateria.
- Ícones ao lado dos nomes dos instrumentos (segunda versão do ChatGPT): redundantes, ilegíveis nesse tamanho, errados quando a voz tem som próprio, e tomaram o lugar do botão de mudo.

## Terceiro desenho do ChatGPT

Aproveitado: medidor por voz, AUX à vista, transporte com ícone e nome, coluna de nomes mais limpa (saiu o ⋯ do centro). Não aproveitado: sumiram o CLICK e a escolha A / B / INT do SYNC, voltaram 16 / 32 / 64, REDO, QUANT, OVERDUB e PLAY START, o padrão A ficou vermelho (cor do deck A) e não há GROOVES, FROM DECK, VARY, FILL nem editor de som.

## Ícones

No centro, ícone sem nome só no CLICK, COPY, PASTE e UNDO. Nomes de instrumento, só texto.

## Feito no código (centro)

- `src/components/DrumsPage.tsx` (novo; saiu de `JamPage.tsx`) e `jamSources.ts`.
- `src/engine/drums.ts`: UNDO também para passo, tamanho, PASTE e CLEAR; encurtar o padrão não apaga (os compassos voltam ao alongar); escolha do kit; saída por voz para o medidor.
- `src/styles.css`: bloco `JAM · DRUMS` novo; regras antigas da grade removidas.
- Tocar no nome toca a voz e põe o fader nela; volta para DRUMS tocando no nome em cima do fader (tocar de novo no pad continua tocando o som).
- AUX só da bateria inteira (decisão do Henrique: sem AUX por voz).
- EDIT SOUND abre o painel de som que já existia (no mockup era EDITOR; a aba de baixo ainda não existe).

Conferido no navegador em 1440×900 e 1280×800 (também com 4 compassos). Não conferido: no app do Mac, ouvindo o som, e com MIDI.

## Aba JAM embaixo, com edição (mockup, esperando aprovação)

No lugar do Piano Roll: uma aba JAM com DRUMS | BASS | ORGAN | LEAD. Nada disto está no código.

- [Região marcada e PASTE](4-editar-bateria-regiao-1440.jpg) ([1280](4-editar-bateria-regiao-1280.jpg))
- [Canal inteiro](4b-editar-bateria-canal-1440.jpg) ([1280](4b-editar-bateria-canal-1280.jpg))
- [Piano roll](5-editar-piano-1440.jpg) ([1280](5-editar-piano-1280.jpg))

Como funciona:

- DRAW escreve como hoje; SELECT marca uma região arrastando. No nome da peça, marca o canal inteiro.
- COPY, PASTE, DUPLICATE, DELETE, UNDO, também por ⌘C, ⌘V, ⌘D, Delete, ⌘Z. PASTE cai no ponto clicado.
- No roll: clique na nota passa a selecionar (hoje apaga); apagar é duplo clique, botão direito ou Delete. Pegador maior na borda e LENGTH ½ / ×2. Faixa VEL embaixo. LOOP (agora BARS), QUANT e OCT sobem para a barra de cima.
- Bateria: velocity por passo na faixa de baixo (o brilho do passo acompanha). Acento continua sendo o passo vermelho.
- O painel de som à direita não tem AUX nem A / B / M (AUX é da bateria inteira).

Precisa de código novo: seleção e área de transferência, UNDO no `instrument.ts`, velocity por passo no `drums.ts` (muda o padrão salvo; padrões antigos têm de continuar abrindo).

As imagens `2-` e `3-` são a versão anterior desta aba.

## A combinar com o Rafael

- Os padrões A–D perdem a cor própria (amarelo, rosa, verde-limão, água); os passos ficam laranja (ligado) e vermelho-laranja (acento).
- Mexe em `styles.css`.

## Aba JAM: implementada em 13/12 (sem commit)

Feita como no mockup, mais o zoom no piano roll.

- Aba "Piano Roll" virou **Jam**, com DRUMS | BASS | ORGAN | LEAD. Ela acompanha a sub-aba aberta no centro (DRUMS ou INSTRUMENT).
- **DRAW | SELECT**, COPY, PASTE, DUPLICATE, DELETE, UNDO (⌘C ⌘V ⌘D ⌘Z ⌘A, Delete, Esc).
- Piano roll: LENGTH ½ / ×2, faixa de velocity, **zoom** (botões ZOOM ↔ ↕ e FIT; ⌘ + rolagem ou pinça na horizontal, ⌥ + rolagem na vertical; dois dedos movem a vista).
- Nota: um clique marca; apagar é clique duplo, clique direito ou Delete (vale também no roll pequeno do centro).
- Bateria: todos os compassos do padrão, marcação de região ou canal, velocity por passo, som da voz à direita.
- Padrões salvos antes continuam abrindo (o formato ganhou `vel`).
- Colar em cima de uma nota igual (mesma altura e início) substitui a antiga.

Arquivos: `JamEditor.tsx`, `DrumEditor.tsx`, `ModeKeys.tsx`, `drumShared.tsx`, `jamEdit.ts` (novos); `PianoRoll.tsx`, `drums.ts`, `instrument.ts`, `session.ts`, `DrumsPage.tsx`, `VoiceSoundPanel.tsx`, `App.tsx`, `JamPage.tsx`, `styles.css`.

Conferido: `npm run build`; no navegador, 1440×900 e 1280×800 sem rolagem. Não conferido: som e o app desktop. Fotos: `app-jam-*.jpg`.


### Ajustes depois do primeiro teste (17/12)

- **QUANT** continua sendo quantize: o que você toca (teclas, controlador MID) vai para a divisão mais próxima. OFF, 1/32, 1/16, 1/8, 1/4. No centro só 1/16, 1/8 e 1/4 (falta espaço a 1280).
- **GRID** é separado, só no roll de baixo (botão depois de FIT): as linhas do roll e o encaixe de notas desenhadas, movidas e esticadas. AUTO segue o QUANT (1/16 se estiver OFF). O roll do centro usa o mesmo GRID.
- **Pinça** (trackpad): sobre as notas dá zoom horizontal; sobre as teclas dá zoom vertical. Em `electron/main.cjs`, `setVisualZoomLevelLimits(1, 1)` impede que a pinça dê zoom na página inteira.
- **Piano roll do centro** agora rola (roda ou dois dedos, mais uma barra fina à direita) e abre no meio das notas. A rolagem vertical é a mesma do roll de baixo. Notas fora da vista ganham um triângulo amarelo no topo (▲) ou no pé (▼).

### Velocity (17/12)

- **Bateria: 3 níveis** SOFT 0–60, MED 61–85, HARD 86–127. Cores nos passos: amarelo claro, amarelo-laranja, laranja-vermelho (o mesmo nas hastes da faixa de velocity). O passo "ligado" padrão passou a 0,65 (antes 0,72) para cair em MED; o acento continua 1,0 (HARD).
- No JAM de baixo (bateria): três bolinhas depois de UNDO. Em DRAW, o clique escreve no nível escolhido (e apaga se o passo já está nele). Com SELECT e hits marcados, a bolinha muda o nível deles. Teclas **1 2 3** fazem o mesmo. No centro (grid de cima): clique num passo vazio escreve MED; clique num passo ligado apaga; **arrastar** pela linha escreve o nível do primeiro passo em todos que cruza; **segurar** alterna MED, HARD, SOFT (a cada 0,42 s); botão direito apaga. Um gesto inteiro é um UNDO só (`beginGesture`/`endGesture` em `drums.ts`).
- **Piano roll (bass, organ, lead): velocity contínuo**, o que foi tocado ou o que você ajusta. A cor da nota vai de amarelo claro (fraco) a amarelo-laranja e laranja-vermelho (forte). Nota marcada ganha anel branco.
- Faixa de velocity também no roll do centro (30 px embaixo do roll): arraste uma haste; marque a nota antes para mexer só nela.
- Som das notas: a curva de ganho ficou mais aberta (`synth.ts`): entre fraco e forte passou de uns 5 dB para uns 9 dB.

### Kits de bateria

Os dois kits (ROOTS 808 e STEPPERS) são a mesma receita de síntese com números diferentes (kick, caixa, hats, perc). A diferença é pequena de propósito. Splice: ver a conversa; o mais seguro é kit do usuário, em arquivos no Mac de cada um, não dentro do instalador.


## CLICK e TAP (17/12)

- **Por que o CLICK não saía:** o metrônomo só tocava no canal de fones (`cueBus`), e sem saída de fones configurada (`hpDevice` vazio, o padrão) esse canal não vai a lugar nenhum. Agora, sem fones, ele toca nas caixas; com fones, só nos fones (ou nas caixas também com `toMaster`). O tooltip diz qual dos dois. Continua tocando só com o relógio do JAM rodando (PLAY).
- **Um ícone só:** o metrônomo (`Icon name="metronome"`) agora é o ícone do CLICK também na faixa de cima do JAM (MIX, INSTRUMENT, AUDIO IN, SESSION); antes era a palavra CLICK.
- **TAP tempo:** `clock.tap()` (média dos últimos 8 toques, 2 s de pausa recomeça, passa o SYNC para INT). O TAP fica junto do CLICK, porque os dois são sobre o tempo: na DRUMS, CLICK e TAP viram duas teclas com ícone em cima e palavra embaixo (como REC STOP PLAY), e o poço de tempo volta a ter só BPM e SYNC A | B | INT; nas outras páginas do JAM, REC · CLICK (ícone) · TAP na mesma coluna. Para caber no 1280×800 a faixa da DRUMS ficou mais justa (teclas REC/STOP/PLAY 28, padrões A–D 19, kit sem a seta ▾).
- Testado no navegador a 1280×800 e 1440×900: 5 toques a 500 ms deram 119,2 BPM (o timer do teste tem desvio), depois de 2 s de pausa 2 toques a 600 ms deram 99,8; sem estouro na faixa da DRUMS; 4 cliques agendados em 2,2 s a 120 BPM, com a saída para as caixas em 1. Som real não ouvido.

## Barra do piano roll de baixo (17/12)

Antes: 5 grupos de botões com texto (COPY PASTE DUPLICATE DELETE UNDO, BARS 1–16, QUANT OFF–1/4…), larguras pelo conteúdo, então trocar 1/32 por 1/4 empurrava os vizinhos.
Agora (`RollTools` em `JamEditor.tsx`, classes `je-grp`, `je-val`, `je-zi` em `styles.css`):
- **Edição em ícones** (copiar, colar, duplicar, apagar, desfazer): a palavra fica no tooltip e no `aria-label`.
- **BARS, GRID e QUANT** viraram três células de largura fixa (58 px), rótulo pequeno em cima e valor embaixo; clicar abre o menu com as opções. O QUANT ligado fica dourado discreto.
- **Zoom** com os ícones ↔ e ↕ no lugar da palavra ZOOM; FIT ao lado.
- **OCT** com número de largura fixa (0, +1, −1 não mexem mais nos vizinhos). OCT e CLEAR ficam na ponta direita.
- Medido no navegador: com QUANT em 1/32, 1/4, OFF e 1/16 a posição e a largura de cada item da barra ficaram idênticas; sem estouro a 1280×800 e 1440×900.
- Custo: BARS e QUANT agora pedem um clique a mais (abrir o menu), antes eram um toque. Não olhei com notas marcadas (ícones ligados) nem ouvi nada.

### QUANTIZE como comando, INPUT Q como ajuste (17/12)

- **QUANTIZE ▾** (barra do piano roll de baixo, junto das edições): comando. Abre as subdivisões 1/32, 1/16, 1/8, 1/4 e coloca o começo das notas marcadas (ou de todas, se nenhuma estiver marcada) na grade escolhida. Um passo de UNDO; não fica nenhum valor "parado". Só o começo muda, o comprimento fica. `jamEdit.quantize(step)`.
- **INPUT Q** (era QUANT, célula ao lado de BARS e GRID): o que acontece com a nota na hora de gravar. OFF, 1/32, 1/16, 1/8, 1/4, mais a célula **AMOUNT** em porcentagem (como o Amount do Ableton): 100% cai na grade, 50% vai até a metade, 0% fica como tocou. Arrastar para cima ou para baixo, ou clicar e digitar. `instrument.quantAmt` (0 a 1), guardado com os ajustes do instrumento; vale para começo e comprimento. O mesmo AMOUNT vale também para o comando QUANTIZE (como o Amount do Quantize do Ableton), então fica ativo mesmo com o INPUT Q em OFF. Testado: notas em 1,3 / 1,8 / 3,3 com QUANTIZE 1/4: 100% → 1 / 2 / 3, 50% → 1,15 / 1,9 / 3,15, 0% → ficam; UNDO volta.
- Testado no navegador: notas desalinhadas (+0,13 e −0,09 de tempo) foram para 0, 1, 2, 3 com QUANTIZE 1/4, e um UNDO devolveu as posições de antes. A conta do AMOUNT foi conferida chamando a gravação direto (nota em 0,3 com grade 1/16: 100% → 0,25; 50% → 0,275; 0% → 0,3); não gravei tocando de verdade.
- A página INSTRUMENT do centro ainda mostra o grupo antigo "QUANT OFF 1/16 1/8 1/4" (é o INPUT Q); falta renomear lá.

## Página FX do centro removida (17/12)

A aba FX do menu central repetia o que já existe em outro lugar: o efeito de cada deck (ECHO, REVERB, FLANGE, WAH, AMOUNT, THROW) está na linha FX do próprio deck, e o efeito dos AUX com os envios por stem está na aba Stem Mixer de baixo. Saíram: a aba, `FxPage`, `FxSide`, `DeckFx`, `AuxBands` e `AuxStrip` (esta já não era usada) em `CentrePages.tsx`, os blocos `centre === 'fx'` em `MixerView.tsx` e o `'fx'` de `Centre` e `SIMPLE_CENTRES` em `ui.ts`. Um endereço ou ajuste guardado com `centre=fx` (ou `aux`) abre o MIXER. No modo Simple o centro passa a ter MIXER e DUB. O CSS `.cp-fxside`, `.cp-deckfx`, `.cp-auxband` etc. em `styles.css` ficou como está (sem uso); limpar depois, junto com o aviso ao Rafael. As páginas do celular (`PANELS.fx` em `remotePanels.ts`) não foram tocadas.

## Bancos de sons (18/12)

- **Bateria: 4 kits** em `src/engine/drumkit.ts`: ROOTS 808, STEPPERS, DIGITAL e ROCKERS, todos sintetizados (nenhuma amostra no git). Escolhe-se no KIT do deck de bateria. A receita de cada kit aceita campos opcionais (`kick.wave/sweep/click`, `snare.bp/body`, `hats`, `rim`, `clap`, `percKind`, `shaker`).
- **Instrumentos (baixo, teclas, lead):** ficam os sons do Rafael (`PATCHES` em `synth.ts`, 19 sons, EDIT SOUND). A versão do Henrique (ROOTS/SUB/808/PLUCK, B3, PIANO, CLAV, MELODICA) foi deixada de lado para não duplicar o seletor; ficou guardada num stash local do Henrique.
- Amostras do Splice não entram no git nem no instalador (licença). Um kit do usuário, lendo uma pasta do Mac em tempo de execução como o `mySounds.ts`, fica como ideia.
