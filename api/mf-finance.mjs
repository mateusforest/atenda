import { timingSafeEqual } from 'node:crypto';
import { stripeClient } from '../lib/stripe-billing.mjs';
import { billingConfig } from '../lib/subscriptions.mjs';
import { atendaRecurring } from '../lib/mf-recurring.mjs';

export default async function handler(req, res) {
  const key = process.env.MF_ATENDA_FINANCE_TOKEN;
  const supplied = Buffer.from(req.headers.authorization || '');
  const expected = Buffer.from('Bearer ' + (key || ''));
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') return res.status(405).end();
  if (!key || key.length < 32 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return res.status(401).end();
  }
  try {
    if (billingConfig().environment !== 'production') return res.status(503).end();
    const stripe = stripeClient();
    // A partial recurring result never replaces or invalidates the paid-invoice totals.
    let timeout;
    const recurringRead = Promise.race([
      atendaRecurring(stripe).catch(() => null),
      new Promise(resolve => { timeout = setTimeout(() => resolve(null), 6500); })
    ]).finally(() => clearTimeout(timeout));
    const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' });
    const month = calendar.format(new Date());
    let paidCents = 0;
    let monthCents = 0;
    let payments = 0;
    for await (const invoice of stripe.invoices.list({ status: 'paid', limit: 100 })) {
      if (!invoice.livemode || invoice.currency !== 'brl' || invoice.amount_paid <= 0 ||
          invoice.parent?.subscription_details?.metadata?.app !== 'atenda') continue;
      for await (const payment of stripe.invoicePayments.list({ invoice: invoice.id, status: 'paid', limit: 100 })) {
        if (!payment.livemode || payment.currency !== 'brl' || !Number.isSafeInteger(payment.amount_paid) ||
            payment.amount_paid <= 0 || !['payment_intent', 'charge'].includes(payment.payment?.type)) continue;
        paidCents += payment.amount_paid;
        payments++;
        const paidAt = payment.status_transitions?.paid_at;
        if (paidAt && calendar.format(new Date(paidAt * 1000)) === month) monthCents += payment.amount_paid;
      }
    }
    return res.status(200).json({ paidCents, monthCents, payments, capturedAt: new Date().toISOString(), recurring: await recurringRead });
  } catch {
    return res.status(503).end();
  }
}

