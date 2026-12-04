# Round 02 — consolidado (2026-12-03)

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
| Sampler: editor de pad (início/fim, prévia), biblioteca em lista, menu Rename / Delete File | a fazer |
| Dub Box (05.2) | a fazer (item 12 pendente) |
| Drops (07), Master (08), MIC (09): layout | esperando mockups |
| Telefone e MIDI | parcial: HIT, SPRING ON, pads com soltar (TOUCH), STOP / CUE / modo no MIDI; falta seção do Sampler no telefone |

## Notas para quem testar

- O nivelamento dos pads é por pico (-1 dB, como os drops; sobe no máximo 12 dB): o volume de pads já salvos pode mudar.
- `server/relay/remote.html` mudou (pads com soltar): o relay publicado só pega isso quando for atualizado.
- Tape Echo, crossfader e Sampler foram montados pelo texto; comparar com os mockups quando chegarem.
