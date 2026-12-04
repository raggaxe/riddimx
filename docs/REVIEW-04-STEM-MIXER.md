# Review 04 (Round 02) — Página FX ALL

> A entrega mudou depois deste texto: cada deck tem VOLUME | FX ALL e há uma coluna de efeito entre os decks. Ver [HANDOFF-ROUND-02.md](HANDOFF-ROUND-02.md).

**Status:** desenho fechado pelo Henrique em 2026-12-03. **Nada implementado:** esperar o comando.

## Problema

Subir vários envios de AUX é difícil com mouse ou tela: um knob por vez.

## Solução

Uma página nova na mesa, **FX ALL**, como numa mesa digital.

- Faders dos stems dos decks A e B. Nesta página o fader é de efeito, não de volume.
- **Grupo por canal:** em cada stem você escolhe quais AUX ficam juntos no fader: um, dois ou os quatro. Ex.: VOCAL com AUX 1 (Delay) e AUX 2 (Reverb); HATS com os quatro.
- Um só fader controla o send daquele stem para todos os AUX do grupo.
- Efeitos, parâmetros e RETURN continuam no Stem Mixer.

## O gesto de Dub

Subir o fader FX ALL na última palavra da voz e baixar em seguida: a palavra entra no reverb e no delay, a voz continua seca na mix e as caudas seguem soando. Por isso o fader controla o **send**, não o return. Os RETURNs e o FDBK de cada AUX continuam como estão.

Reverb e delay aqui são os efeitos dos AUX (ex.: Spring e Dub echo). O **Tape Echo** da outra aba não é um AUX: recebe o deck inteiro, não um stem, e não entra no FX ALL.

## Comportamentos

1. Pôr ou tirar um AUX do grupo não muda o áudio.
2. Mexer num fader altera só os sends do grupo daquele canal.
3. Os knobs originais acompanham o fader (não existe uma segunda camada escondida).
4. Voltar para o mixer não altera nada no áudio.

## O fader mantém a proporção

O fader mostra o send mais alto do grupo; os outros acompanham na mesma proporção. A proporção é a dos knobs, e só muda quando eles são mexidos por fora do fader (mão, Scene).

| Fader | Delay (AUX 1) | Reverb (AUX 2) |
| --- | --- | --- |
| 70% (partida) | 70% | 30% |
| 35% | 35% | 15% |
| 100% | 100% | 43% |
| 0% | 0% | 0% |
| 70% de novo | 70% | 30% |

Se todos os sends do grupo estão em zero, recebem o mesmo valor.

## Fora desta revisão

- XY Pad, Weights, MEGA SEND, GRP de stems e THROW.
- Canal estéreo de retorno juntando os AUX (controlaria a volta dos efeitos e cortaria as caudas).
- Módulo entre os decks A e B para aproximar os parâmetros dos efeitos: ideia do Henrique, a discutir separadamente.

## Quando for implementar

- Antes, trazer a `main` (os commits 0.7.3 mexem em `StemDesk.tsx` e `styles.css`) e avisar o Rafael sobre o `styles.css`.
- O fader grava os sends com `plugin.setSend` (`src/engine/plugin.ts`); o caminho do áudio não muda. É preciso guardar o grupo e a proporção de cada canal.
- Os sends seguem o volume do stem e o fader do deck: stem mutado ou deck fechado não envia nada.
- Conferir a página em 1440×900 e 1280×800.
