# Maximum users per role

StockGuardPro now enforces company-wide limits for active employee role assignments. The limit counts active, non-closed employees whose `roles` array contains the function. A paused role still occupies its assigned role capacity; deactivating or closing the account releases capacity.

Default limits:

| Role | Maximum |
|---|---:|
| manager | 5 |
| cashier | 10 |
| shop_buyer | 10 |
| stock | 10 |
| main_stock | 3 |
| sales | 20 |
| accounting | 10 |
| none | 100 |

`0` means unlimited. Existing users are preserved when a limit is lowered. A lower limit cannot be saved below the current active assignment count; new role assignments, new users, and account reactivation are rejected with HTTP 409 when capacity is full.

Employer API:

```text
GET /api/users/role-limits
PUT /api/users/role-limits
```

Example request:

```json
{
  "roleLimits": {
    "cashier": 6,
    "sales": 0,
    "main_stock": 2
  }
}
```

The server enforces the limit in the `User` model, so direct user creation, normal employer editing, reactivation, and manager-approval role assignments use the same guard. This is independent from the local-server connected-device limit.
