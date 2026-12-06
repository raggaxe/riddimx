# Plano: MY VOICE (clonar a própria voz nos Drops)

Status: plano, nada construído (2026-12-03).

## Objetivo

O DJ grava a própria voz uma vez e, depois, digita qualquer frase ("Pull up selecta!", "RiddimX sound!") e o app fala com a voz dele. O resultado entra no mesmo caminho dos Drops de hoje: estilo (MC, Dub, Giant…), knobs, My drops, pad, WAV.

Tudo roda no Mac, sem conta e sem nuvem, como os stems.

## Como fica para o usuário

1. Na aba Drops, a fonte ganha uma quarta opção: **TYPE · RECORD · FROM A TRACK · MY VOICE**.
2. Primeira vez em MY VOICE: tela **Train my voice**.
   - Aviso curto: "Only your own voice, or one you have permission to use."
   - Caixa de confirmação: "This is my voice" (obrigatória).
   - O app mostra 5 frases curtas para ler em voz alta (cerca de 30 a 60 segundos no total), grava cada uma, mostra o nível e deixa regravar.
   - Opção de carregar áudios já gravados (WAV/MP3, só voz, sem música).
   - Botão **SAVE VOICE**: o app limpa os trechos (corta silêncio e normaliza) e guarda a voz com um nome ("Rafa").
3. Depois disso: escolher a voz, digitar a frase e clicar **MAKE**. Mostra o andamento ("Making the voice… 40%") e toca o resultado com o estilo escolhido.
4. Vozes salvas: renomear, apagar, gravar de novo. Elas ficam só neste Mac.

## Modelo: candidatos

Precisa ser: clonagem por amostra curta (sem treinar horas), português do Brasil bom, licença que permite uso comercial e tamanho razoável.

| Modelo | Licença | Português | Observação |
| --- | --- | --- | --- |
| Chatterbox Multilingual (Resemble AI) | MIT (card do Hugging Face) | Sim; há checkpoint `pt-br` | Clona com ~10 s de áudio. Põe marca d'água inaudível no áudio gerado. |
| Qwen3-TTS (Alibaba) | Apache-2.0, código e pesos | Português (não diz se é do Brasil) | Clona com ~3 s. Tamanhos 0.6B e 1.7B. |
| dots.tts | Apache-2.0 (segundo blogs) | Português, entre 24 línguas | Menos conhecido; confirmar licença no repositório. |
| XTTS-v2 (Coqui) | Pesos só para uso não comercial | Sim | **Fora**: o app é distribuído. |
| Kokoro | Apache-2.0 | Tem vozes pt-BR | **Fora**: não clona, só vozes prontas. |

As licenças acima vieram de buscas. Antes de escolher, ler o arquivo de licença no repositório oficial de cada modelo e do checkpoint pt-BR específico.

## Arquitetura

Mesmo caminho dos stems:

- **Preferido:** modelo em ONNX rodando num Web Worker com `onnxruntime-web` (WebGPU), como `src/engine/ai/stems.worker.ts`. Não instala nada no Mac.
  - Arquivos: `src/engine/ai/voice.worker.ts`, `src/engine/ai/voice.ts` (fila, andamento, cancelamento).
- **Se o modelo não exportar bem para ONNX:** binário nativo em `electron/bin/` (como o whisper), chamado pelo `electron/main.cjs` por IPC.
- **Entrada da voz:** os trechos limpos viram um áudio de referência (ou embedding do falante, se o modelo usar). Guardado em IndexedDB (como `src/engine/mydrops.ts`) ou na pasta de dados do app. Nunca sai do Mac.
- **Saída:** `AudioBuffer`, que entra no mesmo ponto onde hoje entra o `speak()` do TYPE (`src/engine/drops.ts`). Estilos, knobs, salvar e exportar não mudam.
- **Download do modelo:** de algumas centenas de MB a mais de 1 GB, grande demais para vir no instalador. Baixar na primeira vez que a pessoa abrir MY VOICE, com barra de progresso e opção de apagar. Onde hospedar (GitHub Releases do projeto ou Hugging Face direto) é decisão de vocês dois.
- **Só no app de desktop**, como as vozes do Mac.

## Fases

1. **Teste dos modelos (1 a 2 dias), sem mexer no app.**
   - Script na scratchpad com Chatterbox pt-BR e Qwen3-TTS: a mesma referência da sua voz (30 s) e 10 frases de drop.
   - Medir: parecido com você? Sotaque brasileiro? Tempo para gerar uma frase de 3 s no seu Mac? Tamanho? Exporta para ONNX?
   - Você ouve e escolhe.
2. **Motor:** worker (ou binário), download do modelo, gerar a partir de texto e referência. Teste com frase fixa.
3. **Tela Train my voice:** frases guia, gravação, limpeza, salvar e gerenciar vozes.
4. **MY VOICE nos Drops:** fonte nova, voz, frase e MAKE, ligado aos estilos.
5. **Acabamento:** cancelar no meio, mensagens de erro (sem espaço em disco, sem WebGPU), layout em 1440×900 e 1280×800, `npm run build`.

## Riscos

- **Qualidade em português do Brasil:** sotaque pode sair de Portugal ou "estrangeiro". A fase 1 existe para isso.
- **Velocidade:** em CPU pode levar vários segundos por frase. Ok para drops (gera antes, toca depois); não serve para ao vivo.
- **ONNX:** nem todo modelo exporta fácil. Plano B é o binário nativo, mais trabalho de empacotamento (arm64 e x64).
- **Gritos de MC:** modelos de TTS falam "certinho". A energia de MC vem dos estilos (drive, eco, pitch) e talvez de gravar a referência já no tom de MC.

## Uso responsável

- Clonar só a própria voz ou com permissão: confirmação obrigatória na tela de treino.
- Não oferecer vozes de famosos nem importar "vozes prontas" de terceiros.
- Se o modelo põe marca d'água (Chatterbox põe), manter.
- Nada de voz ou áudio vai para servidor.

## Decisões pendentes

- Qual modelo, depois de ouvir a fase 1.
- Onde hospedar o download do modelo.
- Se vale a pena para a outra pessoa do projeto (combinar antes de mexer em `src/components/DropsPanel.tsx` e `src/engine/drops.ts`).
