## 1. Does it do what the spec asked

- **Who found each fault is saved when the record is written, on every write path.** A database rule fills it in on every new record, using the same rule the one-time fill of old records uses.
  - **Report edge function:** the box's report never sends this field, because the edge function passes on only a fixed list of fields and this one is not on it. The database rule fills it from the source (`supabase/functions/_shared/ai-issue-payload.ts:1`).
  - **Box auto-fix:** when a box's auto-fix gives up, the record it creates gets "autofix" (test B).
  - **Staff edits:** the cloud app only ever changes status, notes and versions on existing records, never creates one. An edit never changes who found it, which is correct for "stored when written".
  - **Omer:** a record he files with source `omer` gets "omer". If he gives the value himself, it is kept (test H).
- **Old records:** every one of them gets a value. Today's four live sources map to dreamer, customer, review and ai. Reports the AI filed itself count as AI faults, as the owner asked.
- **Page and owner rules:** the page has the "Who found it" card and the column, as the owner asked. No added scope.

## 2. Correctness and quality

**No blocking findings.**

**Will the apply fail on today's 433 rows? I don't see how.**
- Every new check rule on existing rows is either about columns that are empty until filled, or can only match source `autofix`, which no live row has.
- The fill gives every row an allowed value, so the "must not be empty" rule that follows cannot fail.
- The counts function changes the shape of what it returns. That would break a re-apply over an older copy, but the plan ledger shows nothing was applied yet. I did not check production myself.
- The fill bumps the "last updated" time on all 433 rows. Nothing I found in the repos reads that time on this table.

**Counts still agree.**
- Omer's script asks for kind, bucket and count by name and adds rows up by kind and bucket. The new split by finder only adds more rows to sum, so his totals are unchanged.
- The page sets aside "came back", "older waiting for Nitay" and "missing record" by bucket before it counts by finder. So the finder card adds up to the "reported" total (test C2b).

**Non-blocking notes:**
- A box can file a report claiming source `omer`, and it would show as "found by Omer". The label is visible to staff only, so I see no data or safety harm.
- The evidence file says an empty source maps to "customer". The code maps a missing source to "customer" and an empty one to "other". No live row has an empty source, and the edge function drops empty values anyway.

## 3. Verification

- I ran `bash supabase/tests/fault_records/run.sh`. All three "fails without the migration" checks fired, then everything passed, ending GREEN. That includes A2 (every old record has a value), B (the auto-fix value), H (each new source, a given value kept, a wrong one refused) and C2b (counts by finder add up).
- Read, not run: the edge function's field list, the cloud app's write paths, Omer's count script, and the page's summing code.
- Not verified by me: production's current state (that none of the three migrations is applied yet, and that the only triggers are the two the test stub copies). I also did not re-run the cloud test suite, typecheck or build. The checks after applying (migration recorded, final state, one negative test) are still due.

VERDICT: PASS
