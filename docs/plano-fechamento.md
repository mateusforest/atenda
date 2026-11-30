# Plano de fechamento da Atenda

Base da validação em 30/11/2026 — commit local `d1d205b`, branch `codex/atenda-versao-candidata`. A publicação depende da validação da prévia pelo responsável pela Atenda.

## Sequência de execução

| Ordem | Frente | Situação e critério de conclusão |
| --- | --- | --- |
| 1 | Versão candidata | **Validada localmente.** Base consolidada com franquia, Captação, identidade e recuperação em português. `node --test` passou com 184 testes. |
| 2 | Acesso, segurança e privacidade | **Parcial.** Cadastro, confirmação e recuperação passaram no portal no ar, e o novo modelo em português está no código local. Conferir na prévia o novo e-mail e a recuperação. Validar o firewall, a proteção do cadastro e o acesso administrativo no ambiente de teste. Preencher os dados pendentes e aprovar as minutas antes de colocá-las em vigor. |
| 3 | Cobrança e acesso dos Dots | **Caminho de sucesso validado no sandbox.** Adesão Pix e renovação de R$ 490,00 pagas na Stripe. O evento real da renovação foi processado pela Atenda localmente. Falta validar na prévia a entrega do webhook, a falha e recuperação da cobrança e a atualização do acesso dos Dots. |
| 4 | WhatsApp e equipe | **Parcial.** Builds `linux/amd64` do gateway e do conector aprovados em VM descartável com Docker. Passaram quatro testes de runtime do gateway e 36 testes no contêiner do conector. A simulação integrada passou da Mesa ao teto de IA, fila com histórico, resposta humana, aviso ao n8n e retomada pelo Luna. Falta o pareamento e a troca de mensagens entre aparelhos de teste, além da confirmação de entrega do e-mail da equipe. |
| 5 | Prévia e liberação | Depois dos bloqueios funcionais, revisar os dois pontos visuais abaixo. Rodar a jornada com conta de teste e registrar a versão do portal, a imagem do gateway e o procedimento de reversão. Aguardar aprovação da prévia para publicar. |

Depois da jornada principal, retomar a integração com o Editor MF e os ajustes isolados.

## Dois pontos de revisão visual

1. **Cadastro, recuperação e checkout.** Conferir no celular e no desktop se o usuário entende o próximo passo e o valor mensal. Verificar o retorno do Pix em processamento, a confirmação ou a recuperação de cobrança e o e-mail em português.
2. **Visão geral, Escritório e Conversas.** Conferir no celular e no desktop se a equipe identifica qual Dot está atendendo, quando alguém precisa agir e onde abrir o histórico para assumir.

## Evidência da renovação Pix

- A Stripe registrou `payment_intent.processing`, `payment_intent.succeeded` e `invoice.paid` para a renovação. Entre processamento e sucesso decorreram cerca de três minutos pelos horários dos eventos. O relógio do sandbox estava avançado para validar o ciclo de cobrança e a etapa assíncrona do Pix.
- A fatura `in_1UhKqS5g8f8P1QgNSZEY3Ihk` tem motivo `subscription_cycle`, moeda BRL e `amount_paid=49000`. [Fatura no sandbox](https://dashboard.stripe.com/acct_1UaG9J5g8f8P1QgN/test/invoices/in_1UhKqS5g8f8P1QgNSZEY3Ihk)
- `syncStripeContract` reconheceu a fatura como paga usando os dados originais. `stripeEvent` processou o evento da Stripe em armazenamento de teste e manteve uma única fatura ao receber o mesmo evento duas vezes. Para o teste do webhook, foi retirado localmente o sufixo usado na referência do checkout isolado, reproduzindo o UUID que o portal usa. A entrega HTTP do webhook à prévia ainda faz parte da etapa 3.

## Ambiente do WhatsApp de teste

Use uma sessão e números de teste, volumes novos e um projeto Supabase separado. Defina `ATENDA_WORKER_PORTAL_URL` com a origem do portal de teste no Compose do conector e no `notices.env` do n8n. Use apenas as credenciais desse ambiente. O teste de runtime usa o gateway compilado com armazenamento e transporte simulados. A simulação da fila usa o conector, SQLite e n8n, com entrega de WhatsApp e e-mail substituída por fixtures.

Imagens geradas e testadas localmente na VM, sem envio a um registro. Gateway `sha256:b88687f139affdf8d81c8851d229166b34e9f854e66000ff526bb0b2a64315a3`. Conector do commit `ede5b6a` `sha256:ecf049884384ad38d0622bff63b9c278c1c7fbda11d6a7a0b6e4eb290bc5793b`.
