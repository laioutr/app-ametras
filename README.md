# Ametras MÖVE for Laioutr

[![Laioutr][laioutr-src]][laioutr-href]
[![npm version][npm-version-src]][npm-version-href]
[![License][license-src]][license-href]
[![Nuxt][nuxt-src]][nuxt-href]

A [Laioutr](https://laioutr.com) app that connects a furniture retailer's Ametras MÖVE system to a Laioutr storefront.
It holds no UI: it provides the data layer, and sections and blocks of other apps bind to it.

## Install

1. Add the package to the project and list it under `apps` in `laioutrrc.json`.
2. Fill in the settings in the Cockpit, under **Ametras MÖVE**. They are declared in `laioutr.manifest.json`.

## Settings

**Connection**

| Setting                       | Meaning                                                                     |
| ----------------------------- | --------------------------------------------------------------------------- |
| Gateway URL, Company id       | Where MÖVE answers and the company the storefront trades under. Required.   |
| Dialog name                   | The name MÖVE records on every request. Defaults to `Laioutr`.              |
| Default store key             | The MÖVE store a request without a store of its own is booked to. Required. |
| Currency                      | ISO 4217 code of every amount. Defaults to `EUR`.                           |
| Amounts carry a decimal point | For a MÖVE that writes 19.99 where others write 1999.                       |
| Gateway headers               | Secret. A JSON object of headers a gateway in front of MÖVE requires.       |
| Timeout in milliseconds       | Defaults to 8000.                                                           |

**Retailer setup**, each a JSON value except the choice `outstandingSign`: `features` (switch MÖVE features on or off; each is on unless set to `false`, except the newsletter, which is off until set to `true`), `mandatoryFields`
(fields an operation insists on), `codeMappings` (Laioutr identifiers to the retailer's MÖVE codes), `stores`
(warehouses and showrooms by MÖVE store key, with their storehouse letter and safety stock), `orderBlockCodes`
(MÖVE order-block values that mean "cannot be ordered", default `["J"]`), `handlingDays` (working days from stock
to dispatch per delivery type), `outstandingSign` (which sign of an order's bottom line is still open, default
`negative`), `scheduling` (which positions must be ready before an appointment can be booked), `customerCard` (the
operation, medium and origin a new customer card is issued with) and `appointments` (how often a request for delivery
dates may ask MÖVE, and the default day-time code), `addressLookup` (the country an address lookup searches by
default) and `newsletter` (the value of MÖVE's newsletter flag and the channels a subscription sets). The Cockpit shows
the expected shape beside each field.

The module refuses to start without a gateway URL and a company id. The `transport` module option set to
`fixtures` answers from synthetic data and is meant for development only; the playground uses it.

## Live stock

With the `stock` feature on (the default), the app reads stock live from MÖVE, one call per variant and at most five
at a time. Variant ids are MÖVE article ids, `NNNNNNN-NN`; any other id is left out with a warning.

| Token                                                         | What it carries                                                                         | Cached |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------ |
| `ProductVariant.availability`                                 | Status and quantity summed over the configured stores, net of each store's safety stock | 30 s   |
| `ametras/product-variant/stock-levels` → `StockLevel.base`    | Stock per configured store, id `<variant id>@<store key>`                               | 60 s   |
| `ametras/stock-level/stock-location` → `StockLocation.base`   | The store, from the `stores` setting, id `<store key>`                                  | 1 h    |
| `ProductVariant.ametrasReservations`, `ametrasStockHierarchy` | Reserved units; stock by MÖVE's debit hierarchy                                         | 60 s   |
| `ProductVariant.ametrasIncomingStock`                         | Purchase order positions with their delivery dates                                      | 10 min |

A variant is in stock while any is available, even under an order block. Without stock it is on backorder, since it
can be ordered from the supplier, unless one of the `orderBlockCodes` forbids ordering; then it is out of stock.

## Orders

With the `orders` feature on (the default), a signed-in customer sees their MÖVE sales contracts. The project's identity
provider names the customer through the Nitro hook `ametras:customer:resolve`; without it every order token answers
as unauthenticated. An order belongs to the customer only if MÖVE lists it for their customer number, so any other id
is not found. Nothing is cached: the data belongs to one visitor.

| Token                                                             | What it carries                                                                                 |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `ecommerce/order/all`, `ecommerce/order/by-id`                    | The customer's orders, newest first, id `<contract type>-<contract number>`                     |
| `Order.base`, `state`, `cost`, `addresses`                        | Number and placement time, status from MÖVE's order status, invoice total, billing and delivery |
| `Order.deliveries`                                                | One delivery per partial delivery: status, method, tracking, its own window, address and lines  |
| `Order.ametrasDetails`                                            | Deposit, open amount, financing, delivery block, place of dispatch and codes                    |
| `ecommerce/order/items` → `OrderItem.base`, `cost`, `fulfillment` | The positions, id `<order id>-<position number>`; a kitchen order lists none                    |
| `OrderItem.ametrasScheduling`                                     | Whether a delivery or pickup can be booked, booked dates and how exact the expected date is     |
| `ecommerce/order-item/product-variant`                            | The variant of an article position, id `NNNNNNN-NN`                                             |

`codeMappings.orderStatus`, `orderDeliveryStatus` and `positionStatus` replace the documented status meanings, and
`codeMappings.statusLabels` supplies the label an order shows; without one, none is shown. A position status 7 reads as
`delayed`, since its goods are not at the pickup location yet. A delivery's method is `local-delivery` for `C` and `F`
and `pickup` for `H` and `Z`, named by the `codeMappings.deliveryCode` key of its code. A pickup is addressed to the
store whose `dispatchKeys` list its delivery code and place-of-dispatch number, such as `H501`; `ametrasDetails` adds
that store's `openingHours`. A position can be scheduled when its goods are in and not yet dispatched, it is a delivery
(`C`, `F`) or pickup (`H`, `Z`) not yet booked, the order carries no delivery block `J`, and every position that ships
with it, by partial delivery or with `scheduling.scope: "order"` the whole order, is ready too; positions of a skipped
supplier or asset code do not count. `scheduling.excludeDeliveryBlocked: false` ignores the block, and
`scheduling.excludeBooked: false` lets a booked appointment be booked again.

## Appointments

With the `appointments` feature on (the default), a signed-in customer books the delivery or pickup of an order item
that `OrderItem.ametrasScheduling` marks as schedulable. Each action checks that the item belongs to the customer (any
other id is not found) and applies the scheduling rule again before it books anything; an item it holds back answers
`NotSchedulableError` (code `AMETRAS_NOT_SCHEDULABLE`).

| Action                               | What it does                                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `ametras/appointment/delivery-dates` | Dates MÖVE proposes for a delivery, five per request from `from` (today by default), and `nextFrom` |
| `ametras/appointment/book-delivery`  | Books the delivery on a date, with a day time                                                       |
| `ametras/appointment/book-pickup`    | Books the pickup on a date, at a time if given, within the opening hours of its store               |

MÖVE treats a request for dates as work of its own, so one call of `delivery-dates` asks at most
`appointments.maxDateRequests` times (default 6) and nothing is cached; the frontend asks only when the customer opens
scheduling. A pickup has no proposed dates: the frontend picks a day within the store's `openingHours`, and
`book-pickup` refuses a day or time the store is closed. MÖVE requires a day time for a delivery: the customer names a
code or a day part of `codeMappings.dayTime` (code to `{ "dayPart", "label" }`, which the dates show), or the booking
uses `appointments.defaultDayTimeCode`; without either it is refused.

## Customer card

With the `customerCard` feature on (the default):

- `ametras/customer-card/check` answers only whether MÖVE knows a card number of up to 17 digits, open to guests.
- `ametras/customer-card/create` issues a card to the signed-in customer, through `customerCard.createOperation`
  (`createCustomerCard` by default), at the customer's store or the default store. It requires the version of the card
  terms the customer accepted; MÖVE does not store it, so the project records it with the customer. Every call creates
  another card in MÖVE, a plastic one included with medium `P`, and the app keeps no record of cards issued, so the
  project must gate it, for example offer it only to customers without a card.

## Coupons

With the `coupons` feature on (the default):

- `ametras/coupon/customer-coupons` lists the signed-in customer's coupons with what is left on them.
- `ametras/coupon/check` tells whether a coupon can be redeemed now, by its voucher number as `code` (the number the
  list shows) and an optional `pin` printed beside it; an unknown number is `valid: false`. A coupon is only checked:
  MÖVE settles it when the order is handed over, and nothing is held back in between. It is open to guests and answers
  the spendable balance of any number it is given.

`codeMappings.couponType` maps MÖVE's coupon types to a kind (`gift-card`, `reward`, `store-credit`) and
`codeMappings.couponStatus` a coupon's asset code to a status. An unmapped type reads as `gift-card` and an unmapped
asset code as `unknown`, each with a warning. Coupons are issued only on the server, when the order handover passes on a
sold voucher; no action mints one.

## Selection orders

With the `selectionOrders` feature on (the default), a signed-in customer sees and settles their selection orders, the
offers MÖVE keeps as sampled sales contracts until the customer confirms them.

| Action                                    | What it does                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `ametras/selection-order/get-all`         | The customer's selection orders, newest first, each with its offer deadline, total and positions |
| `ametras/selection-order/confirm`         | Confirms one by its `orderId`                                                                    |
| `ametras/selection-order/remove-position` | Removes a position by its `orderItemId` and answers the selection as MÖVE lists it afterwards    |

Ids follow the orders: `<contract type>-<contract number>` and `<selection id>-<position number>`, with money in cents.
A selection belongs to the customer only if MÖVE lists it for their customer number, and both writes check that first:
any other id, malformed or someone else's, is `OrderNotFoundError`. A repeat call meets the same check, so confirming
a selection MÖVE no longer lists, or removing a position already gone, is not found; a selection MÖVE still lists after
its confirmation is sent to MÖVE again, which decides. `remove-position` answers no
`selectionOrder` once MÖVE no longer lists the selection, as after its last position. An unreadable selection is left
out of the list with a warning, and one whose positions MÖVE does not answer is listed without `items`.

## Address lookup

With the `addressLookup` feature on (the default), `ametras/address/postcodes` suggests postcodes and places for what a
visitor has typed (a query starting with a digit searches postcodes, any other places) and `ametras/address/streets`
the streets of a postcode. Both are open to guests, need at least two characters, answer one page of MÖVE's result with
each postcode and place, or each street, once, and search the request's `country`, by default `addressLookup.defaultCountry`,
through `codeMappings.country`.

## Newsletter

The `newsletter` feature is the one feature off by default: installing the app for stock or orders must not make MÖVE
the project's newsletter provider. With `features.newsletter` set to `true`, the app implements the canonical
`newsletter/subscribe`: it sets MÖVE's
newsletter flag to `newsletter.flag` (`J` by default) on the customer record of the email address and writes
`newsletter.channels` into MÖVE's channels. MÖVE only flags a customer it already knows: it creates no subscriber, sends
no confirmation and does no double opt-in, so the project must obtain and record consent itself. An address MÖVE knows
no customer by answers `NewsletterEmailUnknownError` (code `AMETRAS_NEWSLETTER_EMAIL_UNKNOWN`, MÖVE code 7026), one MÖVE
rejects answers the canonical `InvalidFieldError` on `email` (MÖVE code 1987), and a repeat subscription answers
`success` again.

Other apps implement `newsletter/subscribe` too. This one registers with `order: -10`, below the default, so a dedicated
newsletter app wins; a project that wants MÖVE switches the feature on and picks it in `laioutrrc.json` under
`config.orchestr.providers`. While the feature is off, the action answers `AmetrasFeatureDisabledError` without calling
MÖVE.

The appointment, customer card, coupon, selection order, address lookup and newsletter features answer
`AmetrasFeatureDisabledError` (code `AMETRAS_FEATURE_DISABLED`) while switched off, and nothing of them is cached.

**Rate limits.** The app limits nothing itself. The project must rate-limit per client `ametras/customer-card/check`
(it confirms guessed card numbers), `ametras/customer-card/create` (every call creates a card),
`ametras/coupon/check` (it answers the balance of guessed voucher numbers), `ametras/address/postcodes` and
`ametras/address/streets` (each call is a MÖVE request, open to guests), and `newsletter/subscribe` when MÖVE provides it
(it tells whether an email address belongs to a customer).

## Development

Requires Node.js 22.13 or newer and pnpm 10 or newer. The committed `.npmrc` maps the Laioutr scopes to
[npm.laioutr.cloud](https://npm.laioutr.cloud); log in once with `npm login --registry https://npm.laioutr.cloud`.

```bash
pnpm install
pnpm dev:prepare   # before lint and typecheck
pnpm dev           # the playground on http://localhost:3000
pnpm test
```

## Publishing

Releases run through [changesets](https://github.com/changesets/changesets) and publish to npmjs.org
with [npm trusted publishing](https://docs.npmjs.com/trusted-publishers), so CI needs no npm token and
every release carries provenance.

Day to day: run `pnpm changeset` to describe your change and merge it. The release workflow opens a
"chore: release" PR collecting the pending changesets; merging **that** builds and publishes.

### One-time setup per repository

1. **Repository secrets**
   - `NPM_LAIOUTR_TOKEN` — read access to npm.laioutr.cloud, so CI can install `@laioutr-core/*`.
   - `RELEASE_TOKEN` — a fine-grained PAT owned by the org, scoped to this repo, with **Contents:
     read and write** and **Pull requests: read and write**. A PR opened with the default
     `GITHUB_TOKEN` cannot trigger workflows, so release PRs would arrive with no CI and could never
     satisfy a required-status rule.

2. **Bootstrap the package on npm.** Trusted publishing is configured on a package that already
   exists, so the very first version has to be published by hand. `publishConfig.provenance` fails
   outside CI — there is no OIDC provider — so disable it for that one publish:

   ```bash
   pnpm prepack
   npm publish --access public --no-provenance
   ```

   A brand-new package can 404 on the registry for a few minutes afterwards. That is replication lag,
   not a failed publish; check again before re-running anything.

3. **Configure the trusted publisher** on the package's npm settings page: GitHub Actions,
   this repository, workflow `release.yml`. Every release after that is tokenless.

### Private publishing

If you want to publish a private package to npm.laioutr.cloud, you need to:

1. Log in with publish access: `npm login --registry https://npm.laioutr.cloud`, then enable **Publish** on the authorize screen. Keep the token in your user `~/.npmrc` — the project's `.npmrc` is committed.
2. Add this line to the root of the `package.json` file: `"publishConfig": { "registry": "https://npm.laioutr.cloud/" }`
3. Make sure your package-name follows the `@laioutr-org/<organization-slug>__<package-name>` format.

After that you can run `pnpm release` to publish the package to npm.laioutr.cloud.

More information for publishing can be found in the [NPM Guide](https://docs.laioutr.com/cockpit/project-settings/npm#publish-an-organization-package).

## Contribution

Follow the [setup guide](https://docs.laioutr.com/getting-started/next-steps/local-setup) to get started.

<!-- Badges -->

[npm-version-src]: https://img.shields.io/npm/v/@laioutr-app/ametras/latest.svg?style=flat&colorA=020420&colorB=00DC82
[npm-version-href]: https://npmjs.com/package/@laioutr-app/ametras
[license-src]: https://img.shields.io/npm/l/@laioutr-app/ametras.svg?style=flat&colorA=020420&colorB=00DC82
[license-href]: https://npmjs.com/package/@laioutr-app/ametras
[nuxt-src]: https://img.shields.io/badge/Nuxt-020420?logo=nuxt.js
[nuxt-href]: https://nuxt.com
[laioutr-src]: https://img.shields.io/badge/%F0%9F%A6%99_Laioutr_App-702DCE
[laioutr-href]: https://www.laioutr.com/
