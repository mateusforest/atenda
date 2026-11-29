# Ativar o checkout Stripe

A tela de mensalidades fica em `https://atendadot.com/checkout`. O plano inclui um agente por R$ 490 ao mês. Cada agente adicional custa R$ 190 ao mês.

1. Na conta Stripe da Atenda, escolha o sandbox. Em Meios de pagamento, habilite cartão e, caso oferecido à conta para assinaturas em reais, Pix Automático. A Stripe determina os métodos disponíveis para cada sessão.
2. No Workbench da Stripe, crie um destino para eventos **da própria conta** em `https://atendadot.com/api/stripe-webhook`. Use a versão de eventos `2026-11-18.endive`. Selecione `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`, `customer.subscription.updated` e `customer.subscription.deleted`.
3. Nas variáveis de ambiente do projeto Atenda na Vercel, configure `BILLING_ENV=sandbox`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY` e `STRIPE_WEBHOOK_SECRET`. A última é o segredo de assinatura do destino criado no passo 2. Use os campos protegidos para os dois segredos. Configure `ATENDA_PUBLIC_URL` para a origem HTTPS do portal e faça um novo deploy.
4. Com uma conta de teste confirmada na Atenda, conclua uma assinatura com um cartão de teste. Confira o recebimento de `invoice.paid`, o período pago no portal, a repetição segura do evento e o cancelamento. Para Pix Automático, valide também a autorização do mandato e a confirmação posterior da cobrança.
5. Para liberar cobranças reais, configure um destino no modo de produção da mesma conta, troque o conjunto completo de chaves, defina `BILLING_ENV=production` e publique novamente. Homologação e produção usam registros separados.
