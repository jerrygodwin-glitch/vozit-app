-- Marking an earning as paid out has never actually worked: the code
-- writes payout_id/payout_at on every completed payout, but those
-- columns were never added to this table, so every one of those updates
-- has silently failed since the feature was written. Net effect: a
-- completed payout never reduced the reporter's available balance,
-- meaning the same earnings could be withdrawn again and again.
--
-- Also fixes a real correctness bug underneath that: the old design only
-- tracked a boolean paid_out per earning row, so a *partial* withdrawal
-- (amount less than the earning's full value) would have wrongly zeroed
-- out the whole row, forfeiting the reporter's remaining balance. Track
-- the actual amount paid out per earning instead.
alter table earnings add column if not exists paid_out_amount numeric not null default 0;
alter table earnings add column if not exists payout_id uuid references payouts(id);
alter table earnings add column if not exists payout_at timestamptz;
