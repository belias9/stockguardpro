# StockGuardPro offline-first and cloud failover architecture

## Result

Ordinary branch operations are served by the local StockGuardPro server and local MongoDB. Cloud availability is not required for a cashier, stock manager, or other authorized LAN user to read and write ordinary branch data.

There are two durable queues:

1. The browser IndexedDB queue retains a mutation when a device temporarily loses access to the local server. It replays requests in creation order when the browser becomes online and the local server is reachable again.
2. The local MongoDB `SyncQueue` is the server outbox. Model writes in local mode are queued by the offline-sync plugin and remain pending until the cloud is reachable. Retries use exponential backoff and do not permanently abandon an item because it has had five attempts.

The cloud has a durable `SyncChange` feed with a per-company monotonic sequence. Local servers keep a durable `SyncState.cloudCursor` and pull changes after the cursor. Inbound changes are marked `syncInbound` so they are not echoed back to the cloud.

## Connectivity behavior

| Situation | Expected behavior |
|---|---|
| Device → local server, internet available | Local request commits immediately; local outbox later sends to cloud. |
| Device temporarily disconnected | Mutating request is stored in browser IndexedDB and replayed automatically. No silent discard. |
| Several offline devices on same LAN | Each device writes to the same local server when reachable; the server remains the ordering authority for local commits. |
| Local server → cloud unavailable | Local MongoDB continues serving operations; cloud outbox remains pending with status and error details. |
| Cloud returns | Background worker pushes oldest pending operations and then pulls the cloud change feed. |
| Cloud change → local server | Pull applies the change only inside the activated company and allowed branch scope. |
| Duplicate delivery | `localId`/`operationId` and original business `_id` prevent a second business record. |
| Revision conflict | The queue item becomes `conflict`; payload and server snapshot are retained for review. |
| Permanent rejection | The item remains visible as failed/conflict and can be retried or reviewed. It is never deleted automatically. |

## Security and isolation

- Cloud push and pull use HMAC with `SYNC_SECRET`.
- Cloud sync requests require an active `LocalServerActivation` matching company and server ID.
- Pull requests are restricted to the activation's allowed branches.
- Every payload is checked against the signed company and branch scope.
- MongoDB is not exposed to LAN devices; devices call the local HTTP API.
- Local and cloud databases remain separate. Sync is record/event delivery, not MongoDB replication.

## Ordering and conflicts

The local outbox selects the oldest eligible operation first. Cloud changes are assigned a per-company sequence and local cursors advance only after an individual change is applied or already known. An inbound failure stops cursor advancement at that point and creates a retained conflict record.

Inventory and receipt operations should continue to use their existing domain services. Sync transports the resulting records; it does not bypass local authorization or silently recalculate stock. Stock-affecting operations must remain idempotent at the business-service level as well as at the transport level.

## Operational monitoring

`GET /api/sync/status` reports pending, failed, conflict, synced, and resolved queue counts. The local UI displays cloud offline state, pending work, and reviewable failures/conflicts. Logs include retry failures and inbound apply failures. Operators must review conflicts rather than deleting queue records.

## Required acceptance tests

Before production acceptance, run each scenario with disposable test data:

1. Two online devices create and read a sale on the local server.
2. Disconnect one device from the LAN, queue a sale mutation, reconnect it, and verify exactly one local record.
3. Disconnect internet while LAN remains active; create sales, stock movements, and cashier confirmations; verify local persistence.
4. Restore internet after a prolonged outage; verify pending count drains, cloud records appear once, and the local cursor advances.
5. Create a cloud-side update while the local server is offline; restore connectivity and verify it arrives locally.
6. Deliver the same outbound request twice; verify the business record and stock movement are not duplicated.
7. Change the same record locally and in the cloud; verify a conflict is retained with both payload and server snapshot.
8. Attempt a pull for an unauthorized company or branch; verify HTTP 403 and no local write.
9. Restart the local server with pending outbox records; verify stale locks recover and retry resumes.
10. Run a 24-hour or longer outage drill and verify queue storage, backup, logs, and recovery procedure.

The implementation does not claim that arbitrary third-party mobile-money provider operations can be completed without the provider network. Orange/MTN requests must remain pending or locally recorded with a clear provider-reconciliation state until the provider confirms them; the system must not invent a successful provider result.
