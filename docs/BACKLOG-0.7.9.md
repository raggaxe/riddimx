# Backlog 0.7.9 — retorno do Rafael (21/12)

Estado: 0.7.9 publicada com lotes 1-3. Lote 4 feito na branch lote4-backing, sem commit; falta ouvir no app.

## Lote 1 — rápidos (só UI)
- [x] 1. Arco dos knobs: voltar para amarelo onde hoje está ciano (MIX). **Conflita com a regra "cor por função" do CLAUDE.md**: decidir se vale só para o arco ou para tudo do MIX.
- [x] 5. Isolador do MIXER: nome embaixo do knob (6 px), KILL ao lado; knobs de 24 px para caber as três linhas.
- [x] 7. Deck: tirar a tag IA.
- [x] 8. DUB, ajustes do FIRE e do DROP: trocar o ícone de onda pelo ícone de ajuste padrão.
- [x] 15. AUDIO IN: a tecla "Input" passa a se chamar ON / OFF.
- [x] 16. Dub Box: tirar o FIRE e o DROP repetidos do painel (o principal fica em cima); ali fica só a configuração.

## Lote 2 — padrões visuais
- [x] 2. Abas de baixo: bolinha de "em uso" (como nos pads STEMS e CUE) quando há efeito ligado. Principalmente DUB e STEMS.
- [x] 6. MIXER, faixas A e B: diferenciar GAIN e FILTER dos knobs de EQ.
- [x] 9. Pads com cara de MPC.
- [x] 12. Um fader só: hoje são 4 tipos (JAM MIX, STEMS, MASTER e DRUMS / 4 AUX).

## Lote 3 — mudanças maiores de tela
- [x] 10. DUB: juntar SOUND e SAMPLES num banco de pads só.
- [ ] 17. Dub FX e DROPS: melhorar os componentes do builder. **Falta dizer o que incomoda (quais componentes).**
- [x] 18. STEMS: inserir AUX como na JAM, clicando no número para editar os efeitos.
- [x] 19. JAM: abrir o piano roll numa janela solta, maior, com o transporte dentro.

## Lote 4 — áudio
- [x] 3. BACKING: entrar no fluxo de carregamento e validação. Hoje a faixa fica verde e vai para o deck sem a opção BACKING enquanto a separação ainda está em 8%.
- [x] 4. BACKING não separa direito: revisar o modelo (UVR_MDXNET_KARA_2) e testar com música real. Achado: o modelo e o STFT estavam certos (teste de ida e volta a -74 dB); o problema era a reamostragem linear (48k↔44.1k), que deixava o LEAD ~8 dB mais abafado nos agudos e LEAD+BACKING sem fechar com o VOCAL. Agora reamostra com filtro, zera as 3 faixas graves como o UVR, e as separações antigas são refeitas (tag `UVR_MDXNET_KARA_2/2`).

## Para definir
- [~] 11. (página EXTENSIONS pronta, sem formato de extensão ainda) Área de EXTENSIONS: levantar quais funções viram extensão (rascunho primeiro).
- [ ] 13. "Session terminar com mapping": entender o que é (mapeamento MIDI da sessão?).
- [ ] 14. Instrumentos da JAM com os AUX: o Henrique escreve.

## Depois do lote 4

- [x] JAM: aba sempre visível; ferramentas em trilhos escuros à direita.
- [x] Settings no design system (lista, cabeçalho à esquerda); páginas SKINS e EXTENSIONS.
- [x] Skin Light (beta, por inversão). Falta: Light desenhado por tokens, Console 3D, Club layout, formato de extensão; DECKS e CONTROLS ainda com o visual antigo por dentro.
