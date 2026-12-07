# LIVE (performance e gravação): avaliação técnica

Data: 2026-12-07. Avaliação da proposta "RiddimX — Live Performance & Recording System" diante do código atual (versão 0.7.5). Ainda não há nenhuma mudança de código. Este documento serve para decidir antes de implementar.

---

## 0. Resumo

- **Cabe na arquitetura atual.** O app inteiro é um único `AudioContext` do Web Audio (`mixer.ctx`), dentro do Electron 45 (Chromium). Os barramentos de deck A, deck B, master, CUE e os 4 AUX já existem como nós fixos, ligados mesmo sem música carregada. Os novos engines podem se plugar neles sem criar outro sistema de mixagem.
- **Precisa de uma peça nova central: um relógio musical compartilhado (`clock.ts`).** Hoje não existe transporte global: cada deck sabe o próprio BPM e o grid, e cada efeito pergunta ao deck "no ar" (`liveDeck()`).
- **Timing preciso dá para fazer sem reescrever nada.** Os eventos são agendados no relógio de áudio (`AudioBufferSourceNode.start(when)`), com um agendador que olha um pouco à frente. É o mesmo princípio de qualquer sequenciador web sério.
- **Limites reais do ambiente atual:**
  - não dá para hospedar VST3/AU;
  - as entradas de interfaces multicanal ficam limitadas, na prática, a 2 canais por dispositivo;
  - a latência de ida e volta para tocar guitarra pelo app fica em torno de 20 a 35 ms. É usável, mas monitorar direto na interface é melhor.
- **Seus próprios processadores (Arcade Arena Labs, C++) têm caminho viável:** compilar o DSP para WebAssembly e rodar dentro de um AudioWorklet, com interface nossa em pop-up.
- **Espaço é a maior restrição de design.** A área útil de uma página central é de **460 × 284 px** (em 1280×800) ou **483 × 284 px** (em 1440×900), já descontando a coluna MASTER de 80 px. Um piano roll ocupando 75% disso fica com mais ou menos 460 × 190 px. Ver a decisão D4.
- **O nome "LIVE" já está em uso:** GO LIVE, painel LIVE, `src/live.ts`, selo "LIVE · SERVER". Ver a decisão D1.

---

## 1. O que existe hoje (mapa do motor de áudio)

```
 DECK (cada um, nós fixos)
 srcBus ─► input ─┬─► EQ low/mid/high ─► filter ─► fxUnit (DUB/FX do deck) ─► throwCut ─► vol ─► xfade ─► masterGain
                  └─► separação de stems (worklet) ─► stem taps ─► auxSend ×4 ─► auxPost (× volume × lado do crossfader) ─► AUX 1–4
                                                    fxUnit ─► pflSend ─► cueBus

 masterGain (fader master)
   ─► outboard (weight, isolador/KILL) ─► mic.duck ─► mic.join (+ voz do MIC) ─► compressor/limiter ─► masterOut
   masterOut ─► saída do sistema · fones (mistura cue/master) · gravação · GO LIVE

 fxReturn (teto soft clip) ─► masterGain        ← retornos dos AUX 1–4, Dub Box, tape echo
 Sampler (16 pads + DROP) ─► masterGain, e ─► cueBus
 Dub Box ─► fxReturn, e pfl ─► cueBus
 MIC: entrada ─► low cut ─► comp ─► cor ─► nível ─► TALK ─► mic.join (depois do duck); echo e spring próprios
```

| Peça | Onde | Serve para o LIVE? |
|---|---|---|
| `AudioContext` único, `latencyHint: 'interactive'` | `src/engine/mixer.ts` | Sim. Todos os engines novos entram nele |
| Barramentos `masterGain`, `cueBus`, `fxReturn` | `mixer.ts` | Sim. São os destinos M, CUE e retorno |
| Cadeia do deck (`input`, `vol`, `xfade`) | `src/engine/deck.ts` | Sim. São os destinos A/B (falta um ponto de entrada, ver §10) |
| 4 AUX (`plugin.units[i].input`) | `src/engine/plugin.ts`, `AUX_COUNT = 4` | Sim. Os módulos novos mandam send para o mesmo `input` |
| BPM, grid e compasso do deck (`bpm`, `anchor`, `barAt`, `nextBeat()`, `nextBar()`) | `deck.ts` | Base para SYNC A/B |
| Deck "no ar" (`liveDeck()`) | `src/engine/outboard.ts` | Referência atual dos efeitos |
| Web MIDI (dispositivos, MIDI Learn, mapeamentos) | `src/midi.ts` (1415 linhas) | Sim. Já abre os dispositivos; falta levar notas a um instrumento |
| Entrada de áudio (escolha do dispositivo, `getUserMedia`) | `mixer.inputDevice`, `mic.ts` | Sim. O AUDIO IN reaproveita |
| Sampler: decodifica e guarda em IndexedDB, nivelamento, corte | `src/engine/sampler.ts` | Sim. Kits de bateria e "salvar loop no Sampler" |
| AudioWorklet já em uso | `envelope.ts`, `stems.ts` | Sim. Mesmo padrão para o looper e o DSP em WASM |
| PANIC (`silence()` + reabrir a placa) | `src/panic.ts` | Sim. Cada engine novo registra seu `panic()` |
| `backgroundThrottling: false` | `electron/main.cjs` | Bom: os timers não dormem com a janela atrás |

**O que não existe:**
- transporte global (PLAY/STOP/posição musical independentes dos decks);
- sequenciador;
- síntese de instrumentos;
- parser de arquivo MIDI;
- entrada de instrumento separada do MIC.

---

## 2. Como os engines novos se integram

Cada engine novo é um `Store` em `src/engine/`, no mesmo padrão de `sampler.ts` e `dubbox.ts`. Todos saem por uma "faixa" comum:

```
 DRUM ENGINE ─┐
 INSTRUMENT ──┼─► LiveStrip (um por módulo): nível ─► mute (rampa) ─┬─► destino A │ B │ M  (só um ligado)
 AUDIO IN ────┤                                                     ├─► CUE (pré-fader) ─► mixer.cueBus
 MIC ─────────┘                                                     └─► AUX 1–4 (pós-fader) ─► plugin.units[i].input
                                    ▲
                             clock.ts (SYNC A | B | INT)
```

Arquivos novos propostos:

| Arquivo | O que faz |
|---|---|
| `src/engine/clock.ts` | Relógio musical: BPM, posição em beats e compassos, PLAY/STOP, fonte A, B ou INT |
| `src/engine/scheduler.ts` | Agendador com lookahead, usado por bateria, MIDI e looper |
| `src/engine/livestrip.ts` | Nível, mute, CUE, A/B/M e AUX de cada módulo |
| `src/engine/drums.ts` | Sequenciador de 16/32/64 steps, kits e vozes |
| `src/engine/instrument.ts` | Instrumentos, vozes, ADSR e patterns MIDI |
| `src/engine/smf.ts` | Ler e gravar arquivo `.mid` |
| `src/engine/audioin.ts` | Entrada, filtros e slots de insert |
| `src/engine/looper.ts` | Looper em AudioWorklet |
| `src/engine/livesession.ts` | Salvar e abrir a sessão |

**Não criamos:** um segundo mixer, um segundo sistema de efeitos, um segundo CUE ou um segundo relógio de áudio.

---

## 3. O que reaproveitar

- **Barramentos:** `masterGain` (M), `cueBus` (CUE), `plugin.units[i].input` (AUX), a cadeia do deck (A/B).
- **AUX e seus efeitos:** Dub echo, Spring, Plate, Reverb, Delay, Sweep, Flanger e Phaser, com `guardEcho` e `echoguard` contra realimentação descontrolada.
- **Sampler:** armazenamento em IndexedDB, `decodeAudioData`, nivelamento de pico, corte com borda sem clique (`EDGE`). Os kits de bateria podem usar o mesmo armazenamento, e um loop gravado vira pad do Sampler.
- **`soundsystem.ts`** (sons de fábrica): ponto de partida para kits.
- **`midi.ts`:** acesso aos dispositivos, nomes e MIDI Learn.
- **`mic.ts`:** escolha de entrada e o padrão de `getUserMedia` com o processamento do Chromium desligado.
- **`Knob`, `Meter`, `DubSoundMenu`, estilo `.dp-panel`, tokens `--sel-*`:** a interface reaproveita os componentes atuais.
- **PANIC:** o mesmo fluxo, com quatro chamadas novas.

---

## 4. Master Clock compartilhado

**Estado:** `source: 'A' | 'B' | 'INT'`, `bpm`, `playing`, e uma âncora `{ ctxTime, beat }` que liga o tempo do `AudioContext` à posição musical.

- **INT:** a âncora é fixa. `beat(t) = âncora.beat + (t − âncora.ctxTime) · bpm / 60`. Trocar o BPM cria uma âncora nova no instante da troca, então nada pula.
- **A/B:** a cada ciclo do agendador (cerca de 25 ms), o relógio lê o deck:
  - posição ouvida (`heardPosition()`), `bpm × rate`, `anchor` e `barAt`;
  - calcula a fase no `ctx.currentTime`;
  - corrige a âncora aos poucos se a diferença for pequena (menos de 5 ms), para não haver jitter;
  - se a diferença for grande (seek, troca de grid, hot cue, scratch), salta no próximo step, sem tocar notas duplicadas.
- **Deck pausado ou sem grid, com SYNC em A/B:** o relógio continua sozinho no último BPM (freewheel), e a interface mostra isso. Ver a decisão D6.
- **Deck do YouTube:** a posição vem da API do player e é menos precisa. O SYNC funciona, mas com tolerância maior. Decks de arquivo são precisos, porque a posição já é calculada pelo relógio de áudio.
- **Na outra direção:** com SYNC em INT, os decks podem seguir o relógio pelo botão SYNC atual, com uma opção "LIVE" como mestre. Isso é para depois.
- **Uma só referência:** `beatSeconds()` do `plugin.ts` e os tempos da Dub Box passam a perguntar ao `clock` quando o LIVE estiver tocando. Assim todo eco fica no mesmo tempo.

---

## 5. Drum machine com timing preciso

- **Agendador com lookahead:** um `setInterval` de 25 ms agenda tudo o que cai nos próximos ~100 ms com `source.start(when)`. O momento de cada som é exato na amostra, porque quem decide é o relógio de áudio, não o timer da interface. Trocar de página não afeta nada: o agendador não depende do React.
- **Voz:** `AudioBufferSourceNode` ─► ganho (velocity e accent) ─► faixa do instrumento (volume, pan, filtro, drive, sends de AUX individuais) ─► barramento DRUMS ─► LiveStrip.
- **Swing:** atrasa os 16 avos pares em `swing × duração do step`. O nudge por step é um deslocamento em milissegundos.
- **Choke:** o open hat é cortado pelo closed hat, com rampa de 5 ms.
- **Samples:** são decodificados ao carregar o kit, nunca na hora de tocar. As vozes que terminam se desligam sozinhas (`onended`).
- **Patterns A–D:** a troca fica na fila e acontece no próximo compasso (ou no fim do pattern; ver D7).
- **REC em tempo real:** pads na tela, teclado ou pads MIDI. A batida é quantizada para o step mais próximo, usando o `timeStamp` do evento convertido para o tempo do áudio.
- **Polifonia:** limite de cerca de 32 vozes de bateria. A mais antiga é cortada com uma rampa curta.

---

## 6. MIDI Input, arquivo MIDI e Piano Roll

**Entrada MIDI:**
- O `midi.ts` já abre os dispositivos. Falta um modo "instrumento": um dispositivo e um canal escolhidos no INSTRUMENT mandam Note On/Off, velocity, sustain (CC64), pitch bend e mod wheel (CC1) para o instrumento ativo, e não para as ações do mixer.
- **Conflito a resolver:** os pads de uma controladora de DJ também mandam notas. Regra proposta: um dispositivo (ou um canal) marcado como INSTRUMENT não aciona mapeamentos. Ver a decisão D9.
- **Sem notas presas:**
  - um mapa de notas ligadas por canal;
  - "all notes off" ao trocar de instrumento, desconectar o dispositivo, apertar PANIC ou fechar o pattern;
  - o sustain segura os Note Off e solta todos ao soltar o pedal.
- **Latência:** a nota é tocada já, no `currentTime`. Na gravação, o horário usado é o `timeStamp` do evento convertido para o tempo do áudio.

**Arquivo MIDI (.mid):**
- Um parser pequeno próprio (`smf.ts`, cerca de 200 linhas: formatos 0 e 1, divisão PPQ, tempo, running status) ou a dependência `@tonejs/midi` (MIT). Recomendo o parser próprio: o projeto evita dependências e o formato é simples.
- **Várias tracks e canais:** ao importar, uma lista mostra cada track e canal com o número de notas, e o usuário escolhe qual vai para qual instrumento.
- **Exportar:** grava um SMF formato 1 com uma track por instrumento.

**Piano Roll:**
- Componente React desenhado em `<canvas>` (não em DOM, para ficar leve). Notas guardadas como `{ beat, length, pitch, velocity }`, em beats, para que mudar o BPM não mexa em nada.
- Quantize, transpose, oitava, snap, zoom e seleção múltipla são operações sobre essa lista.
- Loop de 1, 2, 4, 8 ou 16 compassos.

---

## 7. Tecnologia dos instrumentos virtuais

| Instrumento | Como | Sem dependência? |
|---|---|---|
| Sub Bass, Synth Bass, Synth Lead | Subtrativo: osciladores, filtro com envelope e ADSR, tudo com nós nativos do Web Audio | Sim |
| Reggae Organ | Aditivo tipo drawbar (9 senoides), percussão, vibrato e chorus; o "bubble" do reggae fica natural | Sim |
| Clavinet | Pulso com filtro e envelope curto, mais um ruído de ataque | Sim |
| Electric Piano | FM simples de 2 operadores (estilo Rhodes/DX) | Sim |
| Piano, Electric Bass | Precisa de samples (multisample, 1 a 3 por oitava), tocados pelo mesmo motor de vozes do sampler | Sim (os samples pesam de 5 a 30 MB) |

- **Alternativa** para muitos timbres prontos: tocar SoundFont `.sf2` via WASM (FluidSynth, por exemplo `js-synthesizer`). Isso traz qualidade de banco General MIDI, mas pesa mais e o som é genérico. Fica como opção posterior.
- **Recomendação:** começar com o motor de síntese próprio (bass, organ e lead cobrem o riddim) e depois um motor de multisample para o piano.
- **Vários instrumentos ao mesmo tempo** (baixo em loop, órgão em acordes, piano ao vivo): cada instrumento é uma "track" interna do INSTRUMENT, com pattern, voz e volume próprios. Todos somam no barramento INSTRUMENT.

---

## 8. AUDIO IN e Looper com baixa latência

**Entrada:**
- `getUserMedia({ deviceId, channelCount, echoCancellation: false, noiseSuppression: false, autoGainControl: false })` ─► `MediaStreamSource` ─► `ChannelSplitter` para escolher a entrada física (1, 2 ou 1+2 em estéreo).
- **Limite:** o Chromium no Mac costuma entregar no máximo 2 canais por dispositivo. As entradas 3 a 8 de uma interface maior podem não aparecer. Isso precisa ser testado na interface real.
- Gain digital, polaridade, HPF/LPF e EQ são nós nativos. O meter usa o mesmo padrão do deck (`AnalyserNode`).
- O MIC e o AUDIO IN podem usar o mesmo dispositivo: por exemplo, o microfone na entrada 1 e a guitarra na entrada 2.

**Latência:**
- **Saída:** `ctx.baseLatency + ctx.outputLatency` dá entre 5 e 15 ms em `interactive` a 48 kHz.
- **Entrada:** mais 5 a 15 ms.
- **Ida e volta:** em torno de 20 a 35 ms. Serve para baixo e teclado. Para guitarra é aceitável, mas um guitarrista sente a diferença.
- **Recomendação:** o botão MONITOR liga e desliga o retorno pelo app. Com ele desligado, o músico ouve direto pela interface (monitor direto) e o app só processa e grava.
- **Calibração:** uma tela com "ping" em loopback (cabo da saída para a entrada) mede a latência real e grava o valor. O looper usa esse valor para alinhar as gravações.

**Looper:**
- Um `AudioWorkletProcessor` com buffer já alocado para o máximo (16 compassos a 60 BPM, cerca de 64 s estéreo, mais ou menos 25 MB). Nada é alocado durante a gravação.
- REC, PLAY e OVERDUB começam e terminam em fronteira de compasso. O relógio manda para o worklet o número exato do frame de início, e a gravação desconta a latência medida.
- UNDO guarda a camada anterior (uma cópia). CLEAR zera o buffer.
- **Ponto de captura** (pré ou pós inserts): é uma opção do looper, com padrão pré. Ver D11.
- **Salvar no Sampler:** o buffer é convertido em WAV e vira um pad, usando o mesmo armazenamento IndexedDB.

---

## 9. Seus próprios processadores (Arcade Arena Labs)

| Caminho | Como | Prós | Contras |
|---|---|---|---|
| **DSP em WASM (recomendado)** | Compilar o núcleo C++ do DSP com Emscripten; um `AudioWorkletProcessor` chama `process()` a cada bloco de 128 amostras | Roda dentro do grafo atual, sem latência extra além do próprio algoritmo, multiplataforma (Mac, Windows) | Exige que o DSP esteja separado do wrapper JUCE/VST e da GUI; a interface do plugin é refeita em React |
| DSP portado para Web Audio | Reescrever o algoritmo com nós nativos | Simples para EQ, filtro e compressor | Não serve para algoritmos próprios mais complexos |

- **Pré-requisito:** é preciso olhar o código dos plugins para ver se o DSP depende de JUCE (`juce::dsp`) ou se é C++ puro.
  - Se for `juce::dsp`, compila para WASM, mas é mais trabalhoso.
  - Se for C++ puro, compila de forma direta.
- **Na tela:** cada insert é um slot da "pedalboard" do AUDIO IN, com bypass, ordem, adicionar e remover. A tecla abre o pop-up de edição. A mesma cadeia de slots pode ir depois para o MIC e para o master.

---

## 10. Hospedagem de VST3/AU: o que é possível de verdade

**O navegador não carrega binários VST3 ou AU.** Dentro do Electron, as opções são:

1. **Addon nativo (N-API) com JUCE hospedando os plugins:**
   - o áudio teria que sair do Web Audio para o processo nativo e voltar, com buffers intermediários que somam de 10 a 20 ms;
   - as janelas dos plugins são nativas (NSView), e encaixá-las no Electron é frágil;
   - um plugin que trava derruba o processo; mitigar isso exige rodar o host num processo separado.
   - Muito trabalho, e com risco.
2. **Levar o motor de áudio inteiro para nativo (JUCE)** e deixar o Electron só com a interface: é a reescrita completa que a proposta pede para evitar.

**Recomendação:** não hospedar plugins de terceiros agora. Usar WASM para os seus processadores (§9). Reavaliar a hospedagem só se o produto exigir; nesse caso, o caminho seria um host JUCE em processo separado, num projeto à parte.

---

## 11. Roteamento A / B / M

Cada LiveStrip tem três ganhos de saída (A, B e M), e só um fica em 1. Trocar de destino é um crossfade de 20 ms entre os dois ganhos, sem clique e sem dobrar o sinal.

- **M:** vai para `mixer.masterGain`, como o Sampler. Passa pelo isolador (KILL), pelo duck do MIC, pelo compressor e pelo limiter, e não depende do crossfader nem dos faders dos decks.
- **A/B:** precisa de um nó de entrada novo em `Deck`, o `liveIn`. Há três pontos possíveis (decisão D2):

| Ponto de entrada | O que a fonte recebe do deck |
|---|---|
| (a) antes do EQ, depois da separação de stems | EQ, filtro, DUB/FX do deck, THROW, fader, crossfader e headphone do deck |
| (b) antes do `vol` | Fader do canal e crossfader |
| (c) antes do `xfade` | Só o crossfader |

- **Recomendo (a):** o riddim criado ao vivo passa a ser "a música do deck A", e o DJ pode cortar o grave, filtrar e jogar no DUB do deck como faz com uma faixa. Ele entra depois da separação de stems, para não passar pelo worklet de stems nem dobrar nos AUX do deck.
- **Funciona sem música carregada:** os nós do deck existem sempre. Só falta garantir que `applyOutput()` não silencie um deck vazio (hoje não silencia).
- **Feedback:** nenhum módulo lê do master, então não há laço possível. O looper grava da fonte, nunca do master.
- **Cores:** A vermelho, B azul, M branco quente.

**Interação com o MIC (decisão D3):**
- Hoje a voz entra em `mic.join`, depois do duck, e a música passa pelo duck.
- Se o MIC for para A ou B, a voz passa pelo duck, que é disparado pela própria voz: ela se abaixaria sozinha.
- **Proposta:** com o MIC em A ou B, o duck fica desligado e mostra "DUCK: needs M". Outra opção é o duck agir só nos barramentos dos decks, e não no master.
- O TALK continua sendo o portão da voz em qualquer destino.

---

## 12. AUX e CUE

- **AUX:** cada LiveStrip (e cada instrumento de bateria e cada instrumento do INSTRUMENT) tem 4 sends que entram no mesmo `plugin.units[i].input` dos decks. É o mesmo efeito e o mesmo retorno, sem duplicar nada.
  - Os sends são pós-fader, como nos decks.
  - Decisão D5: se o módulo for para A/B, o send também acompanha o fader do deck e o crossfader (como o `auxPost` do deck), ou só o volume do módulo?
- **AUX RETURNS:** voltam por `fxReturn` ─► `masterGain`. Por isso não seguem o crossfader. Isso já vale hoje para os decks: um eco de um deck que saiu pelo crossfader continua soando, e é o comportamento de dub esperado. Recomendo manter.
- **CUE:** um send pré-fader de cada LiveStrip para `mixer.cueBus`, ligado pela tecla CUE do módulo. É o mesmo mecanismo do deck e do Sampler; os fones continuam com VOL e MIX.

---

## 13. Estabilidade com tudo ligado

- **Regras de tempo real:**
  - nenhuma decodificação de arquivo ou criação de buffer grande durante a execução;
  - vozes com limite de polifonia;
  - nós desligados ao terminar;
  - mudanças de ganho sempre com `setTargetAtTime` ou rampa.
- **Carga:** a separação de stems (worklet), as convoluções dos reverbs AUX e o Dub Box já pesam. A meta é medir a carga do render com tudo ligado (2 decks com stems, 4 AUX, bateria, 3 instrumentos, AUDIO IN e looper) e definir um limite de vozes.
- **PANIC** ganha:
  - `drums.panic()`: para as vozes e mantém o pattern;
  - `instrument.allNotesOff()`, que solta também o sustain;
  - `looper.stop()`, que não apaga a gravação;
  - `audioin.mute()`, com rampa;
  - o corte em todos os sends de AUX dos módulos novos.
- **Realimentação de dub que continua depois de PANIC:** o `echoguard` já existe, mas os sends novos precisam passar pelo mesmo corte. Teste obrigatório: auto-oscilação no Dub echo alimentada pelo AUDIO IN, depois PANIC, deve dar silêncio em menos de 100 ms.
- **Isolamento de falhas:** um engine que dá erro desliga sozinho, a LiveStrip fica muda e aparece um aviso. O resto continua tocando.

---

## 14. LIVE SESSION (salvar e abrir)

- **Formato:** um JSON versionado com:
  - relógio (fonte, BPM);
  - kits (referências a samples);
  - patterns de bateria;
  - instrumentos com presets e notas (em beats);
  - configuração de entrada e cadeia de inserts;
  - sends, destinos A/B/M, volumes e configuração do MIC;
  - links entre patterns.
- **Áudio** (samples importados, loops gravados): fica no IndexedDB, como os pads do Sampler hoje, referenciado por hash.
  - **Exportar sessão** gera um pacote `.riddimx` (zip com o JSON e os WAVs) para levar a outro computador.
- **Autosave:** a cada mudança, com espera de 2 s, num slot "Last session". Após uma falha, o app oferece reabrir.
- **Templates:** são sessões marcadas como modelo (por exemplo, "Roots 70 BPM", "Steppers").
- Isso não é uma sessão de DAW: não guarda linha do tempo nem multipista.

---

## 15. Limites da arquitetura atual

1. **Sem VST3/AU** (§10).
2. **Entradas multicanal:** na prática, até 2 canais por dispositivo no Chromium.
3. **Latência de monitoração:** em torno de 20 a 35 ms de ida e volta, sem controle do buffer da placa. O Chromium escolhe o tamanho pelo `latencyHint`.
4. **Sample rate:** é o do sistema, e não dá para forçar o da interface. Se ele mudar, o PANIC reabre a placa.
5. **SYNC com deck do YouTube** é menos preciso que com arquivo.
6. **Espaço na tela:** 460–483 × 284 px por página (ver D4).
7. **Um único `AudioContext`:** é bom para a sincronia, mas tudo divide a mesma thread de áudio, então a carga precisa de orçamento.

---

## 16. Decisões

**Decididas em 2026-12-07:** valem as recomendações da última coluna. A aba se chama **JAM** (subabas MIX · DRUMS · INSTRUMENT · AUDIO IN).

| # | Decisão | Opções | Decidido |
|---|---|---|---|
| D1 | Nome da aba (LIVE já é o GO LIVE) | LIVE, JAM, PLAY, STUDIO, BUILD | **JAM**. Evita confusão com "LIVE · SERVER" e com o painel LIVE |
| D2 | Onde a fonte entra no deck A/B | (a) antes do EQ, (b) no fader, (c) só crossfader | (a) |
| D3 | MIC em A/B e o duck | Desligar o duck; duck só nos decks | Desligar o duck e mostrar "needs M" |
| D4 | Piano roll em 460×284 | Compacto no centro; expandir para o painel de baixo (área da biblioteca, cerca de 1440×380); pop-up | Compacto no centro mais **EXPAND** abrindo uma aba "PIANO ROLL" no painel de baixo, que já existe (não muda a proporção da janela) |
| D5 | Send AUX de módulo em A/B segue o fader do deck? | Segue (como o deck); não segue | Segue |
| D6 | SYNC A/B com o deck parado | Freewheel no último BPM; parar o LIVE | Freewheel |
| D7 | Troca de pattern | Próximo compasso; fim do pattern | Fim do pattern, com opção de compasso |
| D8 | Instrumentos de sample (piano, baixo elétrico) | Multisample próprio; SoundFont WASM | Multisample próprio, numa segunda fase |
| D9 | Notas MIDI de controladora de DJ vs instrumento | Dispositivo marcado como INSTRUMENT; por canal | Por dispositivo, com canal opcional |
| D10 | VST3/AU de terceiros | Agora; nunca; projeto separado | Não agora |
| D11 | Looper grava antes ou depois dos inserts | Pré; pós; escolha | Escolha, com padrão pré |
| D12 | Modo Simple mostra a aba nova? | Sim; só Pro | Só Pro no início |
| D13 | Onde ficam as teclas do transporte (PLAY, STOP, BPM, SYNC) | Repetidas em cada subaba; uma faixa fixa | Uma faixa fixa no topo da aba, igual em todas as subabas |

---

## 17. Proposta de implementação e validação

Fases pequenas, cada uma num PR (conforme o `CLAUDE.md`). Cada fase toca e é testável sozinha.

| Fase | Entrega | Como validar |
|---|---|---|
| 0 | `clock.ts` e `scheduler.ts`, mais um metrônomo de teste | O clique gravado contra o deck A em SYNC não desvia em 10 minutos (diferença de fase menor que 1 ms); seek e troca de BPM sem notas duplicadas |
| 1 | `livestrip.ts` e o `liveIn` no deck; aba JAM/MIX com os 4 módulos (MIC real, os outros com um tom de teste) | Trocar A/B/M sem clique (gravar e olhar a forma de onda); CUE só nos fones; crossfader age em A/B e não em M; PANIC silencia tudo |
| 2 | DRUMS: sequenciador de 16 steps, 8 vozes, kit de fábrica, patterns A–D, swing, REC pelos pads | Beat de 4 compassos sobre o deck B em SYNC durante 10 minutos; trocar de página não muda o tempo |
| 3 | INSTRUMENT: synth bass e organ, entrada MIDI, piano roll compacto, REC, overdub, loop | Teste de nota presa (desligar o teclado com nota apertada; PANIC); latência tecla-som medida |
| 4 | Importar e exportar `.mid`, EXPAND para o painel de baixo | Abrir um `.mid` de várias tracks de reggae e exportar de novo: as notas batem |
| 5 | AUDIO IN: entrada, filtros, monitor, calibração de latência | Guitarra real: latência medida no loopback; sem chiado com MONITOR desligado |
| 6 | Looper (worklet), salvar no Sampler | Loop de 4 compassos por 10 minutos sem desvio contra a bateria; overdub e undo |
| 7 | LIVE SESSION: salvar, abrir, autosave, exportar | Fechar o app no meio e reabrir com a sessão igual |
| 8 | Primeiro processador próprio em WASM no slot de insert | Comparar a saída com o plugin nativo (mesmo arquivo, diferença menor que -90 dB) |

**Teste integrado ao fim de cada fase:**
- 2 decks com stems, 4 AUX ligados, mais tudo o que já existir do JAM, durante 30 minutos;
- sem dropouts e sem desvio;
- PANIC funcionando;
- páginas cabendo em 1440×900 e 1280×800 sem scroll.

---

## 18. Proposta visual (resumo; os mockups vão à parte)

- **Área de trabalho:** 460–483 × 284 px.
  - Linha das subabas, igual ao `.cp-seg` atual: 22 px.
  - Faixa de transporte comum a todas as subabas (PLAY · STOP · REC · BPM · SYNC A|B|INT · contador de compasso): 26 px.
  - Sobram cerca de **460 × 226 px** para o conteúdo.
- **MIX:** 4 linhas de módulo, cada uma com cerca de 48 px. Em cada linha:
  - o nome é a tecla ON/OFF;
  - fader horizontal de nível com meter fino embaixo;
  - CUE com o ícone de fone;
  - segmento A/B/M;
  - ⚙ para abrir a página de edição.
- **DRUMS:** grade de 8 linhas × 16 steps.
  - Cerca de 22 px por step, agrupados de 4 em 4 com espaço entre os grupos.
  - Rótulo à esquerda (KICK, SNR…) com mute.
  - Linha de patterns A B C D com SWING e KIT; ⚙ abre o Drum Engine.
  - O step tocando aparece como um contorno dourado discreto, não como uma luz forte.
- **INSTRUMENT:**
  - Lista estreita de instrumentos à esquerda (cerca de 90 px): BASS, ORGAN, KEYS… com o ativo em dourado.
  - Piano roll compacto ocupando o resto, cerca de 370 × 190 px (75%).
  - Embaixo: LOOP 1/2/4/8/16, QUANT, OCT ±, EXPAND, ⚙.
- **AUDIO IN:**
  - Coluna da entrada: dispositivo, entrada, GAIN, meter, MONITOR, HPF/LPF.
  - Pedalboard com 4 slots de insert (nome mais BYP, ⚙ abre o pop-up).
  - Faixa do LOOPER com waveform real, compassos e REC · PLAY · OVR · UNDO · CLR.

Mockups: `docs/mockups/jam-mockups.html` (abrir em `http://127.0.0.1:5174/docs/mockups/jam-mockups.html` com o dev server) e a captura `docs/mockups/jam-mockups.png`.
