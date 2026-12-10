-- The CHECK constraint on users.payout_provider only allowed 4 of the 8
-- real payout providers the app supports (stripe, payoneer, flutterwave,
-- wise) -- paypal, crypto, chipper, and worldremit were missing entirely.
-- Saving PayPal (or any of the other 3) as a payout provider was silently
-- rejected by Postgres; the API route didn't check the update's error, so
-- the UI showed no error either -- it just looked like nothing happened.
alter table users drop constraint users_payout_provider_check;
alter table users add constraint users_payout_provider_check
  check (payout_provider = any (array['stripe','payoneer','flutterwave','wise','paypal','crypto','chipper','worldremit']));
