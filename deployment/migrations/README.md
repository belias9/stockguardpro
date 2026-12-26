# StockGuardPro migrations

Each release must add a forward-compatible migration directory when a database schema change is required. Migrations must be idempotent, preserve transaction history, and never delete company data automatically. The updater backs up MongoDB before installation; application rollback does not automatically restore the database.
