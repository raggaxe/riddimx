# Handoff — página DUB (2026-12-02)

Estado do trabalho no centro do mixer (abas MIXER / DUB / FX / MIC) para continuar em outra sessão.
Está tudo na `main`, no commit `b5c64ce` (posterior ao `Release 0.7.2`). As regras que valem para as duas pessoas estão no `CLAUDE.md`.

## Como ver

- Dev server do browser: `.claude/launch.json` → `vite-5174` (porta 5174). Não matar 5173, o vite do usuário nem o Electron dele.
- URL: `http://127.0.0.1:5174/?mode=pro&centre=dub` (também `mode=simple`).
- Tamanhos testados: 1440×900 e 1280×800. A página precisa caber sem scroll (`.cp-dubv2` clientHeight = scrollHeight).
- `npx tsc --noEmit -p .` passa.

## Referência do usuário (mockup) → o que foi feito

Layout em painéis com moldura, como a página MIXER:

| Referência | Implementado | Onde |
| --- | --- | --- |
| DUB PERFORMANCE: DROP · FIRE / FX · SURPRISE | Grade 2×2; embaixo AI FIRE + ⋯ (todas as configurações da Dub Box) | `DubPage` em `src/components/CentrePages.tsx`, `.dp-perf` |
| DUB ENGINE ⚙ + Preset ‹ select › | Título + engrenagem (abre o widget DUB ENGINE do deck) + ‹ `DubSoundMenu` › | `.dp-engine .dp-head` |
| Knobs PITCH LFO ECHO FILTER LEVEL | Iguais, só no modo PRO | `.dp-knobs` |
| DRY SIGNAL KEEP/CUT · RELEASE NATURAL/FAST | Inline; são do `dubSettings` (tecla DUB dos decks), os mesmos do widget | `.dp-behave` |
| DUB PADS: SOUNDS SAMPLER REHEARSE CUE ⋯ + 4 pads | SOUNDS/SAMPLER, HOLD/LATCH dos pads, REHEARSE (PRO), CUE (ícone de fone) + 4 pads | `.dp-pads` |
| Master à direita, PHONES VOL/MIX | Já existia; coluna de 100px, meter de LED, ícone de fone | `MixerView.tsx` (`.mx-master`) |
| Crossfader + transições | Sem mudança | `MixerView.tsx` |

**Mesma largura em todas as páginas do centro (pedido do usuário):** o stage usa `clamp(560px, 41%, 900px)` para MIXER, DUB, FX e MIC (`.stage:has(> .mixer)`, bloco "Every centre page the same width"). Trocar de página não redimensiona mais os decks. Em DUB e MIC a coluna do master ficou com 80px e a página vai até ela.

O CSS está no fim de `src/styles.css`, no bloco `DUB page v2 (user's reference, 2026-12-02)` e nos ajustes logo abaixo dele.
A raiz agora é `.cp cp-dubv2` (antes era `.cp-dub`), porque o `.cp-dub` tem várias camadas de CSS legado (grid-areas, `.cp-big`, `.cp-padhead`). Esses blocos antigos de `.cp-dub` / `.cp-big` / `.cp-firehead` ficaram sem uso e podem ser apagados numa limpeza.

## Onde divergi da referência (decisões anteriores do usuário)

- **Cores:** a referência tem DROP verde, FIRE vermelho e pads coloridos. Antes o usuário pediu menos cor, então ficou assim: teclas neutras, FIRE é o único vermelho, amarelo sólido = ligado/tocando, âmbar suave = opção escolhida num seletor (regra no memory `design-rules`).
- **MODE HOLD/LATCH ao lado do FIRE:** o usuário disse que HOLD/LATCH é característica dos **pads**, não do FIRE. Ficou no cabeçalho dos pads (`dubBox.padMode`). O modo do FIRE (`dubBox.mode`) continua só na aba Dub Box e em remotePanels. **Confirmar com o usuário** se quer o MODE do FIRE de volta no painel de performance.
- **Tamanho do FIRE:** antes era maior (duas linhas) e agora é 2×2 igual à referência.
- **AI FIRE:** não aparece na referência e foi mantido embaixo das 4 teclas.

## Não feito

- **DUB FX CHAIN** (DELAY · REVERB · FILTER · CRUSH · SPACE + WET): não existe no engine. Seria trabalho novo em `src/engine/dubbox.ts`: uma cadeia de efeitos no canal da Dub Box depois de `input`, antes do echo e da mola. Também precisa de altura: hoje a página usa cerca de 268 de 276px em 1440×900. Provável que precise tirar altura de outra coisa ou virar um widget.
- Teste de ouvido no app desktop (Electron) do SURPRISE congelado.
- Release.

## Outras mudanças da mesma sessão (no mesmo commit)

- **Redesign da página MIXER** (`src/components/MixerDesk.tsx`, novo): DECK A · MASTER · DECK B em canais com moldura, LED meters, LUFS + AUTO LEVEL, fileira de PHONES.
- **Master estreito** das páginas DUB/FX/MIC: LED L/R centralizado, ícone de fone.
- **Estado "opção escolhida"** (`.cp-seg` / `.seg` / `.tb-mode`): âmbar suave em vez de amarelo sólido.
- **`src/engine/dubbox.ts`:**
  - `padMode` (HOLD/LATCH dos pads), separado de `mode` (FIRE), com migração;
  - SURPRISE vira o preset temporário `SURPRISE_PRESET = 'Last surprise'` (`state.surprise`, salvo em `vx_dubbox`), com `useSurprise()`; aparece em **Yours** no `DubSoundMenu`;
  - take congelada: `patch.seed` (wobble S&H e trecho do ruído determinísticos via `seeded()`), `patch.echoTime` (segundos fixos, ignora o BPM do deck e é descartado se mudar `echoBeats`), pitch fixo (ignora o follow key quando tem seed);
  - ruído e impulso da mola agora usam seeds fixos, iguais a cada vez que o app abre.

## Regras do usuário (não quebrar)

- Respostas em PT-BR curto; texto da UI em inglês com termos de DJ.
- Commit só quando ele pedir; perguntar antes de push e de publicar.
- Não usar a credencial `rafaUX-invoisys`; o push quem faz é ele.
- Design: teclas com cantos de 6px, painéis com moldura só no centro do mixer, deck A vermelho / B azul, labels de no mínimo 9px, nada encostando de lado, páginas cabendo sem scroll.
