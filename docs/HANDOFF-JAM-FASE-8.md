# JAM: estado das fases e handoff da Fase 8

Data: 2026-12-07. Branch: `release-0.7.6`. Plano completo e decisões D1–D13 em `docs/LIVE-AVALIACAO.md` (§17 tem a tabela de fases).

## Estado

As fases 0 a 7 estão prontas nesta branch. **Falta só a Fase 8.**

| Fase | Entrega | Arquivos principais |
|---|---|---|
| 0 | Relógio musical e agendador (look-ahead de 0,12 s, tick de 25 ms) | `src/engine/clock.ts`, `scheduler.ts`, `metronome.ts` |
| 1 | Faixas A/B/M dos módulos e aba JAM/MIX | `livestrip.ts`, `jam.ts`, `src/components/JamPage.tsx` |
| 2 | DRUMS: 8 vozes, 16/32/64 steps, patterns A–D, swing, REC | `drumkit.ts`, `drums.ts` |
| 3 | INSTRUMENT: bass, organ e lead, entrada MIDI, piano roll, REC/overdub | `synth.ts`, `instrument.ts`, `src/midi.ts`, `PianoRoll.tsx` |
| 4 | Importar/exportar `.mid`, aba PIANO ROLL no painel de baixo | `smf.ts`, `PianoRoll.tsx` |
| 5 | AUDIO IN: entrada, filtros, monitor, calibração, 4 slots de insert | `audioin.ts`, `inserts.ts` |
| 6 | Looper em AudioWorklet, salvar no Sampler | `looper.ts` |
| 7 | LIVE SESSION: salvar, abrir, autosave, recuperação, templates, `.riddimx` | `session.ts`, `zip.ts` |

Não testado ainda: teclado MIDI real, interface de áudio/guitarra real, testes de desvio de 10 minutos, o aviso de recuperação depois de um crash real.

## Fase 8: o que é

Rodar **um processador de áudio próprio (Arcade Arena Labs, C++)** dentro do app, como mais um tipo de insert nos slots do AUDIO IN. O caminho decidido (§9 e D10 do `LIVE-AVALIACAO.md`):

- compilar o núcleo DSP em C++ para **WebAssembly** com Emscripten;
- rodar dentro de um **AudioWorkletProcessor**, que chama o `process()` do DSP a cada bloco de 128 amostras;
- a interface do plugin é refeita em React (não se usa a GUI JUCE/VST);
- **não** hospedar VST3/AU de terceiros (fica fora do escopo).

## Fase 8: o que fazer

1. **Escolher o plugin e olhar o código.** Ver se o DSP depende de JUCE (`juce::dsp`, `AudioBuffer`) ou é C++ puro. C++ puro compila direto; com JUCE dá trabalho (isolar só as classes de DSP).
2. **Fazer uma API C mínima** em volta do DSP, para exportar no WASM:
   ```c
   void* dsp_create(float sampleRate);
   void  dsp_set(void* h, int paramId, float value);
   void  dsp_process(void* h, float* inL, float* inR, float* outL, float* outR, int frames);
   void  dsp_destroy(void* h);
   ```
3. **Compilar com Emscripten** para um `.wasm` sem dependência de DOM. Sugestão: `-O3 -s STANDALONE_WASM -s EXPORTED_FUNCTIONS=[...] -s ALLOW_MEMORY_GROWTH=0`, memória fixa (nada de alocar dentro do `process`). Guardar o `.wasm` em `public/` (como os modelos) e o fonte/script de build num lugar documentado.
4. **Worklet que carrega o WASM.** Mesmo padrão dos worklets que já existem (`looper.ts`, `stems.ts`): o código do processor vai num Blob URL com `ctx.audioWorklet.addModule`. O thread principal faz `fetch` do `.wasm` e passa os bytes (ou o `WebAssembly.Module`) pelo `processorOptions`/`port`. Dentro do worklet: instanciar, alocar os 4 buffers de 128 floats no heap do WASM uma vez só, e em cada `process()` copiar entrada, chamar `dsp_process`, copiar saída. Parâmetros chegam pelo `port` (ou `AudioParam`).
5. **Ligar como novo tipo de insert** em `src/engine/inserts.ts`:
   - acrescentar o kind (ex.: `'aal-xxx'`) em `InsertKind` e uma entrada em `INSERTS` com label, hint e até 3 `params` (min/max/step/unit/default);
   - em `makeInsert(ctx, kind, params)`, devolver `{ input, output, set, dispose }` com o `AudioWorkletNode` no meio. O slot em `audioin.ts` já cuida de bypass (dry/wet), troca de tipo, PANIC (reconstrói os slots) e de salvar na sessão; não precisa mexer lá.
   - `makeInsert` hoje é síncrono; como o worklet carrega de forma assíncrona, deixar o nó passar o som direto (dry) até o módulo estar pronto, ou criar um carregamento antecipado ao abrir o AUDIO IN.
6. **Interface.** O `InsertSlot` do `JamPage.tsx` já desenha os 3 parâmetros de qualquer insert. Uma interface própria (pop-up de edição) é opcional nesta fase.
7. **Validar** (critério do §17): passar o mesmo arquivo de áudio pelo plugin nativo e pelo WASM, com os mesmos parâmetros, e comparar a saída amostra a amostra. **Diferença menor que -90 dB.** Dá para fazer com um `OfflineAudioContext` no console do app.
8. **Teste integrado:** 2 decks com stems, 4 AUX e tudo do JAM ligado por 30 minutos, sem dropout; PANIC funcionando; página cabendo em 1440×900 e 1280×800 sem scroll.

## Cuidados

- Nada de alocação, `console.log` ou mensagens no `port` a cada bloco dentro do `process()`: causa dropout.
- Sample rate vem do `ctx` (`sampleRate` global dentro do worklet); o DSP deve aceitar 44,1 e 48 kHz.
- Latência própria do algoritmo (lookahead), se houver, precisa ser informada; o looper compensa latência pela calibração do AUDIO IN.
- Regras do `CLAUDE.md`: avisar antes de mexer em `src/styles.css`; texto da interface em inglês; não mudar `"version"` nem `release-notes.md` na branch.
