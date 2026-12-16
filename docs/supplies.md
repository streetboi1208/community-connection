# Supplies and Inventory

One inventory for every division: Branch and Operations Supplies, Marketing Swag, and any division an Administrator adds.
Separate from the points Rewards Store. Code: `src/modules/supplies.js`, `src/clover.js`, `public/mods/supplies.js`.

## How it works

- **Employees** order from More > Order Supplies (`#/supplies`) for a branch or a department. They see what's available, never costs.
- **Delivery day:** ordered Monday through Thursday, it arrives that Friday. Ordered Friday (or the weekend), it arrives the following Friday.
  If approval comes later, the date moves to the Friday after the approval. A Friday that is a Federal Reserve holiday is flagged.
- **Approval (defaults, change in Settings):**
  - Branch and Operations Supplies: everyone can order; the orderer's manager (HR reporting line) approves. No manager on file: the division's managers approve.
  - Marketing Swag: officers order; everyone with the Marketing role approves and manages it.
  - Nobody approves their own order. Administrators can approve anything. Optional "approve automatically under $X" per division (off).
- **Courier email:** every approved order is saved and emailed to the division's courier address(es). It lists the items, the branch or
  department, the delivery Friday, who ordered and approved, and how many are left of each item. While bank email is not turned on
  (see `docs/email-setup.md`), emails are kept as *held* and go out automatically once it is. "Courier email" on an order copies the text.
- **Stock:** placing an order holds the items; marking it **sent** takes them off the shelf; the branch taps **We got it** (or the team marks it delivered).
- **Restock (reorder history):** each vendor order records date, quantity, cost, vendor, PO, expected date (from the item's lead time) and the date received.
- **Low-stock alerts:** an item needs reordering when what's available reaches its reorder point, OR when, at the last 90 days' rate of use,
  it will run out before a restock could arrive (vendor lead time: 2 weeks, 6 weeks, 6 months...). Division managers get one notice; it resets after a restock.
- **Reports:** spend by branch, department, person, item, vendor and division; CSV of every order line.
- **Import:** CSV template (Division, Item, Category, Unit, Vendor, Vendor item number, Cost each, On hand, Reorder point, Reorder quantity, Vendor lead time, Most per order). Dry run first.
- **CNB's list (loaded once on deploy):** the 34 items from the current order form (Paper Supplies 12, Teller Supplies 18, Edible Consumables 3, US Flag), in Branch and Operations Supplies. Names only: vendor, cost, unit and counts still need filling in (edit, or Import with the same names to update).
- **Not counted yet:** items can be ordered with no limit and no alerts until someone counts the shelf, receives a restock, imports an On hand number, or links Clover. Then the count, holds and reorder alerts start.
- **Placeholders:** the 3 PLACEHOLDER items are removed automatically when CNB's list loads.

## Clover (optional, OFF by default)

Clover docs (checked Dec 16 2026):
- Items with stock: `GET /v3/merchants/{mId}/items?expand=itemStock` (money in cents). https://docs.clover.com/docs/querying-inventory, https://docs.clover.com/docs/managing-items-item-groups
- Create order + line items: `POST /v3/merchants/{mId}/orders`, `POST .../orders/{orderId}/line_items`. https://docs.clover.com/docs/creating-custom-orders
- Print: `POST /v3/merchants/{mId}/print_event {"orderRef":{"id":...}}` goes to "the firing device's order printer or, if none is available, to its onboard printer"; needs "Write orders". https://docs.clover.com/docs/printing-orders-rest-api
- Base URLs: `https://api.clover.com` (production, North America), `https://apisandbox.dev.clover.com` (sandbox). https://docs.clover.com/docs/making-rest-api-calls

Modes (Supplies > Settings, Administrators only):
- **Off** (default).
- **Read only:** link Clover items to supply items (or bring them in as new items). Linked items take their count and cost from Clover every hour. Only GET requests.
- **Read and print:** also creates a $0 Clover order (no payment, no customer) for each approved supplies order and prints it on the Clover order printer.

Render environment:
| Key | What |
|---|---|
| `CLOVER_MERCHANT_ID` | The bank's Clover merchant ID (13 characters, from the Clover dashboard) |
| `CLOVER_API_TOKEN` | API token with **Read inventory** (and **Write orders** for printing) |
| `CLOVER_BASE_URL` | Optional. Defaults to `https://api.clover.com`; use the sandbox URL to test |
| `CLOVER_ALLOW_WRITE` | `true` only after ISO and vendor review, to allow printing |

Before turning it on: ISO and vendor-management review (merchant services is a regulated bank system); confirm with the merchant services
provider whether a merchant-generated API token is allowed for production or a private Clover app (OAuth) is required; confirm
which device has the order printer; agree that $0 supply orders in Clover won't disturb merchant reporting.
