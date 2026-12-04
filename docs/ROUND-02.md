# Round 02 — consolidado (2026-12-03)

Passagem para o Rafael: [HANDOFF-ROUND-02.md](HANDOFF-ROUND-02.md).

Fontes: o texto "RIDDIMX — DESIGN ROUND 02" (enviado ao design e ao dev), o [Review 04 — FX ALL](REVIEW-04-STEM-MIXER.md) e o [Review 05 — CUE](REVIEW-05-REHEARSE.md). O dev implementa o comportamento; o desenho final segue os mockups do design.

Atenção à numeração: "Review 04" e "05" daqui não são os "Review 04.2 Sampler" e "05.2 Dub Box" do texto de design.

## O que faltava no texto de design (entra na rodada)

1. **FX ALL** (Review 04): página no Stem Mixer, um fader por canal controlando os sends do grupo.
2. **CUE com dois modos** (Review 05): ONLY (só fone, o que o texto pede) e + MAIN.
3. **Regra de audition** (Review 05): só em CUE e com fone configurado e conectado; nunca cair para a mix; parar se o fone for desconectado.
4. **Normalização no Sampler não existe hoje.** O texto manda "preservar", mas só os drops são normalizados ao serem criados. É trabalho novo.
5. **CUE do Dub Box não leva o spring ao fone** (o fone pega o sinal antes do LEVEL, e o spring entra depois).
6. **Rewind shout** usa o Sampler: não pode sumir do público com o Sampler em CUE ONLY.
7. **Ligar o app:** CUE sempre começa desligado, para nada ficar fora do público sem aviso.
8. **PANIC** precisa parar samples em LOOP e auditions.
9. **TOUCH no controlador MIDI** precisa do soltar do botão, não só do apertar.
10. **Telefone e MIDI:** trocar a chave REHEARSE, o nome KICK e incluir as funções novas.
11. **Delete File:** mandar para a Lixeira (dá para recuperar) depois da confirmação. Efeitos que vêm com a app não podem ser apagados nem renomeados. Pads guardam uma cópia do áudio e continuam tocando.
12. **FIRE 1 e FIRE 2 independentes (05.2):** hoje há um só echo, spring, FILTER e LEVEL no canal do Dub Box. PITCH e LFO já são de cada FIRE. Independência de ECHO, FILTER e LEVEL pede mudar o motor: **decisão pendente**.
13. **Layout:** conferir em 1440×900 e 1280×800.

## Bloqueios

- Os PNGs desta rodada (Review-04.2 a Review-10) não estão neste computador; em `~/Downloads` só há os antigos (01, 02, 03).

## Andamento

| Item | Estado |
| --- | --- |
| Base 0.7.3 na branch | feito |
| CUE dois modos, audition, fim do REHEARSE | feito; testado mudo com fone simulado, falta de ouvido |
| FX ALL | feito; conferido em 1440×900 e 1280×800 |
| Tape Echo: HIT, SPRING ON, medidor, módulos | feito pelo texto; ajuste fino quando o mockup chegar |
| Crossfader (Review 10) | feito |
| Sampler: LOOP/TOUCH/LATCH, ganho, nivelamento, forma de onda, STOP, saída, CUE | feito; testado mudo |
| Sampler: biblioteca em lista, menu Rename / Delete File | feito (design) |
| Sampler: editor de pad (início/fim, prévia) | a fazer (motor sem trim por pad) |
| Dub Box (05.2) | telas feitas (item 12 pendente) |
| Drops (07), Master (08), MIC (09): layout | feito (design) |
| DECAY dos ecos ao soltar (1, 2 ou 4 compassos) | feito, motor e controle; falta de ouvido |
| Telefone e MIDI | HIT, SPRING ON, pads com soltar (TOUCH), STOP / CUE / modo no MIDI, seção do Sampler no telefone; falta testar em aparelho |

## Notas para quem testar

- O nivelamento dos pads é por pico (-1 dB, como os drops; sobe no máximo 12 dB): o volume de pads já salvos pode mudar.
- `server/relay/remote.html` mudou (pads com soltar): o relay publicado só pega isso quando for atualizado.
- Tape Echo, crossfader e Sampler foram montados pelo texto; comparar com os mockups quando chegarem.

## DECAY dos ecos

Pedido do Henrique (2026-12-03): soltou o botão ou desligou o latch, o eco tem de acabar. Sem opção infinita.

- Segurando, nada muda. Ao soltar, o feedback desce até a cauda cair 60 dB em 1, 2 (padrão) ou 4 compassos. Apertar de novo devolve o feedback cheio. A regra está em `src/engine/echoloop.ts`.
- DUB do deck: vale no release "ring"; "fade" continua como era. Dub Box: FIRE, FIRE 2, pads e THROW; sons de um tiro contam a partir do fim do som. Tape Echo: botão THROW (os THROW das transições e do AUTO DUB não mudaram).
- Ficaram de fora: Dub echo dos AUX (não tem botão de soltar) e FEEDBACK acima de 100% alimentado só pelo SEND.
- Controle (1 BAR | 2 BARS e a tecla 2×): `DecayKeys.tsx` no Tape Echo (módulo TAPE e popup TAPE ENGINE), no Dub Box (ECHO & SPRING), no DUB ENGINE e em Settings › Dub (desligado com release rápido). Também no telefone.

## Eco que não passa da música, e FEEDBACK acima de 100%

Pedido do Henrique (2026-12-03): o runaway não é cortado; depois de 2 ou 4 compassos ele se filtra, e o volume que o eco acumula nunca fica muito acima da música.

- Limite (`src/engine/echoguard.ts`): o eco é comparado com a música (média de 0,3 s; o ponto mais alto recente é esquecido em ~6 s) e só é abaixado quando passa dela. Piso de -26 dBFS RMS quando não há música. Vale no Tape Echo (contra os decks), nos AUX com Dub echo ou Delay, e no DUB de cada deck (contra o próprio deck). O Dub Box ficou de fora (feedback até 95%).
- Runaway (FEEDBACK em 100% ou mais, com deck tocando): depois dos compassos do DECAY (Tape Echo; 2 fixos no AUX) o laço fecha numa faixa média em cerca de 2 compassos, continua cantando e o teto passa a 4 dB abaixo. Um THROW novo, FEEDBACK abaixo de 100% ou PANIC abrem de novo. Regra da faixa em `narrowBand` (`echoloop.ts`).
- Medido no app mudo, com música sintética: AUX no máximo saiu de +1 dB sobre a música para 1 dB abaixo, e 3 dB abaixo depois de filtrar; DUB do deck no máximo, de +3 para +1 dB; Tape Echo em runaway ficou sempre abaixo; HIT e THROW normais não são tocados. **Falta ouvir:** os valores (`ECHO_OVER`, `RUNAWAY_OVER`, faixa) pedem ajuste de ouvido.
