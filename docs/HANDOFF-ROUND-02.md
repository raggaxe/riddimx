# Round 02 — passagem para o Rafael (2026-12-03)

Branch `Henrique-Revision`, sobre a `main` em `cf5bbbe` (0.7.3). Comportamento (áudio) e interface foram feitos em duas sessões e juntados aqui. Detalhes do comportamento em [ROUND-02.md](ROUND-02.md).

## Antes de trazer

Mexemos em arquivos grandes; se você tem trabalho aberto neles, avise antes de juntar:

- `src/styles.css`: quase todo reescrito nas telas da rodada (cerca de 5 mil linhas no diff).
- `src/engine/dubbox.ts`: DECAY, modos de CUE e um getter de leitura (`sampleAudio`).
- `src/components/CentrePages.tsx`: teclas de DECAY e ajustes pequenos.
- `src/engine/deck.ts`: não mexido.

## O que muda para quem toca

**Áudio**
- CUE no Dub Box e no Sampler com dois modos: ONLY (só fone) e +MAIN. Audition só com CUE ligado e fone configurado; nunca cai para a mix. O REHEARSE acabou.
- Sampler: LOOP / TOUCH / LATCH, ganho por pad, nivelamento por pico (o volume de pads já salvos pode mudar), forma de onda e STOP.
- Tape Echo: HIT (era KICK), SPRING ON e medidor.
- Ecos ao soltar (DECAY): acabam em 1, 2 (padrão) ou 4 compassos. Vale no DUB do deck (release "ring"), Dub Box e THROW do Tape Echo. Teclas 1 BAR | 2 BARS mais 2× (com ele aceso, 2 BARS | 4 BARS) no Tape Echo, no Dub Box (ECHO & SPRING), no DUB ENGINE e em Settings › Dub; "Keeps going" virou "Rings for the decay, then ends".
- Nenhum eco acumula muito acima da música: Tape Echo, AUX com Dub echo ou Delay e DUB do deck são abaixados só quando passam dela.
- FEEDBACK em 100% ou mais não é cortado: depois dos compassos do DECAY o eco se fecha numa faixa média e continua cantando.
- Crossfader (Review 10) e transições com seletor compacto de compassos.

**Interface**
- Sampler: PERFORMANCE PADS | OUTPUT | SOUND LIBRARY (EFFECTS | MY SOUNDS, busca, Folder). Menu ⋮: Put on pad, Rename, Remove from Pad, Delete File (vai para a Lixeira, com confirmação), Show in Folder.
- Dub Box: BUILDER | BANK | ENGINE.
- Drops, Master e MIC: telas novas. Em Drops, SAVE virou SAVE COPY.
- Stem Mixer: cada deck tem VOLUME | FX ALL; em FX ALL o número sob o knob põe o AUX no fader; coluna estreita entre os decks edita o efeito de um AUX.
- Tape Echo: knobs e teclas maiores.
- Cores novas dos AUX (`--aux1` a `--aux4`).
- Telefone: seção Sampler, HIT, SPRING ON, pads que soltam, DECAY.

## Conferido

- `npm run build` com tudo junto.
- 1440×900 e 1280×800 no app mudo: sem scroll e sem erro no console; as teclas de DECAY gravam o valor.
- Comportamento dos ecos e do CUE medido no app mudo, com música sintética e fone simulado.

## Não conferido

- Nada de ouvido: os valores do limite dos ecos (`ECHO_OVER`, `RUNAWAY_OVER` em `src/engine/echoguard.ts`) e a faixa do runaway (`narrowBand`) pedem ajuste.
- CUE com fone de verdade, MIC com microfone real, controlador MIDI, telefone real.
- "Move to the Trash?" do Sampler com o Finder de verdade.
- DUB do deck com faixa carregada.

## Atenção ao publicar

- `server/relay/remote.html` mudou (pads que soltam): o relay publicado só pega isso quando for atualizado. Ele já diferia de `electron/remote.html` nos rótulos de riddim (VERSION × INST).
- Versão e `release-notes.md` não foram mexidos nesta branch. `npm run release` só a partir da `main`, depois do pull request e de combinarmos.

## Ficou para depois

- Sampler: editor de pad (início/fim e prévia do trecho; o motor não tem trim por pad), medidor L/R da saída; o pad guarda o nome antigo depois de Rename.
- Dub Box: ECHO / FILTER / LEVEL independentes por FIRE (sem decisão; FIRE 2 não é editável), AUTO CUE, prévia de preset no fone, EXPORT WAV, fim do trecho de um sample, navegar pastas.
- Drops: PLAY e CUE fazem o mesmo; sem LEVEL próprio para o FIRE SOUND; botão Folder do banco sem função.
- Rótulos de 8,5px na coluna MASTER do mixer (`md-kill`), abaixo do mínimo de 9px (já era assim).
- `docs/REVIEW-04-STEM-MIXER.md` descreve a ideia inicial (página FX ALL única); vale o que está acima.

## Versão 0.7.4

Pedido do Henrique: o conteúdo deste pull request é a 0.7.4. O número entra na `main`, depois do merge e de combinarmos quem publica:

1. `"version": "0.7.4"` no `package.json` (e no `package-lock.json`: `npm version 0.7.4 --no-git-tag-version`).
2. O texto abaixo em `release-notes.md`.
3. `npm run release` (precisa do modelo de stems em `public/models/`; sem o `gh`, o script deixa os arquivos em `release/` para subir à mão).

### Rascunho do release-notes.md

```
RiddimX 0.7.4 — echoes that behave, a CUE you can trust, and a redesigned desk

Echoes
- Let go of DUB, FIRE or THROW and the echo ends within DECAY: 1, 2 or 4 bars.
- No echo builds up far above the music.
- FEEDBACK at 100% or more keeps singing: after DECAY it filters itself down to a middle band instead of growing.

CUE
- Dub Box and Sampler: CUE ONLY (headphones) or +MAIN. Listening needs CUE and headphones; nothing falls back to the floor.
- REHEARSE is gone.

Sampler
- LATCH, TOUCH and LOOP, gain per pad, levelled pads, waveforms and STOP.
- Sound library with search, Rename, Delete File (to the Trash) and Show in Folder. Pad volumes you saved may sound different.

Desk
- New Dub Box, Drops, Master and MIC pages.
- Stem Mixer: each deck has VOLUME and FX ALL.
- Tape Echo: HIT, SPRING ON and an output meter.

Phone
- A Sampler section; pads release when you let go; DECAY.
```
