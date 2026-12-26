# JAM · DRUMS: cardápio de grooves e IA

Data: 2026-12-08. Estado: **Fase 1 feita** (22 estilos em 7 gêneros, `src/engine/grooves.ts`; painel em `src/components/GroovesPanel.tsx`). **Fase 2 feita** (VARY, FILL de 1 ou 2 tempos, MORE, LESS no botão direito de A–D, `src/engine/groovetools.ts`; UNDO com até 20 passos). **Fase 4 feita** (cardápio com 45 estilos em 12 gêneros). **Fase 5 feita** (FROM DECK no botão direito de A–D: `src/engine/drumread.ts`, `src/components/FromDeckPanel.tsx`). Fase 3 (IA por texto) fica para depois.

## 1. Ideia

Dentro do DRUMS, preencher os patterns a partir de um **cardápio de gêneros e estilos** (reggae → one drop, steppers…), e depois mexer no que está na tela com ajudas de **IA** (variação, virada, mais cheio ou mais seco).

Três modos:

1. **Cardápio (base, sem IA):** padrões escritos à mão, com BPM, swing e kit sugeridos. Offline, instantâneo, sempre soa certo.
2. **IA por cima:** transforma o pattern que está na tela. Primeiro por regras (offline); o pedido em texto com um modelo de IA fica para uma fase depois.
3. **FROM DECK:** lê a bateria da música que está tocando num deck (pelos stems) e constrói o pattern a partir dela: copiando, complementando ou reconhecendo o estilo (§4b).

## 2. Onde fica na tela

- **Por pattern:** no menu do botão direito de A / B / C / D (já existe, com COPY / PASTE / CLEAR), um item **GROOVE…** abre o cardápio e preenche só aquele pattern.
- **Geral:** uma tecla **GROOVES** na linha de baixo do DRUMS abre o cardápio e preenche os 4 patterns de uma vez, como uma música:
  - A = base
  - B = variação
  - C = mais cheio (refrão)
  - D = virada
- **Ao aplicar o geral:** uma opção (ligada por padrão) também ajusta BPM, swing e kit ao estilo. Com o clock em SYNC A/B, o BPM não muda (segue o deck).
- **Desfazer:** aplicar um groove pode ser desfeito (UNDO de um passo), porque substitui o que está no pattern.
- **O cardápio:** um pop-up no mesmo estilo dos painéis do app (EnginePanel):
  - gêneros à esquerda e estilos do gênero à direita;
  - cada estilo mostra BPM e swing, com prévia: tocar o estilo no fone (CUE) antes de aplicar.
- **Tamanho:** cabe em 1440×900 e 1280×800 sem scroll da página; a lista pode rolar dentro do pop-up.

## 3. Cardápio (proposta para revisar)

As 8 vozes do DRUMS: KICK, SNARE, RIM, CL HAT, OP HAT, CLAP, PERC, SHAKER. Em cada estilo, as vozes que faltam são aproximadas (ex.: na bossa, o RIM faz o aro; PERC e SHAKER fazem tamborim e ganzá).

| Gênero | Estilos | BPM típico |
|---|---|---|
| Reggae | One drop, Rockers, Steppers, Rub-a-dub, Dub, Lovers rock | 60–80 (steppers até 85) |
| Raízes jamaicanas | Ska, Rocksteady, Nyabinghi | 70–120 |
| Dancehall | Riddim anos 90, Dancehall moderno, Bashment | 90–105 |
| Dub / sound system | UK steppers, Digital dub, Dubwise half-time | 70–80 / 140 |
| Brasil / MPB | Samba, Samba-reggae, Bossa nova, Baião, Xote, Ijexá, Maracatu, Funk carioca | 65–130 |
| Hip hop | Boom bap, Lo-fi, Trap | 70–95 / 140 |
| Rock | Reto (8ths), Half-time, Shuffle, Punk | 90–180 |
| Pop | Pop 4/4, Pop balada | 70–120 |
| Funk / soul | Funk (16ths), Motown, Disco | 95–120 |
| África | Afrobeat, Afrobeats (afropop), Highlife | 100–120 |
| Eletrônica | House, Techno, Jungle, Drum & bass | 120–175 |
| Latina | Reggaeton (dembow), Cumbia, Salsa (clave) | 90–100 |

Para cada estilo, 4 patterns (base, variação, cheio, virada), 16 ou 32 steps, mais BPM, swing, kit e acentos (steps com valor 2).

## 4. IA: o que faz

**Fase 2, por regras (offline, determinístico com semente):**
- **VARY:** variação do pattern na tela que mantém o groove:
  - kick e snare/rim do tempo forte ficam;
  - mexe em hats, ghost notes, PERC e SHAKER.
- **FILL:** virada nos últimos 4 ou 8 steps (snare, rim e perc em subida), preservando o começo.
- **MORE / LESS:** mais ou menos notas, respeitando o peso de cada step no compasso (tempo forte, contratempo, semicolcheia).
- **Onde ficam:** no menu do botão direito de A/B/C/D e/ou numa fileira pequena de teclas. Cada clique em VARY dá outra variação; UNDO volta.

**Fase 3, com modelo de IA (opcional):**
- **Pedido em texto:** "one drop pesado com rim em tercina", "samba-reggae mais seco".
- **Como funciona:** o modelo devolve os steps em JSON no formato do `Pattern` (`length`, `steps[8][64]` com 0/1/2), validado antes de aplicar.
- **Pendente:** decidir o provedor e onde fica a chave. A IA que o app já usa fica em `src/engine/`.
- **Requisito:** precisa de internet; sem ela, a tecla fica apagada com explicação.

## 4b. FROM DECK: a bateria a partir da música do deck

O que já existe e serve:
- **Stems:** cada deck já separa o kick e os hats da música (`src/engine/stems.ts`). Não existe um stem de caixa sozinha.
- **Grade de batida:** o deck tem BPM e âncora da grade (`anchor` em `deck.ts`), então dá para cortar o áudio em semicolcheias alinhadas com o compasso.
- **Clock da JAM:** em SYNC A/B, a bateria já segue o deck; o pattern lido cai no lugar.

Como funciona:
1. Escolher **FROM DECK A** (ou B) e quantos compassos ler: 1, 2 ou 4. Lê a partir do compasso que está tocando.
2. Detectar ataques (onsets) por faixa:

   | Faixa | Stem | Voz |
   |---|---|---|
   | Grave | kick | KICK |
   | Médio com estalo | instr / mix, filtrado | SNARE ou RIM |
   | Agudo curto | hat | CL HAT |
   | Agudo longo | hat | OP HAT |

3. Quantizar cada ataque na semicolcheia mais próxima; os mais fortes viram acento (2). Ataques fracos demais ficam de fora (limiar ajustável).
4. Aplicar no pattern escolhido, com UNDO.

Três variações:
- **COPY:** a bateria da música vira pattern (tocar junto, dobrar, continuar quando a música parar).
- **COMPLEMENT:** gera só o que falta, sem brigar com o kick e a caixa da música. Exemplos: PERC e SHAKER nos buracos, ou rim em contratempo.
- **MATCH:** compara com o cardápio e sugere o estilo mais parecido ("parece steppers"), no BPM do deck.

Limites:
- A caixa é a parte mais fraca: não há stem só dela. Funciona melhor em reggae/dub, com caixa e rim marcados.
- Em música muito cheia, o resultado pede ajuste à mão no grid.
- Precisa do deck com grade de batida (BPM e âncora). Sem grade, a tecla fica apagada com explicação.
- Precisa dos stems prontos. Sem o modelo (`htdemucs.onnx`), usa filtros na mistura inteira, com resultado pior, e avisa.

Na tela: no menu do botão direito de A/B/C/D, **FROM DECK…** abre um painel com deck A/B, compassos (1/2/4), modo (COPY / COMPLEMENT / MATCH), SENS e READ.

Calibração (feita, 2026-12-08): os 45 estilos tocados pelos dois kits do DRUMS, 2 compassos cada (90 casos), lidos com as bandas e limiares de `TUNE` em `drumread.ts`:

| Medida | Resultado |
|---|---|
| Kick (stem de bateria) | acerto 97%, falso 3% |
| Caixa/rim/palma | acerto 94%, falso 12% |
| Rim × caixa certo | 99% |
| Hats | acerto 98% (o shaker também conta como hat) |
| MATCH acha o estilo tocado | 89 de 90 |
| COMPLEMENT em cima do kick | nunca |
| Kick na mistura com linha de baixo (sem stem) | acerto 90%, falso 17% |

Falta validar com músicas reais (5 riddims de reggae com grade certa, critério da fase 5).

Conferência do grid antes de ler (`readDeck`):
- **Tempo** (`heardTempo`): autocorrelação de 20 s. Pega o BPM errado por ×1.5, ×2/3 etc. (margem `TUNE.gridDoubt` 1.7). Oferece SET BPM · READ.
- **Fase** (`gridShift`): o mesmo detector que criou o grid (`detectBeatAnchor`) roda de novo em dois trechos de 25 s perto da agulha. Se os dois dizem que a batida cai mais de 1/8 de tempo fora do grid, para o mesmo lado, avisa e oferece MOVE GRID · READ (mesmo BPM; o SYNC da JAM segue). Pega gravação ao vivo que escorrega (ex.: grid 154 numa música que anda a ~153.5: 40–100 ms fora no meio da faixa), que a conferência de tempo não vê.

## 5. Arquivos

- `src/engine/grooves.ts` (novo): o cardápio como dados (gênero → estilos → 4 patterns, BPM, swing, kit) e as funções de VARY / FILL / MORE / LESS.
- `src/engine/drumread.ts` (novo, FROM DECK): lê o trecho do deck (stems e grade), detecta os ataques por faixa e devolve um `Pattern`; COMPLEMENT e MATCH em cima disso.
- `src/engine/drums.ts`: `applyGroove(patternId | 'all', style, { tempo })` e um UNDO de um passo.
- `src/components/JamPage.tsx`: item GROOVE… no menu de A/B/C/D, tecla GROOVES e o pop-up do cardápio.
- `src/styles.css`: bloco novo do cardápio. Avisar a outra pessoa antes de mexer.

## 6. Fases e validação

| Fase | Entrega | Como validar |
|---|---|---|
| 1 | Cardápio com ~20 estilos (reggae, Brasil, hip hop, rock, pop primeiro), por pattern e geral, com prévia e UNDO | Aplicar cada estilo e ouvir sobre um deck em SYNC; os 4 patterns tocam em sequência sem buraco; UNDO volta exatamente |
| 2 | VARY, FILL, MORE, LESS por regras | Kick e snare do tempo forte nunca somem; VARY 10× seguidas não descaracteriza o estilo; FILL só mexe no fim |
| 3 | Pedido em texto com modelo de IA | JSON inválido é recusado sem mudar nada; sem internet a tecla avisa; resposta em menos de 5 s |
| 4 | Resto do cardápio (eletrônica, latina, África, funk) | Igual à fase 1 |
| 5 | FROM DECK: COPY, COMPLEMENT, MATCH | Em 5 riddims de reggae com grade certa, o kick lido bate com o ouvido em pelo menos 90% dos steps; COMPLEMENT nunca põe nota em cima do kick da música; sem grade ou sem stems, avisa e não muda nada |

## 6b. Som e viradas por estilo (2026-12-25)

Cada estilo traz o que o gênero toca, tudo feito por síntese (nenhum arquivo de áudio):

| O quê | Onde |
|---|---|
| 23 kits por gênero, em camadas, com o nome do tambor de cada linha (`rows`: ZABUMBA, TAMBORIM…) | `src/engine/kits.ts` (os 4 de sound system continuam em `drumkit.ts`) |
| Baixo, keys, lead e jeito de subir de cada estilo | `src/engine/stylesounds.ts` |
| Timbres novos (sanfona, piseiro, 808, cavaco…) | `src/engine/synth.ts` |
| Patterns A–D com dinâmica e os BUILDs de 1, 2 e 4 compassos | `src/engine/builds.ts` |
| Melodias escritas (`HOOKS`) e volta do baixo no último compasso | `src/engine/lines.ts` |

- USE no GROOVES: A groove (2 compassos), B moving (2), C full (2), D build (4). SOUNDS troca kit e timbres; LINES escreve baixo, keys e lead e começa desligado quando há notas próprias. O UNDO do aviso volta tudo.
- BUILD tem 4 jeitos: `roll` (caixa dobrando), `toms` (reggae, rock), `drumline` (Brasil, África, latina) e `hats` (trap, jungle).
- Linha salva antes disto não tem `v: 2` na receita e é refeita igual a antes.
- Estilo novo precisa de entrada em `grooves.ts`, `lines.ts` (FEELS) e `stylesounds.ts`; faltando uma, o app avisa ao carregar.
- Falta validar de ouvido com músicas reais, principalmente os 5 estilos de PISEIRO · FORRÓ. A calibração do MATCH (§4b) foi feita com os 45 estilos e kits antigos; não foi refeita.

## 7. Em aberto

- Lista final de gêneros e estilos (§3): cortar ou acrescentar.
- Se o geral também muda BPM, swing e kit por padrão, ou pergunta.
- Provedor da IA da fase 3.
- Ordem: FROM DECK pode vir antes da IA por texto (fase 3), já que usa só o que o app tem.
