# Plugins de terceiros na RiddimX: caminho e custo (análise de 2026-12-04)

**Em espera desde 2026-12-05, a pedido do Henrique.** Estudo, nada implementado. Prazos e latências são estimativas, não medições.

## O problema

Todo o áudio da RiddimX é Web Audio. Um plugin VST3 ou Audio Unit é código nativo: precisa de um **programa hospedeiro** fora do Web Audio, e o som precisa ir até ele e voltar.

## O que o Henrique quer

Colocar plugins **VST3 da Waves e da Soundtoys no slot de efeito do mixer**.

## Escopo recomendado

Primeiro **nos slots dos 4 AUX**: na lista de efeitos de cada AUX entram os plugins instalados, com um botão OPEN para a janela original. RETURN, BYP, PANIC e os envios continuam iguais, e o limite de eco (`echoguard.ts`) vale também no retorno do plugin. **Insert no deck ou no master** (saturador, compressor, limiter) é um segundo passo: a música inteira passa pelo auxiliar, então ele precisa de bypass automático se cair, e o fone precisa receber o mesmo atraso (estimativa: mais 2 a 3 semanas). Instrumentos MIDI ficam fora.

## No Mac do Henrique (conferido em 2026-12-04)

- Apple Silicon; `/Library/Audio/Plug-Ins/VST3` com Soundtoys (EchoBoy, LittlePlate, PrimalTap, Crystallizer, Decapitator e outros) e `WaveShell1-VST3 17.1.vst3`; os testados com `lipo` (EchoBoy, Decapitator, WaveShell) têm arm64.
- Waves Central e iLok License Manager instalados.
- **Waves é o maior risco:** os plugins vêm todos dentro do WaveShell, a Waves só dá suporte aos hosts da lista dela, e há relatos em fórum de hosts feitos em JUCE que não conseguem lê-lo. A prova começa por ele.
- Soundtoys usa iLok; nada foi carregado ainda.

## Dois caminhos

| | A. Hospedeiro próprio (recomendado) | B. Loop externo |
|---|---|---|
| Como é | Programa auxiliar nativo, que a RiddimX abre e controla | O AUX sai por um dispositivo virtual (ex.: BlackHole) para o host que o DJ já usa, e volta por uma entrada |
| Para o DJ | Escolhe o plugin dentro do AUX | Instala e configura dois programas |
| Se o plugin travar | Cai o auxiliar; a música continua | Cai o host externo; a música continua |
| Latência a mais no retorno | cerca de 10 a 20 ms | maior, depende da configuração |
| Trabalho | 5 a 7 semanas (Mac, usável) | 1 a 2 semanas |

Descartado: carregar o plugin dentro do processo da interface. É o de menor latência, mas um plugin com defeito derruba a música, e exige desligar o isolamento da janela, que também abre páginas da web (`webviewTag`).

## Como seria o A

```
AUX (Web Audio) → AudioWorklet → transporte → auxiliar nativo (plugin) → volta → retorno do AUX
```

- Auxiliar em **JUCE** (C++): já traz varredura de plugins, VST3 e AU, janela do plugin e salvar estado.
- Transporte: na prova, uma ligação local (WebSocket); se a latência ou as falhas não servirem, memória compartilhada.
- A janela do plugin abre solta, por cima do app, não dentro da página.
- O app envia o BPM para o plugin e guarda o estado dele junto com o AUX.

## Fases (uma pessoa, com o Claude)

| Fase | Entrega | Prazo |
|---|---|---|
| 0. Prova | Um plugin em um AUX; medir ida e volta e falhas. Decide se segue | 1 semana |
| 1. Mac usável | 4 AUX, varrer e escolher, janela do plugin, salvar, BYP/PANIC, travou não derruba | 4 a 6 semanas |
| 2. Robustez | Lista de plugins que travam, presets, knobs no MIDI e no telefone, Mac Intel | 3 a 4 semanas |
| 3. Windows | O mesmo auxiliar no Windows | 3 a 5 semanas |

Para passar da fase 0: menos de 20 ms a mais no retorno e 30 minutos sem falha de áudio, com um reverb e um delay, nos Macs do Henrique e do Rafael.

## Quanto custa

| Item | Valor |
|---|---|
| VST3 SDK | grátis (licença MIT desde a versão 3.8) |
| Audio Unit | grátis, é do macOS |
| JUCE Starter | grátis até US$ 20 mil de receita em 12 meses |
| JUCE Indie | US$ 40 por pessoa por mês, ou US$ 800 perpétua, até US$ 300 mil |
| JUCE Pro | US$ 175 por mês, ou US$ 3.500 perpétua, sem limite |
| JUCE sob AGPL | grátis, mas o código do app precisa ser aberto |
| Apple Developer | US$ 99 por ano (para distribuir assinado e notarizado) |
| Sem JUCE, direto no SDK do VST3 | sem licença paga, mais 3 a 5 semanas de trabalho |

- Para começar: **US$ 0** em licença. Com duas pessoas na Indie perpétua: US$ 1.600.
- Antes de vender, ler na licença da JUCE como a receita é contada.
- Se contratar alguém de áudio em C++ (suposição minha, sem cotação: US$ 50 a 100 por hora): fases 0 e 1, 200 a 280 horas, **US$ 10 mil a 28 mil**.

## Assinatura no Mac

Hoje o app é assinado sem certificado ("ad-hoc") e sem Hardened Runtime. Quando for notarizado, o auxiliar precisa do entitlement `com.apple.security.cs.disable-library-validation` para carregar plugins assinados por outros.

## Riscos

- Plugin com look-ahead soma latência; avisar o valor na tela.
- Plugin e auxiliar precisam ser da mesma arquitetura (Apple Silicon ou Intel).
- Proteção contra cópia (iLok e afins): testar com os plugins que vocês usam.
- Cada plugin se comporta de um jeito; a fase 2 existe por isso.

## Falta decidir

1. Além dos AUX, querem insert no deck ou no master.
2. A RiddimX vai ser vendida ou ter o código aberto (muda a licença da JUCE).

## Fontes

- [Steinberg: VST 3 sob licença MIT](https://www.soundonsound.com/news/steinberg-adopt-mit-license-vst3) e [licença no portal do desenvolvedor](https://steinbergmedia.github.io/vst3_dev_portal/pages/VST+3+Licensing/VST3+License)
- [JUCE: planos](https://juce.com/get-juce/) e [EULA](https://juce.com/legal/juce-8-licence/) (conferir preços na hora da compra)
- [Apple: Hardened Runtime](https://developer.apple.com/documentation/security/hardened-runtime)
- [Waves: WaveShell e pastas VST3](https://waves.com/support/how-to-use-waves-plugins-when-using-custom-vst-folder) e [fórum JUCE sobre ler o WaveShell](https://forum.juce.com/t/waveshell-fails-to-scan-in-audiopluginhost-on-windows/47772) (relato antigo, no Windows)
