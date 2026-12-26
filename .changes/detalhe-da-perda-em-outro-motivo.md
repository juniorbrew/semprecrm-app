---
impacto: nada_mudou
secao: corrigido
titulo: Dá para explicar com as próprias palavras por que o negócio foi perdido
---

Na janela "Marcar como perdido", quem escolhia "Outro motivo" e escrevia um detalhe não conseguia confirmar: a tela dizia que o motivo não estava na lista do funil. Agora confirma, e o texto aparece na linha do tempo do negócio, como "Perdido — Outro motivo: Cliente desistiu por mudança de cidade". Vale no menu do cartão, ao arrastar, na página do negócio, na seleção de vários e no painel da conversa. Na seleção de vários, o negócio que já estava perdido fica como estava.

Nos relatórios o motivo continua contado como "Outro motivo". Quando o cliente do negócio é anonimizado (LGPD), o texto é apagado, inclusive o que for escrito depois. Quem integra pela API envia o texto no campo opcional `lost_reason_detail`.
