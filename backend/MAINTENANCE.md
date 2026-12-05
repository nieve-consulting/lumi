# Maintenance tasks

Scheduled jobs that keep the backend healthy, and how to run or check them by hand.

## Deleted uploads cleanup

An image no record uses any more, such as the photo of a deleted reference, is marked deleted on its `uploads` row (`deleted_at`): from then on the web app no longer serves it, though browsers and caches can keep copies it already served for up to a day (`Cache-Control` of `/media/<key>`), and exports leave it out. The GraphQL API, which has media storage, then deletes the file and the row right away. The MCP server has no storage access, so `delete_reference` only marks the photo, and a weekly job deletes the files of the marked uploads, then their rows (`purgeDeletedUploads` in `src/services/uploads.ts`). The container installation runs it in the `api` service on Sundays at 04:00 UTC and a minute after the service starts (`src/container/api.ts`), as only the api reaches the storage; on AWS, a scheduled Lambda runs the same cleanup (`src/tasks/uploadCleanup/lambda/entry.ts`):

- Without media storage configured it deletes nothing; the container installation doesn't schedule it then.
- It handles the oldest marked uploads first, one at a time, up to 5000 a run, and stops before its time budget runs out (15 minutes in the container, the timeout on Lambda; it starts no upload with less than 30 seconds, or a quarter of the budget, left), or after 10 failures in a row, as the storage is then most likely down. The next run continues.
- A file the storage refuses to delete stays marked for the next run. A marked upload a record uses again is unmarked rather than deleted: each upload's row stays locked while it is checked and deleted, so a record can't start using it meanwhile.
- It logs counts only: `Deleted uploads cleanup: deleted N, failed N (kept for the next run), unmarked N in use again`, and the first failure's error. In the container installation they are in the api's logs; on AWS, in the function's CloudWatch log group.

Any invocation of the Lambda runs it, and running it again is harmless. To run it locally, from `backend`, with the local database and media storage of `.env`:

```bash
NODE_ENV=development pnpm exec tsx --env-file=.env -e 'import("./src/tasks/uploadCleanup/lambda/entry.ts").then(({ cleanUpDeletedUploads }) => cleanUpDeletedUploads(() => 15 * 60 * 1000)).then((result) => console.log(result))'
```

To see what is waiting: `select count(*), min(deleted_at) from uploads where deleted_at is not null`.

## LangGraph checkpoint cleanup

Chats only read the latest checkpoint of a thread, so a weekly job deletes the rest of the `langgraph` checkpoint data every Sunday at 03:00 UTC. The container installation runs it in the `worker` service (`src/container/worker.ts`); on AWS, a scheduled Lambda runs the same cleanup (`src/tasks/checkpointCleanup/lambda/entry.ts`):

- Per thread and namespace it keeps the latest checkpoint, its pending writes and the blobs that checkpoint references.
- Threads without a row in `public.threads` lose all their data.
- Threads with a checkpoint in the last 24h are skipped.
- It stops starting batches before its time budget runs out (the 15 minute timeout on Lambda); the next run continues with the remaining threads.

The SQL lives in `src/ai/checkpointCleanup.ts`. Check it whenever `@langchain/langgraph-checkpoint-postgres` is upgraded.

### Dry run and running it now

In the container installation, the `checkpoint-cleanup` command reports what the cleanup would delete, and `checkpoint-cleanup --apply` deletes it now ([Operator commands](https://docs.lumi.nieve.ai/self-hosting/operations#operator-commands)).

The Lambda handler only deletes on the schedule's `{ "dryRun": false }` event. Any other event only reports what would be deleted, so a manual invocation with `{ "dryRun": true }` is safe; invoke it with `{ "dryRun": false }` to prune outside the schedule. It is idempotent and skips threads active in the last 24h. When invoking it with the AWS CLI, pass `--cli-read-timeout 900` so the CLI waits for the full Lambda timeout (its default is 60 seconds).

The result has the rows and bytes per table (`checkpoints`, `writes`, `blobs`), `freedBytes`, the current `tableSizes`, and `complete: false` when the run stopped before processing every thread. A dry run deletes nothing, but it runs the same queries against the database, so prefer low-traffic hours.

### Run it locally

From `backend`, with the local database running, call the handler with the `DB_*` variables of `.env`. Change `dryRun` to `false` to delete:

```bash
NODE_ENV=development pnpm exec tsx --env-file=.env -e 'import("./src/tasks/checkpointCleanup/lambda/entry.ts").then(({ handler }) => handler({ dryRun: true }, { getRemainingTimeInMillis: () => 15 * 60 * 1000 } as never, () => {})).then((result) => console.log(result))'
```

### Check past runs

Each run logs a summary: `Deleted from N threads:` for a real run (`Would delete` for a dry run), then the rows and MB per table. In the container installation they are in the worker's logs; on AWS, in the function's CloudWatch log group.

### Failures

A failed run is logged, and the next run continues. Check the logs, fix the cause, then run it manually.

Deleted rows do not shrink the table files: vacuum makes the space reusable, so the logged table sizes stop growing rather than drop.
