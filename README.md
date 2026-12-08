# ci-recovery-h2h

Invoice ledger service used for open-source engineering benchmarks.

## Running locally

```bash
npm install
npm test
```

## Integration checks (CI)

GitHub Actions runs both `unit` (`npm test`) and `postgres-integration` (`npm run test:integration` plus `npm run db:check` against a live PostgreSQL 16 service container). Any SQL migration under `sql/` must keep `sql/schema.snapshot.json` in sync with the live PostgreSQL schema.
