# Audio In: mapa antes do mockup (17/12)

Ainda não é o desenho. É a lista do que existe, do que falta decidir e de como agrupar. Quando você responder as perguntas, faço o mockup.

## O que existe hoje (aba AUDIO IN do JAM)

| Bloco | Controles |
| --- | --- |
| Entrada | INPUT (liga/desliga), lista de dispositivo, canal 1 / 2 / 1+2, Ø (polaridade) |
| Nível | GAIN (dB), medidor de entrada, HPF, LPF |
| Monitor | MONITOR, CALIBRATE, texto "Latency not measured" |
| Efeitos | 4 slots em série (COMP, DRIVE, CHORUS, DELAY, SPRING...), cada um com seletor, BYP e 2–3 parâmetros |
| Looper | REC, OVR, ▶, UNDO, CLR, 1 / 2 / 4 / 8 / 16 (compassos), PRE, SAVE, onda |
| Fora desta aba | Para onde o sinal vai (AUX 1–4, A / B / M) fica no mixer, não aqui |

## O que incomoda hoje (a ver)

- Tudo tem o mesmo peso: o que se mexe no show (INPUT, MONITOR, looper) está misturado com o que se ajusta uma vez (dispositivo, canal, Ø, HPF, LPF, CALIBRATE).
- Os campos de número (GAIN, HPF, LPF, parâmetros) parecem caixas apertadas, sem botão nem barra.
- Os 4 slots mostram "No effect" ocupando o espaço e os parâmetros são só números.
- O nível de entrada é uma faixa sem escala nem pico.
- O looper está colado embaixo, sem relação visual com a entrada que ele grava.

## Perguntas para decidir antes do mockup

1. **Para quê** você usa o Audio In: voz, guitarra/baixo, teclado, caixa de ritmo, ou tudo? Isso decide se são 2 canais independentes ou uma entrada só.
2. **No show** o que precisa estar à mão sem pensar? Minha suposição: INPUT, MONITOR, GAIN com medidor, BYP de cada efeito e o looper.
3. **Ajuste de uma vez** (dispositivo, canal, Ø, HPF, LPF, CALIBRATE) pode ficar recolhido num bloco "SETUP"?
4. **Efeitos:** continuam 4 slots em série ou queremos cadeia com ordem arrastável? Botões em vez de números (knobs como na bateria)?
5. **Looper:** continua gravando só a entrada, ou também o que sai dos efeitos (PRE)? Quantos loops ao mesmo tempo?
6. **Medidor:** pico e clip? Escala em dB?
7. O Audio In deve ter **canal de áudio próprio no mixer** (nível e AUX), ou só essa aba?

## Proposta de agrupamento (para o mockup)

1. Faixa de cima: **INPUT + dispositivo + MONITOR**, e o medidor grande com GAIN.
2. Meio: **cadeia de efeitos** como 4 cartões iguais (seletor, BYP, knobs), na ordem do sinal, com seta entre eles.
3. Baixo: **looper** com onda grande e os controles ao lado dela.
4. **SETUP** recolhido: canal, Ø, HPF, LPF, CALIBRATE e a latência.

## Mockup (17/12): `audioin-mock-centro-*.jpg` e `audioin-mock-baixo-*.jpg`

Desenhado sobre o app rodando, com os tokens do app (teclas de 6px, neutro com dourado discreto, labels de 9px ou mais). Nada de código ainda.

- **Centro (performance)**: coluna da esquerda com INPUT, GAIN (knob) + medidor, MONITOR e SETUP recolhido; à direita os 4 efeitos em 2×2 (nome ▾, BYP, 3 knobs); embaixo o looper (REC, OVR, ▶, UNDO, CLR, "4 BARS ▾", POST) e a onda. Cabe nos 450×222 px do centro a 1280×800.
- **Baixo (placa completa)**: o AUDIO IN vira mais uma tecla ao lado de DRUMS | BASS | ORGAN | LEAD no JAM de baixo. INPUT com dispositivo, canal 1 / 2 / 1+2, Ø, GAIN, HPF e LPF como knobs, MONITOR e CALIBRATE; 4 cartões de efeito na ordem do sinal com os valores escritos; looper com a onda grande; medidor IN / OUT com escala em dB.
- Ainda não decidido: looper com A/B/C/D (função nova), quais efeitos novos (EQ, SPACE) e se o centro mantém uma versão compacta quando o de baixo existe.

### Mockup 2 (17/12): `audioin-mock2-*.jpg`

O primeiro ficou feio porque eu desenhei controles à parte. O segundo usa os componentes do app: o knob da bateria (anel de pontos e capa escura), as teclas `jam-key`, os "poços" escuros do painel SOUND da bateria, o mesmo dourado discreto. Cada efeito é um cartão com luz de ligado, nome ▾, BYP e 3 knobs, ligados por setas na ordem do sinal; o looper mostra a onda já tocada em dourado e a que vem em escuro; o medidor é de LEDs com pico. Valores dos knobs só aparecem ao girar (como na bateria). Ainda é imagem, nenhum código.

### Mockup 3 (17/12): `audioin-mock3-*.jpg`

Direção "limpa, como MPC": sem caixas dentro de caixas; seções separadas por espaço e uma linha fina. Os efeitos viram uma **fileira de 4 slots** (luz de ligado, nome, seta entre eles) e só o slot escolhido mostra seus 3 knobs, grandes e com o valor escrito; BYP e CHANGE ficam ao lado do nome. INPUT e MONITOR em cima, GAIN com um knob grande e o medidor. Looper em faixa própria: REC, ▶, OVR, UNDO, CLR, tamanho em compassos, POST, SAVE TO SAMPLER e a onda larga. No centro cabe a mesma ideia em 450×222 px, com o SETUP recolhido. Nenhum código ainda.

### Mockup 4 (17/12): `audioin-mock4-*.jpg`

Mesma estrutura limpa do mockup 3, agora com **ícones de linha** (traço 1,5, o mesmo peso): um por efeito (COMP curva de compressão, DRIVE raio, SPRING mola, e no futuro DELAY e CHORUS), INPUT (plugue), MONITOR (fone), SETUP (engrenagem), looper (OVR camadas, UNDO seta, CLR lixeira, SAVE seta para baixo, tamanho em laço) e o cabeçalho dos efeitos. O efeito escolhido ganha um selo redondo com o ícone grande. No centro os botões do looper viram só ícone (UNDO, CLR) e o slot vazio vira "+". Nenhum código ainda.

### Mockup 5 (17/12): `audioin-mock5-*.jpg` (centro, baixo, lista)

Acrescenta o **seletor de fonte** (INPUT SOURCE). Na coluna do INPUT vira um campo com ícone e nome ("Scarlett 2i2 · Input 1 ▾"); no centro é um chip entre INPUT e MONITOR. A lista (`lista`) abre para cima e agrupa:

- **SOUND CARD**: o dispositivo e suas entradas (Input 1, Input 2, Input 1 + 2 estéreo). Hoje o app já tem dispositivo + canal 1 / 2 / 1+2 (`InputPick` em `audioin.ts`); é só trazer para a frente.
- **THIS COMPUTER**: o microfone do notebook, que já aparece na lista de dispositivos do sistema.
- **PHONE**: o celular pareado, pelo mesmo caminho do microfone do celular que o app já tem (`phoneMic.ts`, WebRTC por Wi-Fi, hoje só alimenta o MIC), mais "Pair another phone" com QR.

Pontos a decidir antes de codar o celular: (1) só um microfone de celular por vez ("o mais novo ganha"): escolher o celular no Audio In o tira do MIC, ou liberamos dois celulares? (2) o áudio do celular vem mono, pelo Wi-Fi e com atraso; bom para gravar, ruim para monitorar ao vivo, e o "~45 ms" do mockup é só exemplo, não medido. (3) a página do celular precisa pedir o microfone sem cancelamento de eco, redução de ruído e ganho automático, senão estraga instrumento. Isso não foi verificado.

### Decisão (17/12): celular como entrada fica parado

O microfone do celular como fonte do Audio In **não entra agora**: fica escondido (a lista mostra só SOUND CARD e THIS COMPUTER). Motivo: a latência por Wi-Fi não foi medida e atrapalha gravar no looper. Retomar medindo com `getStats()` do WebRTC. Se voltar: um celular por vez (o mais novo ganha).
