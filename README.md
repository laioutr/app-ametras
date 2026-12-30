# @laioutr/app-ametras

Connects Ametras MÖVE to a [Laioutr](https://laioutr.com) project. It is one package: its settings and its tasks, which run
on Laioutr Cloud. There is no service, database or admin of its own.

**In the making.** So far it hands Checkoutr's orders over to MÖVE, takes their shipments back and brings MÖVE's stock into
Productr. Nothing of it has run against a real MÖVE yet.

## Setting it up

1. Install the app in an environment on Laioutr Cloud. Tasks run nowhere else.
2. Fill in its settings under the environment's Configuration and deploy.
3. Open Tasks and run `ametras.check-connection`. It changes nothing on any side and names what does not answer.

## Stock

`ametras.sync-stock` runs every 15 minutes once the settings name **Stores with stock**. It asks MÖVE what it can sell of
every variant in Productr whose SKU is an article (`0001234-01`), and writes what differs into the stock source of the
store.

- **The last write counts**: a quantity a person set in Productr at such a source is overwritten.
- Only whole units are counted, and none below zero. An article MÖVE does not know in a store it does know has none left.
- **Fill the source `default`.** Productr takes what an order ships off that source, whichever this task fills.
- **Up to about 10,000 products.** Productr is asked for the variants of each product, so a run takes about a minute for every
  600 of them, of the calls all systems of the project share. A run that takes longer skips the next one; one that does not
  get through in 40 minutes fails and says so. Thousands of articles MÖVE does not know take longer still, as it is asked
  again for them one by one.
- **What a store fills stays as it is when MÖVE has no stock of any article there**, as after a mistyped number, and the run
  fails so that you hear of it. When MÖVE stops answering, the run ends and what it has not
  reached stays as it is.
- **An article MÖVE refuses to answer for, one whose quantity cannot be read and one Productr refuses keep their stock**, and
  every run fails until that is settled. The log names them, 50 for each reason.
- **Sell by this stock only while the orders go to MÖVE.** Its quantity does not know them otherwise.
- **Productr keeps an open order's units back until they are shipped.** Where MÖVE takes them off as well, a little less is
  sold than there is until then. Whether it does has to be seen on a real MÖVE.
- The Productr token needs the scopes `files:read`, `files:write`, `products:read`, `stock:read` and `stock:write`.

## Orders

`ametras.hand-over-orders` runs every 5 minutes once the settings hold a Checkoutr token and **Orders from**. It takes the
paid orders placed since then and books each as a sales contract: a guest customer, the contract's head, the delivery
address where it differs, the positions, the payment and MÖVE's own final check.

- **An article is found by the variant's SKU in Productr**, which must be MÖVE's article and version: `0001234-01`.
- **Prices are what the buyer paid**, tax included and discounts taken off. Shipping costs are a position of the article in
  the settings.
- **An order MÖVE would book wrongly is not begun**: a name, street or city over 30 letters, a letter MÖVE cannot store, an
  article or a code that is missing, several delivery addresses, another currency, a refund beyond its cancelled units. The log says why, and the next run tries again.
- **Not handed over yet**: orders the buyer collects. The checkout asks for no salutation, so every buyer gets the one in the
  settings. The reference of a payment goes along up to 25 characters, all MÖVE stores.
- **Money taken at shipment**: MÖVE books such an order as paid at once, and Checkoutr takes the money when the shipment
  arrives there: of a card all of it, with the first parcel. An authorisation ends after some days, so do not sell goods with
  long delivery times this way.

### An order that waits for a person

MÖVE can neither take an order back nor recognise one it has. So an order that broke off is **never sent a second time**: the run fails, and its log names the order, how far it came and, if MÖVE gave one, the reference
`contract-type-customer`. Once three orders wait, no further one is begun.

Look the order up in MÖVE, then run the task once by hand:

| In MÖVE         | Do                                      | Input                                                                   |
| --------------- | --------------------------------------- | ----------------------------------------------------------------------- |
| It is there     | complete it from the step the log names | `inMoeve`: `1001=9001-1-501`                                            |
| It is not there | enter it there yourself                 | `inMoeve`: the same, or `1001` alone if its status need not be followed |

A run started while the scheduled one is at work is skipped: start it again a minute later. Several orders are written with
commas between them. Check each number: an order marked this way is off the list for good; the
log names each. **Do it within 48 hours.** Checkoutr keeps an order from being cancelled only that long, and one refunded
whole after it is no longer handed out, so nothing reminds you that MÖVE has it.

An order that cannot be sent makes the run fail too once it is a day old. Correct what the log names, or enter it in MÖVE
by hand and mark it the same way.

**Use a Checkoutr token in one environment only.** Two environments with the same one could each write an order.

### What becomes of an order

`ametras.sync-order-status` runs every hour. It looks up each order MÖVE has and Checkoutr still has to ship, and reports what
MÖVE dispatched, with its tracking numbers. The Checkoutr token needs the scope `fulfilments:write` for it, and must belong
to a system added for **every market**: Checkoutr lets others look back a month only.

- **It goes on while no orders are handed over**: emptying or moving **Orders from** stops new orders only.
- **Shipped** is a position whose day of dispatch is over, or with MÖVE's status 8 or 10. A shipment therefore reaches
  Checkoutr the day after. Positions are matched to the
  order's lines by their article, so an order entered in MÖVE by hand is followed too, if it was marked with its reference.
- **A cancellation is only reported.** The log names units one side cancelled and the other did not. Cancel them on the other
  side by hand: Checkoutr then gives the money back.
- **The run fails where money is at stake and only a person can help**, and its log names each order: a shipment that did not
  reach Checkoutr while the money is not taken yet, and units MÖVE still has to ship of an order cancelled, given back or no
  longer paid. Cancel those in MÖVE yourself. The run goes through all other orders first.
- **Not counted**: a position MÖVE calls partly shipped, as it does not say how much of it; goods that came back before their
  shipment was reported; the shipment of a contract two orders name. The log names them; enter the shipment in Checkoutr by
  hand.
- **A set ships as its own position says.** Its components are not looked at.
- **A tracking number that comes after its shipment** does not reach Checkoutr. MÖVE names no carrier, so none is passed on.
- **An order whose payment and state have not changed for a year** is no longer followed; a second part of a shipment is no
  such change. The log names it a month before.
- Returns are not taken over.
- A run that does not get through all orders in 50 minutes fails and says how many are left. Those not paid yet come first.

### A mapping of your own

A project changes an order before it goes to MÖVE with the hook `ametras:order` in a Nitro plugin:

```ts
import type {} from '@laioutr/app-ametras';

export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('ametras:order', ({ order, contract }) => {
    contract.head.additionalNotice = order.number;
  });
});
```

A position whose article the hook exchanges is not found again when it ships; the log says so.

## Development

```bash
pnpm install
pnpm dev:prepare   # before lint and typecheck
pnpm test
```

Fixtures are invented. No address, code table or WSDL of a retailer belongs in this repository.
