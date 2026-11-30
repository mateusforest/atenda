(() => {
  const cards = new Map([...document.querySelectorAll('[data-sale-pending]')].map(pending => {
    const card = pending.closest('[data-campaign]');
    return [card.dataset.campaign, {card, pending}];
  }));
  const notice = document.getElementById('editor-sale-notice');

  async function updateSales() {
    if (!cards.size) return;
    try {
      const query = new URLSearchParams({ids:[...cards.keys()].join(',')});
      const response = await fetch('/editor-mf-local/sales?' + query, {signal:AbortSignal.timeout(5000)});
      if (!response.ok) return;
      for (const sale of await response.json()) {
        const entry = cards.get(sale.id);
        if (!entry) continue;
        const {card, pending} = entry;
        card.querySelector('[data-sale-status]').textContent = 'Vendas · 1 venda de teste no Editor MF · ' + sale.amount;
        pending.insertAdjacentHTML('afterend', sale.html);
        pending.remove();
        cards.delete(sale.id);
        notice.textContent = 'O Dot de Pós-venda assumiu o acompanhamento de ' + card.querySelector('h2').textContent + '.';
      }
    } catch {
      // A próxima consulta recupera as vendas já registradas no servidor.
    } finally {
      if (cards.size) setTimeout(updateSales, 1500);
    }
  }
  updateSales();
})();
