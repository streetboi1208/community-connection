'use strict';
// Clover connector for the supplies inventory (Dec 16 2026). OFF by default.
//
// Eddie keeps some inventory in Clover (merchant services) and doesn't want to enter anything twice. This file talks to
// the Clover REST API (v3) so the supplies store can:
//   read   pull Clover's items, costs and stock counts (Clover stays the master count for linked items)
//   print  ALSO create a $0 Clover order for each approved supplies order and send it to the Clover order printer
//
// Clover docs used (checked Dec 16 2026):
//   Base URLs: https://api.clover.com (production, North America), https://apisandbox.dev.clover.com (sandbox)
//     https://docs.clover.com/docs/making-rest-api-calls
//   Items with stock: GET /v3/merchants/{mId}/items?expand=itemStock  (money is in cents)
//     https://docs.clover.com/docs/managing-items-item-groups, https://docs.clover.com/docs/querying-inventory
//   Create order + line items: POST /v3/merchants/{mId}/orders, POST /v3/merchants/{mId}/orders/{orderId}/line_items
//     https://docs.clover.com/docs/creating-custom-orders
//   Print an order: POST /v3/merchants/{mId}/print_event {"orderRef":{"id":...}}. "routed to the firing device's order
//     printer or, if none is available, to its onboard printer." Needs the "Write orders" permission.
//     https://docs.clover.com/docs/printing-orders-rest-api
//
// Safety rules (merchant services is a regulated bank system; ISO and vendor review come first):
//   - Nothing happens unless CLOVER_MERCHANT_ID and CLOVER_API_TOKEN are set in Render AND an Administrator turns the
//     connector on in Supplies > Settings. "print" also needs CLOVER_ALLOW_WRITE=true in Render (a second lock).
//   - Read mode only ever sends GET requests.
//   - Orders created in print mode are $0 custom line items with no payment and no customer: they exist only so the
//     Clover device prints a ticket.
//   - The token is never shown, logged or sent to the browser.
const env = k => String(process.env[k] || '').trim();

function config() {
  const base = (env('CLOVER_BASE_URL') || 'https://api.clover.com').replace(/\/+$/, '');
  const missing = ['CLOVER_MERCHANT_ID', 'CLOVER_API_TOKEN'].filter(k => !env(k));
  return {
    base, merchant: env('CLOVER_MERCHANT_ID'), configured: !missing.length, missing,
    writeAllowed: env('CLOVER_ALLOW_WRITE').toLowerCase() === 'true',
    sandbox: /sandbox/.test(base)
  };
}
// What the admin screen may see: no token.
const publicConfig = () => { const c = config(); return { configured: c.configured, missing: c.missing, writeAllowed: c.writeAllowed, sandbox: c.sandbox, merchantSet: !!c.merchant }; };

let fetchImpl = (...a) => fetch(...a);
const _setFetch = f => { fetchImpl = f; };

async function call(method, path, body) {
  const c = config();
  if (!c.configured) throw new Error('Clover is not set up. Add CLOVER_MERCHANT_ID and CLOVER_API_TOKEN in Render.');
  if (method !== 'GET' && !c.writeAllowed) throw new Error('Clover is read-only. Printing needs CLOVER_ALLOW_WRITE=true in Render.');
  const r = await fetchImpl(`${c.base}/v3/merchants/${encodeURIComponent(c.merchant)}${path}`, {
    method, headers: { authorization: `Bearer ${env('CLOVER_API_TOKEN')}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const why = r.status === 401 ? ' The API token was refused: check it in Render.' : r.status === 403 ? ' The token is missing a permission (Read inventory, or Write orders for printing).' : r.status === 429 ? ' Clover asked us to slow down. Try again in a minute.' : '';
    throw new Error(`Clover answered ${r.status}.${why}`);
  }
  return d;
}

// Every inventory item with its stock count. Clover money is in cents; quantity can be a decimal.
async function items() {
  const out = [];
  for (let offset = 0; offset < 10000; offset += 1000) {
    const d = await call('GET', `/items?expand=itemStock,categories&limit=1000&offset=${offset}`);
    const list = Array.isArray(d.elements) ? d.elements : [];
    for (const it of list) {
      const qty = it.itemStock && it.itemStock.quantity != null ? Number(it.itemStock.quantity) : (it.stockCount != null ? Number(it.stockCount) : null);
      out.push({
        id: String(it.id), name: String(it.name || ''), sku: it.sku || it.code || null,
        price: it.price != null ? Number(it.price) / 100 : null,
        cost: it.cost != null ? Number(it.cost) / 100 : null,
        quantity: Number.isFinite(qty) ? qty : null,
        category: it.categories && Array.isArray(it.categories.elements) && it.categories.elements[0] ? String(it.categories.elements[0].name || '') : null,
        hidden: !!it.hidden
      });
    }
    if (list.length < 1000) break;
  }
  return out;
}

// A $0 Clover order that lists the supplies, then a print event so the order printer prints it.
// lines: [{ name, qty }]. note: one line with the branch, who ordered and the delivery date.
async function printOrder({ title, note, lines }) {
  const order = await call('POST', '/orders', { state: 'open', title: String(title).slice(0, 100), note: String(note).slice(0, 255) });
  for (const l of lines) {
    await call('POST', `/orders/${encodeURIComponent(order.id)}/line_items`, { name: `${l.qty} x ${l.name}`.slice(0, 127), price: 0, note: l.note ? String(l.note).slice(0, 255) : undefined });
  }
  const ev = await call('POST', '/print_event', { orderRef: { id: order.id } });
  return { orderId: String(order.id), printId: ev && ev.id ? String(ev.id) : null, state: ev && ev.state ? String(ev.state) : null };
}

module.exports = { config, publicConfig, items, printOrder, _setFetch };
