# Revisão de 2026-12-05 (cinco itens)

**Só anotado; nada de código ainda.** O item 5 foi apresentado como o último. Os itens 1 e 2 chegaram primeiro pela sessão do Neural Relation, enviados lá por engano; o Henrique repetiu os dois na sessão de DEV da RiddimX, onde a rodada continua.

## 1. Sampler, aba de baixo ([mockup](1-sampler-mockup.webp))

Pedido: "na aba inferior de sampler não está como o mockup. tá faltando a area de edição de sample no meio? não sei se tudo que está no mockup é o que a gente precisa, mas essa janela de design tem que ter essa função".

- **Obrigatório:** Pad Editor no centro. O resto do mockup está em aberto.
- **No código:** o editor nunca foi feito (não está recolhido). O motor toca o som inteiro; cada pad só tem ganho. Precisa de início e fim por pad (recorte sem alterar o arquivo) e da interface.
- O mockup também tem o medidor L/R na saída, que estava pendente.
- Sugestão de outra sessão, não aprovada: essencial = forma de onda, alças com Start / End / Length, tocar o trecho, ganho; bom ter = Normalize e Trim; depois = Cut, Split, Fine Tune.

## 2. Painel DUB central ([hoje](2-dub-tela-atual.webp), [mockup](3-dub-painel-mockup.webp))

Pedido: "fire 2 e drop dois vão sair, a gente usa essas duas como fast keys e o resto pode ir para os pads, colocar 8 pads no lugar de dub engine que vai pra baixo verticalmente, gosto muito do design mas a gente precisa resolver melhor a exibição de três abas diferentes pro setting, a do dub, do fire button e do drop button".

Leitura do mockup (confirmar): FIRE e DROP ficam como as duas teclas rápidas, cada uma com ‹ ›, dado e botão de forma de onda; saem FIRE 2 e as teclas grandes SURPRISE e AI FIRE; 8 pads no lugar do DUB ENGINE; embaixo, SETTINGS com FIRE | DROP | DUB. Visual aprovado; falta resolver as três abas.

### O que o código tem hoje

| No mockup | Hoje |
| --- | --- |
| SETTINGS › DUB (presets, 6 knobs, HOLD, KEEP, NATURAL TAIL, DECAY) | Já existe: é o popup da engrenagem do DUB ENGINE (`DubEngine`). É mudar de lugar. |
| SETTINGS › FIRE | PITCH, LFO e ECHO são do som do FIRE. FILTER e LEVEL são do canal, comuns a FIRE 1 e 2. |
| DROP com som escolhido ("Chama"), ‹ ›, dado, onda | **Não existe.** DROP hoje corta o grave por um compasso e volta no "um" (`outboard.drop`). Não tem som nem ajustes. **Pelo item 4, o DROP rápido toca um drop escolhido.** |
| 8 pads, SOUNDS | Há 4 quick pads (`slots` em `dubbox.ts`). |
| 8 pads, SAMPLER, 1–8 / 9–16 | O sampler tem 8 pads (`PADS = 8`). **Pelo item 4, passam a ser 16.** Muda também dados salvos, MIDI, telefone, aba Sampler e a fileira PADS do Drops. |

### Perguntas em aberto

1. "Janela inferior de dub box", mas o mockup é o painel DUB de cima. A aba Dub Box de baixo muda também?
2. ~~O DROP novo toca um som?~~ Sim, um drop (item 4). Falta: o corte de grave de hoje continua em algum lugar?
3. ~~9–16?~~ O sampler passa a ter 16 pads (item 4).
4. O que faz o botão de forma de onda?
5. O dado do FIRE é o SURPRISE? O AI FIRE some ou vai para o "···"?
6. FIRE 2 sai do app todo (aba de baixo, telefone, MIDI) ou só deste painel?

### Três abas de SETTINGS (sugestões de outra sessão, não aprovadas)

Ícone de editar em cada tecla grande; tecla em edição contornada e cabeçalho "Editando: FIRE · <som>" (na interface, em inglês); abas no cabeçalho, DUB como padrão.

## 3. Stem Mixer ([hoje](4-stemmixer-atual.webp))

Pedido: "na janela do mixer a gente precisa mudar o campo de aux returns na direita. os botões que trocam a página da mesa devem ficar embaixo dos botões de vol e fxall como botões pra trocar de página. o return pode ficar na coluna do meio entre os deck que já tem dois parâmetros. e o pop up / drop menu que tem o plugin pra escolher no meio também fica. adicionar também o botão de bypass que vai dar um mute naquele envio pra master e manter o clear sends. Gostei muito da forma de selecionar os aux em cada canal pra ir pro fx all mas não ficou tão intuitivo, pode melhorar isso."

- Ao lado de cada deck, de cima para baixo: VOL, FX ALL, AUX 1–4 (páginas da mesa).
- Coluna do meio: escolha do efeito (como hoje), os dois knobs, **RETURN**, **BYP** e CLEAR SENDS.
- O painel AUX RETURNS da direita deixa de ser necessário (confirmar que sai inteiro, com o EDIT). DUB (scenes, AI dub) não foi citado: fica.
- FX ALL: melhorar a escolha dos AUX por canal (os números embaixo dos knobs). **Levar proposta visual antes de implementar.**

No código: o BYP de hoje já tira o retorno daquele AUX do master na hora, inclusive a cauda (`plugin.ts`). É mudar de lugar. As teclas AUX de hoje trocam os faders dos **dois** decks juntos.

Perguntas em aberto:

1. **Decidido:** as páginas AUX 1–4 são de cada deck, como VOL e FX ALL ("cada deck tem um como tem volume e fx all"). O efeito, o RETURN e o BYP de cada AUX continuam comuns aos dois decks.
2. ~~Um RETURN só no meio serve?~~ Henrique: "é isso perder os returns juntos, guarda isso" (lido como: aceita). Ideia: a tecla AUX mostrar quando está em BYP.
3. Com cada deck num AUX diferente, o meio mostra o último apertado (padrão adotado, salvo pedido em contrário).

Ideias para o FX ALL (não aprovadas): número com cara de chave (apagada / acesa) e os knobs fora do grupo escurecidos; faixa com as cores dos AUX escolhidos junto ao fader; escolher o AUX uma vez para o deck inteiro e ajustar canal a canal só quando quiser.

## 4. Drops, aba de baixo ([hoje](5-drops-atual.webp))

Pedido: "a aba inferior drops, tem que poder editar o som que nem no sample quando tiver sound selecionado. e precisa de um jeito mais fácil de mandar o drop para um dos pads q agora vão ser 16 ou o hot key fast key dele."

- Som selecionado no Drops abre o **mesmo editor** do Sampler (item 1). Fazer um componente só.
- Mandar o drop para um dos **16 pads** ou para a tecla rápida **DROP** de um jeito direto.

No código: o Drops já tem recorte com duas alças na onda, mas pequeno e só para o drop aberto na mesa (drops antigos, não editáveis, não abrem). Para ir a um pad há o menu ASSIGN TO PAD; a fileira PADS 1–8 só **toca**, e pad vazio fica apagado.

Ideias (não aprovadas): arrastar o drop do banco para um pad ou para a tecla DROP; a coluna PAD da lista abre uma grade com 16 pads + DROP; na fileira PADS, com um drop selecionado, o pad vazio vira "+" e um clique carrega.

## 5. Tape Echo, aba de baixo ([hoje, com o popup DUB ENGINE](6-tape-echo-e-dub-engine.webp))

Pedido (último do batch): "a aba tape echo podia ter as funções do throw e do dub já que tem do throw. tirei um print com todos os controles do dub engine aberto em cima do tape echo, fazer disso uma aba mais completa de ajuste desses dois modos, throw e dub."

- Uma aba para ajustar **THROW** (tape echo) e **DUB** (o eco da tecla DUB dos decks), com todos os controles do popup.

No código: são **dois ecos separados**, cada um com os seus ajustes, inclusive DECAY: THROW em `outboard` (`Rack.tsx`), DUB em `dubSettings` (`DubEngine`). Os nomes se repetem (TIME, FEEDBACK, TONE, SPRING, LEVEL), então a tela precisa deixar claro de qual é cada um. Os controles do DUB são os mesmos do SETTINGS › DUB do item 2: um componente só.

Falta decidir: o popup da engrenagem continua? Layout (lado a lado, em duas faixas, ou chave THROW | DUB): **levar mockup**.

## Ordem proposta

| Passo | O que | Itens |
| --- | --- | --- |
| 0 | Mockups: editor de som e Sampler com 16 pads; envio do drop; painel DUB com as três abas; Tape Echo THROW + DUB; Stem Mixer e FX ALL | todos |
| 1 | Motor: 16 pads e início / fim por pad, sem alterar o arquivo | 1, 2, 4 |
| 2 | Editor de som único: Sampler e Drops, com o envio para pads e DROP | 1, 4 |
| 3 | Controles do DUB num componente só: painel DUB e aba Tape Echo | 2, 5 |
| 4 | Stem Mixer (não depende dos outros) | 3 |

### Mockups

- [Mockup 1, Sampler](mockups/01-sampler.html): A = 16 pads à vista (ganho, nome, cor e limpar vão para o editor); B = 8 por página (1–8 / 9–16), rodapé como hoje. Cabe em 1440×900 e 1280×800. **Aprovado: B, 8 por página.**
- [Mockup 2, Drops](mockups/02-drops.html): som selecionado abre o DROP EDITOR (o mesmo do Sampler) no lugar do builder, com CREATE | EDIT. Envio: A = DROP KEY + 16 teclas fixas sob o banco (a fileira deixa de tocar os pads); B = botão SEND na linha abre grade com os nomes. Cabe nos dois tamanhos. **Aprovado: A, teclas fixas.**
- [Mockup 3, painel DUB](mockups/03-painel-dub.html): cabe nos mesmos 276 px de hoje (largura 452 em 1280×800, 475 em 1440×900). A = abas na lateral; B = abas no topo com o nome do som. Tecla em edição com contorno e moldura na cor da aba. Propostas a confirmar: botão de onda = ajustar a tecla; dado = sortear; AI FIRE nos ajustes do FIRE; DROP com LEVEL, ON THE BAR | NOW (novo), BASS CUT 1 BAR (o DROP de hoje) e EDIT IN DROPS; FIRE 2 fora do painel. **Aprovado: A (abas na lateral); o CUE não fica em cima, vai para baixo.** **CUE aprovado sob os pads** (tecla larga, +M ao lado). As propostas acima foram apresentadas junto e o Henrique só pediu a mudança do CUE.

- [Mockup 4, Tape Echo](mockups/04-tape-echo.html): A = THROW em cima e DUB embaixo, os dois à vista; B = chave THROW | DUB com knobs grandes e as teclas de tocar sempre à vista. Novidade proposta: teclas DUB A e DUB B na aba. Cabe nos dois tamanhos. **Aprovado: A, os dois à vista.** A aba muda de nome: sai "Tape Echo", entra **"Dub FX"** (sugestão do Henrique: "DUB FXS talvez").

- [Mockup 5, Stem Mixer](mockups/05-stem-mixer.html): a primeira versão (duas propostas novas de FX ALL) foi **recusada**: "nenhuma delas, todas feias, a que tá rodando era melhor". **O FX ALL fica como está na app.** A segunda versão usa o `styles.css` da app e muda só o resto: VOL, FX ALL e AUX 1–4 ao lado de cada deck; no meio, efeito, dois knobs, RETURN, BYP e CLEAR SENDS do último AUX apertado; AUX RETURNS sai e o DUB fica. Tecla AUX em BYP fica tracejada. Cabe em 1440×900 e 1280×800. Ajustes pedidos: RETURN menor, os dois knobs do efeito maiores e BYP / CLEAR SENDS menores; e a coluna do meio **não engrossa** ("pode ser vertical"): fica com os 76 px de hoje e os knobs empilhados (46 px em 1440×900 e 36 px em 1280×800, antes 30 e 26; RETURN 28 e 24). Em 1280×800 nome e valor ficam na mesma linha. Depois: "muito acavalado": knobs reduzidos (TIME / FDBK 38 e 28 px; RETURN 26 e 22), um fio separando o RETURN, BYP e CLEAR SENDS mais estreitos, teclas AUX mais baixas (36 px) com mais folga entre elas. **Aprovado.**

## Perguntas ainda abertas

- Item 1: quais funções do editor entram (proposta: onda, Start / End / Length, tocar o trecho, ganho; Normalize e Trim se couber; Cut, Split e Fine Tune depois).
- Item 2: a aba Dub Box de baixo muda também? O que faz o botão de forma de onda? O dado é o SURPRISE? Onde fica o AI FIRE? O FIRE 2 sai do app todo? O corte de grave do DROP de hoje continua em algum lugar?

## Cuidados

- Altura: com SETTINGS embaixo, o painel cresce e pode empurrar crossfader e transições. Testar em 1440×900 e 1280×800; uma saída é SETTINGS recolhível.
- No Sampler em 1280×800, o editor no centro aperta pads e biblioteca.
- **Medida corrigida:** em 1280×800, com a divisão padrão, a aba de baixo tem 1264×278 px (com as abas). Os mockups 1, 2 e 4 tinham sido conferidos com 1226×352, altura que não é a padrão. **Reconferidos em 1264×278 (versões aprovadas):** Sampler (B) cabe, com a biblioteca rolando como lista; Drops (A) cabe, mas o DROP BANK fica com só duas linhas e meia à vista, por causa do bloco SEND; **Dub FX (A) não cabe**: a linha DECAY do BEHAVIOUR fica cortada (cerca de 16 px). **Ajustado** (só em 1280×800, mesmo desenho): no Dub FX, teclas de 20–21 px e respiro menor nas seções; no Drops, o nome em SEND e a DROP KEY na mesma linha e teclas mais baixas (o banco passa de 2 linhas e meia para quase 5). Os três mockups usam agora 1264×278 e cabem sem corte; em 1440×900 o desenho é o mesmo. Em 1440×900 (1424×378) e no painel DUB central (452×276) as medidas estavam certas.
- Mockup que mexe em tela existente: partir do visual da app (`styles.css`), não redesenhar.
- Mexe em `styles.css`, `CentrePages.tsx` e `dubbox.ts`: avisar o Rafael antes.
- O amarelo cheio em opção ligada foge da regra de cor do `CLAUDE.md`.

## Passo 1: feito (2026-12-05, sem commit)

- **16 pads** (`PADS` em `src/engine/sampler.ts`). Os 8 primeiros vêm com os sons de sempre; 9–16 começam vazios.
- **Início e fim por pad**, sem alterar o arquivo: `sampler.setTrim(pad, início, fim)`, em segundos; `setTrim(pad, 0, Infinity)` volta ao som inteiro. Fica salvo, vale em LOOP e muda com o som tocando. Trocar ou limpar o som zera o corte. Mínimo de 0,05 s, com fade de 4 ms nas bordas cortadas.
- O nivelamento de volume continua calculado pelo som inteiro, não pelo trecho. Decidir no passo 2 o que o NORMALIZE faz.
- **Telas:** aba Sampler com 1–8 | 9–16 (as teclas 1–8 do teclado tocam a página à vista; a aba da outra página fica verde se tiver pad tocando); fileira PADS do Drops com 16; telefone com 1–8 | 9–16. MIDI e DUB PADS do mixer já acompanham os 16.
- **Ainda sem tela para cortar o som:** entra com o editor, no passo 2.

Conferido: `npm run build`; no navegador, corte, loop, limites e o que fica salvo; Sampler e Drops em 1440×900 e 1280×800; página do telefone em tamanho de celular, sem conexão com a app. **Não conferido:** de ouvido, no app desktop, em telefone real e com controlador MIDI.

Antes de publicar: fazer o redeploy do servidor do GO LIVE (`server/relay/remote.html` foi sincronizado) e avisar o Rafael que o `styles.css` mudou.

## Passo 2: feito (2026-12-05, sem commit)

Editor de som único (`src/components/SoundEditor.tsx`), como nos mockups 1 e 2.

- **Sampler:** PADS | OUTPUT (agora com medidor L/R) | PAD EDITOR | SOUND LIBRARY. Clicar num pad toca e abre no editor; o lápis do rodapé abre **sem tocar**. Nome e cor passaram para o editor (a caixinha do lápis saiu). Onda com alças, START / END / LENGTH / GAIN, PLAY, NORMALIZE, WHOLE SOUND, CLEAR PAD.
- **NORMALIZE** (decidido na implementação, confirmar): ligado por padrão; leva **o trecho que toca** ao nível dos outros. Desligado: o som como é.
- **Drops:** CREATE | EDIT. Clicar num drop do banco abre o DROP EDITOR (PLAY, NORMALIZE, WHOLE SOUND, CUE, AUTO CUE). A onda saiu do builder. Drops antigos (sem receita) agora também abrem e cortam. CREATE por cima de um drop aberto: o próximo som vira **um drop novo**.
- **SEND … TO:** DROP KEY + 16 teclas. Tracejada = vazia; dourada = o drop já está ali. Trocar outro som ou tirar o drop pede segundo clique. Dá para arrastar a linha do banco. Saíram ASSIGN TO PAD, a fileira PADS que tocava e a linha ABOUT DROPS.
- O drop vai para o pad **no volume em que foi feito** (NORMALIZE do pad desligado).
- **Tecla DROP do painel DUB** (adiantado do passo 3, para o envio servir para algo): com um drop nela, toca o drop (aperta de novo, para) e mostra o nome; vazia, corta o grave como antes. Sai pela saída do Sampler (volume e CUE do Sampler). Teclado, gamepad, MIDI e telefone continuam no corte de grave. ON THE BAR | NOW, BASS CUT e LEVEL ficam para o passo 3.
- A tecla DROP é um slot a mais do sampler (`DROP_PAD`).

Conferido: `npm run build`; no navegador, em 1440×900 e 1280×800: corte, digitação nos campos, nome, cor, medidor, envio, troca, arrastar, DROP tocando e parando, drop antigo cortado, CREATE sem sobrescrever. **Não conferido:** de ouvido, no app desktop (MAKE com voz do Mac e RECORD não rodam no navegador), com fone para o CUE.

Mexeu em `styles.css` e `CentrePages.tsx`: avisar o Rafael.

## Passo 3: feito (2026-12-05, sem commit)

Novo painel DUB central (mockup 3) e aba **Dub FX** (mockup 4, antes Tape Echo).

- **Painel DUB** (`src/components/DubPage.tsx`, saiu do `CentrePages.tsx`): FIRE e DROP como teclas rápidas, cada uma com ‹ nome ›, dado e botão de ajustes; 8 pads (SOUNDS | SAMPLER, 1–8 | 9–16) com CUE e +M embaixo; SETTINGS com FIRE | DROP | DUB. No modo Simple ficam as teclas e os pads, sem SETTINGS.
- **Saíram do painel:** FIRE 2, as teclas grandes SURPRISE e AI FIRE, o DUB ENGINE e o popup da engrenagem. SURPRISE é o dado do FIRE; AI FIRE está nos ajustes do FIRE. O HOLD | LATCH dos pads ficou só na aba Dub Box.
- **Pads SOUNDS:** passaram de 4 para 16. 5–11 vêm com os outros sons de fábrica; 12–16 vazios. Clique num vazio guarda o som do FIRE; botão direito escolhe o som; dá para arrastar do DUB BANK. Os 4 primeiros continuam sendo os quick pads (mixer, aba Dub Box, telefone, MIDI).
- **Tecla DROP** (`src/engine/dropkey.ts`): ‹ ›, dado, lista (botão direito) e arrastar do banco. Ajustes: LEVEL, ON THE BAR | NOW (padrão ON THE BAR; sem deck tocando sai na hora; segundo toque cancela a espera), BASS CUT 1 BAR (padrão desligado), RESET, EDIT IN DROPS. Sem drop, corta o grave como antes. Teclado, gamepad, MIDI e telefone continuam no corte de grave.
- **Controles do DUB** num componente só (`DubControls.tsx`): SETTINGS › DUB e aba Dub FX. No painel, DECAY é uma lista (1, 2 ou 4 compassos).
- **Aba Dub FX** (`DubFxPanel.tsx`): THROW em cima, DUB embaixo, com as teclas novas DUB A e DUB B. Sem molduras: as faixas são separadas por fios, pela regra de design do `CLAUDE.md`.
- Não mudaram: aba Dub Box, popup TAPE ENGINE dos decks.

Conferido: `npm run build`; no navegador, em 1280×800, 1440×900 e 1920×1080 sem corte; pads, listas, ‹ › e dado, DROP na hora / no compasso (com deck simulado) / cancelado / com corte de grave, presets do DUB iguais nos dois lugares, DUB A, EDIT IN DROPS, AI FIRE armando, modo Simple. **Não conferido:** de ouvido, DROP no compasso com música de verdade, CUE no fone, app desktop, MIDI e telefone.

Continua em aberto: a aba Dub Box de baixo muda também? O FIRE 2 sai do app todo? O DROP da aba Dub Box, do teclado, MIDI e telefone passa a tocar o drop?

Mexeu em `styles.css` (saíram as regras do painel antigo), `CentrePages.tsx` e `dubbox.ts`: avisar o Rafael.

## Passo 4: feito (2026-12-05, sem commit)

Stem Mixer como no mockup 5.

- **Coluna de página ao lado de cada deck:** VOL, FX ALL e AUX 1–4. Cada deck tem a sua página, inclusive o AUX nos faders (A pode estar no AUX 2 e B no AUX 4). Apertar a tecla de novo, VOL ou FX ALL volta. A página do AUX não fica salva ao sair da aba, como antes.
- **Tecla AUX:** mostra o efeito; a luz acende quando **aquele deck** está mandando para o AUX; em BYP fica tracejada e escreve BYP.
- **Coluna do meio** (mesma largura): último AUX apertado, em qualquer deck; AUX e efeito em lista; os dois knobs, RETURN, BYP e CLEAR SENDS (zera o AUX nos dois decks). Efeito, RETURN e BYP são os mesmos para A e B.
- **Saíram:** o painel AUX RETURNS e o EDIT. DUB (scenes, AI dub) e o FX ALL ficaram como estavam.
- Código: `StemDesk.tsx` e `styles.css`.

Conferido: `npm run build`; no navegador, em 1440×900 e 1280×800 sem corte; teclas AUX nos dois decks, apertar de novo, FX ALL, BYP, CLEAR SENDS, fader mandando para o AUX, visão de um deck só (forçada pela largura). **Não conferido:** de ouvido, com música (stems), app desktop.
