// Reads Stripe only. Report contracted recurring BRL at listed prices, not net receipts.
export async function atendaRecurring(stripe) {
  let mrrCents = 0;
  const customers = new Set(), contracts = new Set();
  for await (const sub of stripe.subscriptions.list({status:'active',limit:100},{timeout:4000,maxNetworkRetries:0})) {
    if (sub.livemode !== true || sub.status !== 'active' || sub.metadata?.app !== 'atenda' ||
        sub.cancel_at_period_end || sub.cancel_at || sub.pause_collection) continue;
    const contract = sub.metadata.contract;
    const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
    if (typeof contract !== 'string' || !contract || !customer || contracts.has(contract) ||
        sub.items?.has_more || !Array.isArray(sub.items?.data) || !sub.items.data.length) {
      throw Error('Incomplete Atenda subscription coverage');
    }
    for (const item of sub.items.data) {
      const price = item.price;
      if (price?.currency !== 'brl' || price.recurring?.interval !== 'month' || price.recurring?.interval_count !== 1 ||
          price.recurring.usage_type !== 'licensed' || !Number.isSafeInteger(price.unit_amount) || price.unit_amount < 0 ||
          !Number.isSafeInteger(item.quantity) || item.quantity <= 0) throw Error('Unsupported Atenda price');
      mrrCents += price.unit_amount * item.quantity;
      if (!Number.isSafeInteger(mrrCents) || !Number.isSafeInteger(mrrCents * 12)) throw Error('Atenda recurring totals exceed precision');
    }
    contracts.add(contract);
    customers.add(customer);
  }
  return {mrrCents,arrCents:mrrCents*12,activeCustomers:customers.size,capturedAt:new Date().toISOString()};
}
