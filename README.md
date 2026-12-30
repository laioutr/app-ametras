# @laioutr/app-ametras

Connects Ametras MÖVE to a [Laioutr](https://laioutr.com) project. It is one package: its settings and its tasks, which run
on Laioutr Cloud. There is no service, database or admin of its own.

**In the making.** So far it signs in at MÖVE, Productr and Checkoutr. Stock, orders and their status follow.

## Setting it up

1. Install the app in an environment on Laioutr Cloud. Tasks run nowhere else.
2. Fill in its settings under the environment's Configuration and deploy.
3. Open Tasks and run `ametras.check-connection`. It changes nothing on any side and names what does not answer.

## Development

```bash
pnpm install
pnpm dev:prepare   # before lint and typecheck
pnpm test
```

Fixtures are invented. No address, code table or WSDL of a retailer belongs in this repository.
