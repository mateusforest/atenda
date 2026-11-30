# Atenda: teste antes de abrir ao público

Use uma conta e dois números sob controle da equipe. Não use um número que já esteja atendendo clientes para experimentar configurações. Não crie cobrança em produção como teste.

| Etapa | Critério para aprovar |
| --- | --- |
| Acesso | O cadastro/convite chega à caixa de teste, a confirmação abre o domínio esperado e a conta entra no portal. |
| WhatsApp real | O QR aparece, o número de teste é pareado e o portal identifica que o WhatsApp está conectado. |
| Resposta do Dot | Com um Dot habilitado em uma conta de teste autorizada, uma mensagem de outro número controlado aparece no painel e recebe uma só resposta. |
| Repasse | Em nova conversa de teste, pedir um atendente gera um registro na fila da equipe e, quando habilitado, um só aviso no WhatsApp. A equipe consegue localizar o atendimento. |
| Desconexão | No número de teste, conferir que o portal mostra desconexão e oferece QR quando o canal permite. |
| Checkout | Com Stripe sandbox e dados de teste, conferir assinatura, confirmação por webhook e acesso. Depois de confirmar que não usa chaves de produção, conferir o adicional de Captação separadamente, se ele fizer parte da versão. |

O status do conector deve vir da VPS que está atendendo esse número. A Vercel em estado READY não prova que a VPS está com a versão nova. Se o repasse não aparecer ou duplicar, anote o horário e pare o teste para conferir a versão e o histórico. Um resultado local ou simulado não aprova essa parte da produção.

Se acesso, QR, resposta e repasse passarem, a conta de teste está pronta para apresentar o fluxo de atendimento. Só habilite cobrança pública após validar o checkout em ambiente isolado e conferir o que o plano realmente entrega.
