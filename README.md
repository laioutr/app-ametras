# @laioutr/app-ametras

Connects Ametras MÖVE to a [Laioutr](https://laioutr.com) project. It is one package: its settings and its tasks, which run
on Laioutr Cloud. There is no service, database or admin of its own.

**In the making.** So far it hands Checkoutr's orders over to MÖVE. Their status and the stock follow. Nothing of it has run against a real
MÖVE yet.

## Setting it up

1. Install the app in an environment on Laioutr Cloud. Tasks run nowhere else.
2. Fill in its settings under the environment's Configuration and deploy.
3. Open Tasks and run `ametras.check-connection`. It changes nothing on any side and names what does not answer.

## Orders

`ametras.hand-over-orders` runs every 5 minutes once the settings hold a Checkoutr token and **Orders from**. It takes the
paid orders placed since then and books each as a sales contract: a guest customer, the contract's head, the delivery
address where it differs, the positions, the payment and MÖVE's own final check.

- **An article is found by the variant's SKU in Productr**, which must be MÖVE's article and version: `0001234-01`.
- **Prices are what the buyer paid**, tax included and discounts taken off. Shipping costs are a position of the article in
  the settings.
- **An order MÖVE would book wrongly is not begun**: a name, street or city over 30 letters, a letter MÖVE cannot store, an
  article or a code that is missing, several delivery addresses, another currency, a refund beyond its cancelled units. The log says why, and the next run tries again.
- **Not handed over yet**: orders the buyer collects, and orders whose payment is only taken at shipment. The checkout asks for no salutation, so every buyer gets the one in the
  settings. The reference of a payment goes along up to 25 characters, all MÖVE stores.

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

## Development

```bash
pnpm install
pnpm dev:prepare   # before lint and typecheck
pnpm test
```

Fixtures are invented. No address, code table or WSDL of a retailer belongs in this repository.
