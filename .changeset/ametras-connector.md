---
'@laioutr-app/ametras': minor
---

A Laioutr app that connects an Ametras MÖVE system to a storefront. A project sets the gateway URL, company id, the MÖVE user the app signs in as, default store, currency and optional gateway headers in the Cockpit, plus the retailer's features, mandatory fields, code mappings and stores. The module refuses to start without a gateway URL, a company id and a user name.

Live stock comes from MÖVE: `ProductVariant.availability`, stock per store as `StockLevel` and `StockLocation` through the links `ametras/product-variant/stock-levels` and `ametras/stock-level/stock-location`, and the variant components `ametrasIncomingStock`, `ametrasReservations` and `ametrasStockHierarchy`. Each store can hold back a safety stock and names its MÖVE storehouse letter; `orderBlockCodes` sets which MÖVE order-block values mean an article cannot be ordered (default `["J"]`), and `handlingDays` the working days from stock to dispatch per delivery type, which dates the availability once a variant's delivery type is known; MÖVE's live stock does not name it.
