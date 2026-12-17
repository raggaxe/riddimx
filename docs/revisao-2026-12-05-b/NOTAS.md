# Revisão nova (depois da 0.7.5)

**Só anotado; nada de código ainda.** Agora vêm os mockups.

## 1. Tecla DROP: endereçar o som de drop à tecla DROP ([hoje](1-painel-dub-drop.png))

Pedido: "esse conceito de drop é um conceito musical muito legal mas esse botão vai ser um pad do drops vinhetas audio lib que tem na aba de drop inferior. Tem que procurar um nome pra isso, se chama esse de agora de addlib e drop o que para alguns instrumentos mas já endereçar o pad a smart key fast key de um drop que vai ter os mesmos efeito que o fire quando selecionado."

**Decisão do Henrique (2026-12-05, depois dos mockups):** "o drop é quase o throw, não sei o que fazer, só endereçar o som de drop pro drop que tá na aba dub de cima". Ou seja:

- **Não** existe um DROP musical novo: o que ele imaginou (parar instrumentos, tirar o som) já é praticamente o **THROW** (eco de fita da aba Dub FX).
- **Não** há tecla AD LIB: a tecla continua **DROP**, só que o som dela é o drop/vinheta endereçado da biblioteca da aba Drops (SEND … TO DROP KEY), com os **mesmos efeitos do FIRE** nos ajustes.
- Sem som endereçado, o DROP segue como hoje (corte de grave). Então ficam **duas teclas: FIRE e DROP**, no painel DUB e na aba Dub Box.
- As perguntas 1 a 4 abaixo ficam **fechadas por isso** (nome AD LIB, quarta tecla, instrumentos, nome da aba Drops: nada muda). Os mockups 3 e 4 ainda mostram AD LIB + DROP: refazer com duas teclas.

Como foi lido antes dessa decisão (histórico):

- A tecla de hoje passa a ser só a **fast key de uma vinheta** da biblioteca da aba Drops, com outro nome (ideia do Henrique: **AD LIB**; nome a fechar).
- **DROP** fica para o movimento musical: parar alguns instrumentos.
- A fast key da vinheta já nasce endereçada por esse nome (SEND na aba Drops) e, selecionada, tem **os mesmos efeitos do FIRE** nos ajustes.

### O que o código tem hoje

- Tecla DROP (`dropkey.ts`): toca a vinheta; vazia, corta o grave por um compasso. Ajustes: LEVEL, ON THE BAR | NOW, BASS CUT 1 BAR.
- Ajustes do FIRE: PITCH, LFO, ECHO, SPRING, FILTER, LEVEL, DECAY e AI FIRE.
- A vinheta sai pela saída do Sampler. Para ter os efeitos do FIRE ela precisa passar pelo motor do Dub Box, que já toca amostra como som do FIRE.
- Teclado, gamepad, MIDI, telefone e aba Dub Box: o DROP deles já é só o corte de grave, então combina com o nome novo.
- Há ainda a transição **DROP & IN** na fileira de baixo.

### Perguntas que estavam em aberto (fechadas pela decisão acima)

1. Nome da fast key: AD LIB, JINGLE ou SHOUT?
2. Onde fica o DROP musical: quarta tecla no painel (FIRE, AD LIB, DROP, DUB) ou outro lugar?
3. Quais instrumentos o DROP para: só o grave (hoje) ou dá para escolher (grave, bateria…, com stems)?
4. A aba de baixo "Drops" (DROP BANK, DROP EDITOR) mantém o nome?

## 2. Pad Editor do Sampler menor ([hoje](2-pad-editor.png))

Pedido: "a imagem do pad editor ficou muito grande pode ser mais discreta. Pode ser menor horizontalmente pra aumentar um pouco sound library e o performance pads. e menor verticalmente tbm ai a parte de baixo que tem play normalize clear pad pode ganhar um pouco de espaço e ser mais elegante."

- Onda mais discreta.
- Editor mais estreito: PADS e SOUND LIBRARY ganham largura.
- Onda mais baixa: a linha PLAY / NORMALIZE / CLEAR PAD ganha espaço e um desenho melhor.
- O editor é o mesmo componente da aba Drops (`SoundEditor.tsx`): conferir os dois.

## 3. Aba Dub Box, teclas de cima ([hoje](3-dub-box-teclas.png))

Pedido: "aqui os botoes de ai surprei e de ai fire pode segui o icone que mudamos do dub superior. vai ser só um fire e um drop como na aba de cima do dub."

- Fica **um FIRE e um DROP**; sai o FIRE 2 (com o seletor dele).
- SURPRISE e AI FIRE deixam de ser teclas grandes e viram teclas de ícone, como no painel DUB de cima. SURPRISE é o dado. AI FIRE ainda não tem ícone (em cima é uma tecla escrita nos ajustes do FIRE): desenhar um.
- As duas teclas são FIRE e DROP (a tecla DROP toca o som endereçado, item 1).
- No print, o quadro SOUND está espremido (uma linha à vista, com rolagem). O espaço que sobrar deve ir para ele.
- Isso responde duas perguntas da rodada anterior: a aba Dub Box muda também, e o FIRE 2 sai dela. Falta: o FIRE 2 sai também do telefone e do MIDI?

## 4. Stem Mixer, coluna do meio ([hoje](4-stem-mixer-meio.webp))

Pedido: "no mixer os knobs do meio tão muito grandes e o byp e clear minusculos melhor isso."

- Knobs TIME / FDBK (hoje 38 px; 28 px em janela baixa) menores.
- BYP (18 px de altura; 15) e CLEAR SENDS (25; 22) maiores.
- No print, CLEAR SENDS e o rodapé dos canais ficam cortados. No navegador, em 1710×860, o corte é de 3 px; em 1512×900 e 1920×960 cabe. Testar janelas entre 850 e 880 de altura e com as ondas mais altas.

## 5. CUE e +M padronizados ([hoje](5-cue-painel-dub.png))

Pedido: "o cue tem que ficar onde tá dub box, em uma outra janela e o pad ganha espaço. essa coisa tem que ser padronizados, os CUES +M tem que ser igual e em todas as telas possivel, versão menor, maximo duas versoes."

- Painel DUB: o CUE sai de baixo dos pads e vai para a janela de baixo, no lugar do OPEN IN DUB BOX (como foi lido; confirmar no mockup). Os pads ganham a altura.
- CUE e +M com o mesmo desenho em todas as telas, menor que hoje, em **no máximo duas versões**.

## 6. Aba Dub Box, SIREN / NOISE / SPRING / SAMPLE ([hoje](6-dub-box-tipos-de-som.png))

Pedido: "o comportamento dos botões de siren noise spring e sample são estranho. ele trocam o som do que tá selecionado no fire um, não queremos isso, ele pode ser uma lista ou aba ou nome do que está sendo editado não um botão que já muda o som. Temos que fazer ser muito facil adicionar um som a um pad mas não correr o risco de trocar de bobeira."

- O tipo do som passa a ser informação do que está em edição (nome, lista ou aba), não uma tecla que troca o som na hora.
- Pôr um som num pad: muito fácil.
- Trocar sem querer: não pode acontecer.

**Pedido do Henrique: mockups antes de commitar.**

## Mockups (2026-12-05, esperando aprovação)

Imagens montadas por cima do visual da app que está rodando; nada de código mudou. Conferidas em 1440×900 e 1280×800.

| Mockup | O que propõe |
| --- | --- |
| [1 Stem Mixer](mockups/1-stem-mixer.jpg) ([1280](mockups/1-stem-mixer-1280.jpg)) | Knobs TIME / FDBK 30 px (24 em janela baixa); BYP 30 (26) e CLEAR SENDS 34 (30) |
| [2 Sampler](mockups/2-sampler.jpg) ([1280](mockups/2-sampler-1280.jpg)) | Editor com 350 px (312); pads e biblioteca mais largos; onda baixa e discreta; cores numa linha própria; PLAY largo e NORMALIZE / WHOLE SOUND / CLEAR PAD embaixo; CUE padrão na saída |
| [3 Dub Box](mockups/3-dub-box.jpg) ([1280](mockups/3-dub-box-1280.jpg)) | FIRE, AD LIB e DROP; SURPRISE e AI FIRE como ícones; no lugar de SIREN / NOISE / SPRING / SAMPLE, só "EDITING nome · tipo" (o tipo se escolhe em + NEW); SEND … TO: FIRE + 16 teclas no lugar dos QUICK PADS, como no Drops (trocar um pad ocupado pede segundo clique); um CUE só |
| 4 Painel DUB, A: [FIRE](mockups/4A-painel-fire.jpg), [AD LIB](mockups/4A-painel-adlib.jpg) | CUE no lugar do OPEN IN DUB BOX (que vira ⋯); não aparece na aba DUB |
| 4 Painel DUB, B: [FIRE](mockups/4B-painel-fire.jpg), [DUB](mockups/4B-painel-dub.jpg) | CUE embaixo das abas, sempre à vista |

Nos dois do painel: pads mais altos, três teclas (FIRE, AD LIB com os efeitos do FIRE, DROP) e quatro abas de SETTINGS. **Vale refazer com duas teclas (FIRE e DROP), pela decisão do item 1.**

**CUE padrão, duas versões:** par CUE | +M (78×22) no painel DUB, Dub Box, Sampler e Drops; CUE pequeno, sem +M, por canal no Stem Mixer (como hoje).

Falta decidir:

- Painel DUB: A ou B. No modo Simple não há SETTINGS: o CUE fica sob os pads (proposta).
- ~~Conteúdo da aba DROP / AD LIB~~: fechado, não há DROP musical nem AD LIB (item 1).
- Dub Box: para escolher e editar um som sem mexer no FIRE, o que está em edição precisa deixar de ser o próprio FIRE (hoje clicar no banco troca o som do FIRE). É mudança no motor, não só na tela.

## Ordem proposta

1. Ajustes visuais: coluna do meio do mixer, Pad Editor e teclas da Dub Box.
2. Tecla DROP com o som endereçado e os efeitos do FIRE (motor: a vinheta passa pelo motor do Dub Box).

Mexe em `styles.css`: avisar o Rafael antes.

## Estado do código (2026-12-05, nada commitado)

Feito e conferido no navegador em 1440×900 e 1280×800 (sem overflow); `npm run build` passa.

- **Stem Mixer:** knobs do meio 30 px (24 em janela baixa); BYP e CLEAR SENDS maiores.
- **Pad Editor:** editor de 350 px (312), onda baixa, cores numa linha (`extra` do `SoundEditor`), PLAY largo.
- **CUE:** `CuePair` (`CueKeys.tsx`) em Sampler, Dub Box e painel DUB (sob as abas no Pro; sob os pads no Simple). Só tem uma tecla CUE na Dub Box. Escolhi a **versão B** (sob as abas).
- **Dub Box:** FIRE e DROP (sem FIRE 2), dado e AI FIRE em ícones, **EDITING nome · tipo**, **+ NEW ⌄** escolhe o tipo, **SEND … TO FIRE / 1–16** com segundo clique para trocar.
- **Motor:** o som em edição é uma cópia própria (`edit` em `dubbox.ts`): bank, knobs, PLAY, MAKE e RESET não mexem no FIRE; SEND coloca no FIRE ou no pad. O ⋯ do painel DUB abre o som do FIRE no Builder (`editFire`).
- **DROP:** continua DROP. A vinheta toca pelo canal da Dub Box (`playDrop`, voz do FIRE 2) com PITCH, LFO, ECHO, SPRING, FILTER, LEVEL e DECAY nos ajustes da aba DROP; segundo toque corta.

Não feito / não verificado:

- CUE do Drops (`dro-cue`, `sed-cue`) e dos canais do Stem Mixer seguem com o desenho antigo.
- Áudio de verdade (só testei que `playDrop` liga e desliga o estado, sem erro no console); app desktop; teclado/MIDI/telefone seguem com DROP = corte de grave.
- O FIRE 2 saiu da tela, mas o motor ainda o tem.
- Avisar o Rafael: mexi em `styles.css`, `dubbox.ts` e `CentrePages.tsx`.

## Para verificar (2026-12-13)

- **DROP não funcionou** no `desktop:dev`, num teste do Henrique sem fone plugado. Causa não investigada. Pelo desenho, a vinheta sai pelo canal da Dub Box para a saída principal, não pelo fone: a falta do fone não deve ser o motivo. Retestar dizendo se havia vinheta endereçada e se tinha música num deck (sem vinheta, o DROP só corta o grave).
