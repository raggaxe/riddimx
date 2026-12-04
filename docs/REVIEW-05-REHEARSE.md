# Review 05 (Round 02) — CUE com dois modos, sem REHEARSE

**Status:** pedido do Henrique (2026-12-03). **Nada implementado:** entra no comando consolidado da Round 02.

## Pedido

- Sumir com a palavra e as teclas REHEARSE.
- O CUE passa a ter dois modos. Procurando som (ex.: na aba Drops), o CUE não pode mandar nada para o público.

## Proposta

| Modo (nome na interface) | Fone | Público |
| --- | --- | --- |
| **CUE ONLY** | ouve | não ouve nada daquela fonte (o resto da mix segue) |
| **CUE + MAIN** | ouve | continua ouvindo (o CUE de hoje) |

- Um seletor ONLY / + MAIN junto da tecla CUE, sempre visível.
- Padrão sugerido: **ONLY**; a app lembra a última escolha.

## Regra de audition (decidida pelo Henrique)

Ouvir um som enquanto se está procurando (browsing) só é permitido **em CUE** e **com fone configurado e conectado** (inclui o split nos canais 3-4).

- Fora disso: **não toca nada** e a app avisa o que falta.
- **Nunca** cair para a mix.
- Se o fone for desconectado durante uma audition, ela para.
- Disparar um pad ou o FIRE na performance não é audition: segue o modo do CUE.

## Como está hoje

- **CUE do Dub Box:** fone e público (`togglePfl`, `src/engine/dubbox.ts`).
- **REHEARSE:** só o fone (`setRehearse`: fecha `toMaster`). É o comportamento do CUE ONLY.
- **Audition** (`sampler.previewBuffer`: aba Drops e My sounds; `sampler.preview`: efeitos na aba Sampler): vai só para o fone se houver um; **sem fone, vai para a mix**.
- **Fone desconectado:** `mixer.applyWanted` zera `hpDevice`, e a audition passa a sair na mix.

## Onde está o REHEARSE

| Lugar | Arquivo |
| --- | --- |
| Tecla na página DUB (modo PRO) | `src/components/CentrePages.tsx` |
| Tecla Rehearse / Rehearsing na aba Dub Box | `src/components/DubBoxPanel.tsx` |
| Chave REHEARSE (PHONES ONLY) no controle pelo telefone | `src/remotePanels.ts` |
| Estado `rehearse` e `setRehearse` (vira o modo do CUE) | `src/engine/dubbox.ts` |
| Classe na faixa do Dub Box (componente sem uso) | `src/components/MixerView.tsx` |
| Estilos (8 linhas com o nome) | `src/styles.css` |
| Menção no handoff da página DUB | `docs/HANDOFF-DUB-PAGE.md` |

## Ao implementar

- Trazer antes a `main`: a 0.7.3 refez a aba Drops (`DropsPanel.tsx`).
- Conferir de ouvido, com fone configurado: Dub Box, pads e drops em CUE ONLY não saem no público.
- `CentrePages.tsx`, `dubbox.ts` e `styles.css` são arquivos grandes: avisar o Rafael.
