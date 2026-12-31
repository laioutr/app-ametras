# @laioutr/app-ametras

Connects Ametras MÖVE to a [Laioutr](https://laioutr.com) project. It is one package: its settings and its tasks, which run
on Laioutr Cloud. There is no service, database or admin of its own.

**In the making.** It brings MÖVE's products, categories, prices and stock into Productr, hands Checkoutr's orders over to MÖVE
and takes their shipments back. Nothing of it has run against a real MÖVE yet.

## Setting it up

1. Install the app in an environment on Laioutr Cloud. Tasks run nowhere else.
2. Fill in its settings under the environment's Configuration and deploy.
3. Open Tasks and run `ametras.check-connection`. It changes nothing on any side and names what does not answer.
4. For the products, run `ametras.sync-products` with `everything`, then `ametras.sync-prices` with `everything`, then
   `ametras.sync-stock`. After that they run by themselves.

### Taking it out

Removing the app stops its tasks with the next deployment. **Its tokens stay valid until they end**: revoke the ones you made
for it, in Productr and in Checkoutr under API access. What it wrote stays in Productr, Checkoutr and MÖVE; orders it has not
handed over are yours to enter in MÖVE. Best remove it once those it has are shipped: Checkoutr hears of no shipment after
that, the buyer gets no tracking number, and money taken at shipment has to be captured on the order's page before the
authorisation ends.

## Products

`ametras.sync-products` runs every hour once the settings hold the **Article service address** and a **Family**. It asks the shop
service of MÖVE's Artikelmanager (EXT_11.04, version 4) for the articles of the store changed in the last three hours, and at
01:35 and 04:35 for all of them.

- **An article is a product of its own**, with the SKU `0001234-01` and the code `ametras-0001234-01`. The versions of one number
  are not put together as variants: MÖVE does not say what they differ in. Do not put several articles into one product in
  Productr either: each would write its own name to it, and one no longer sold takes the whole product off sale. This holds
  for products that were in Productr before, too.
- **A variant that has the SKU already is taken over**, not made again.
- **A value goes to the attribute of the same key** in the family of the settings; one without is left out. Fields of MÖVE's own
  are called as in its document: `brand`, `modelName`, `normalDeliveryTime`, `countOfPackages`, `supplierArticleNumber`,
  `freeShipping`, `season` and so on; the first name is `name`, the others `articleName2` and `articleName3`.
- **Texts, properties and measures have the names the retailer gave them**, such as `Produktbeschreibung`, `Farbe` or
  `Aufstellmaß width`. The setting **Attributes** says where they go; the log of each run lists those without a place.
- **MÖVE names no unit of a measure**: it is taken in the unit of the attribute.
- **A value a person set in Productr stays in front**, as with every connected system. Whether a product is on sale is MÖVE's
  alone: one switched off by hand in Productr is on again after the next night. Take it out of the shop in MÖVE.
- **Switched off, never deleted**: an article taken out of the shop, deleted, only shown online or sold after advice.
- **You may move a product to another family.** It then gets the values both families have an attribute for.
- **The categories** are one tree with the key `ametras`. Productr hands out a tree up to a size of some hundred categories; past
  it the run fails for the categories and takes the articles over all the same. One MÖVE no longer has stays: remove it by hand.
- **What MÖVE empties stays in Productr**: a text it no longer has, or the last category of an article.
- **An EAN is taken for a new article only**; correct a changed one in Productr. Where another SKU has the EAN already, the
  article becomes a second product without it, and the log names it.
- **A text that is in none of the project's languages is left out** and named in the log.
- **A run has 45 minutes**, and fails where they are not enough. How many articles that is has not been measured.
- **The run fails for an article Productr does not switch off**, after all others: it is still on sale.
- **Not brought yet**: pictures, as Productr's import takes no address of one, and relations between articles.

## Prices

`ametras.sync-prices` runs every hour once the settings name a price list, and at 00:05 and 05:05 for every article, since MÖVE's
prices begin and end at midnight. A price that begins at midnight is therefore in the shop some minutes later, more in a
large shop. An advertised price ends at midnight by itself, so between two of them in a row the regular price is charged for
that time.

- **MÖVE's sales price** goes to **Price list**, its **advertised price** to **Sale price list** with the day it ends, its UVP to
  **Recommended price list**. The second sales price, the label price and the price for goods taken home are not taken over.
- **MÖVE says neither the currency nor whether tax is in a price.** The currency is the one of the settings, the tax what the
  price list in Productr says. Compare the first product.
- **Use the lists for MÖVE alone.** An advertised price MÖVE no longer has is removed from its list, a UVP at the next
  midnight. One a person set on Productr's pages stays until MÖVE has one itself; one that came by a file import is removed
  as well, since Productr does not tell the two apart. On every list the last write counts.
- **Of several periods for one day the one that began last counts**, also over an advertised one. The log names such articles.
- **How many articles a run gets through is not measured yet.** It has 45 minutes, begins with the same articles each time and
  fails where they are not enough: those behind then keep old prices. Watch the first night of a shop with more than some ten
  thousand articles.
- **A new article has its price after the next midnight at the latest**, or once the task runs with `everything`.
- **A price is never rounded.** One with more decimals than the currency has, such as `8.395`, is one that cannot be read.
- **The run fails for a price it cannot read, one MÖVE does not have for today or one Productr refuses**, after all others. The log names each.

### What only a real MÖVE can tell

Its document does not say these, so they are to be seen first: whether pages count from 0 or 1 (both work), whether
MÖVE refuses to answer where nothing changed (each hour without a change would then fail), whether an article
that never changed is among the changes since 1970, whether one deleted for good in MÖVE is still reported (if not, it stays on
sale until a person switches it off), whether periods overlap, whether it refuses a page for one
article it cannot read (the run then fails, except for one alone on the last page, where the log says that a page was refused), whether it hands out small pages
(where it refuses both those and pages behind the end, every run fails, though it has taken over what it read), how long it takes
for a call (an hour with few changes needs up to 7, or 30 where MÖVE refuses pages behind the end), whether the last day of a period still counts (it is taken so), and
how an address inside its network is reached: the service has no sign-in of its own, so put a gateway with `https://` in front.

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
  again for them one by one: with very many of them, the articles behind them may never be reached.
- **What a store fills stays as it is when MÖVE has no stock of any article there**, as after a mistyped number, and the run
  fails so that you hear of it. When MÖVE stops answering, the run ends and what it has not
  reached stays as it is. An answer that was lost is asked for again in the same run, in smaller parts, up to 20 lost
  answers more.
- **An article MÖVE refuses to answer for or is always too slow for, one whose quantity cannot be read and one Productr refuses keep their stock**, and
  every run fails until that is settled. The log names them, 50 for each reason.
- **Sell by this stock only while the orders go to MÖVE.** Its quantity does not know them otherwise.
- **Productr keeps an open order's units back until they are shipped.** Where MÖVE takes them off as well, a little less is
  sold than there is until then. Whether it does has to be seen on a real MÖVE.
- The Productr token needs the scopes `files:read`, `files:write`, `products:read` and `stock:read`.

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
  shipment was reported; the shipment of a contract two orders name. The log names them. Checkoutr has no
  place to enter a shipment by hand: tell the buyer yourself, and capture on the order's page what is taken at shipment.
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

The hook `ametras:product` does the same for an article before it goes to Productr. `article` is what MÖVE sent, `row` the row of
Productr's import by its columns:

```ts
nitro.hooks.hook('ametras:product', ({ row }) => {
  row.brand = 'Acme';
});
```

## Development

```bash
pnpm install
pnpm dev:prepare   # before lint and typecheck
pnpm test
```

Fixtures are invented. No address, code table or WSDL of a retailer belongs in this repository.
