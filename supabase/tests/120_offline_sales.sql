-- pgTAP: sales made offline and sent later (create_offline_order).

begin;

select plan(24);

select tests.create_user('owner-a@a.test', '{"role":"owner","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a1');
select tests.create_user('staff@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a2');
select tests.create_user('owner-b@b.test', '{"role":"owner","business_id":"b0000000-0000-0000-0000-00000000000b"}', 'aaaaaaaa-0000-0000-0000-0000000000b1');

insert into public.businesses (id, name, business_code, owner_id, timezone) values
  ('b0000000-0000-0000-0000-00000000000a', 'Shop A', 'shop-a', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'Africa/Lagos'),
  ('b0000000-0000-0000-0000-00000000000b', 'Shop B', 'shop-b', 'aaaaaaaa-0000-0000-0000-0000000000b1', 'UTC');

-- Ada joined a month ago: her sales below were made while she worked here.
insert into public.profiles (id, business_id, role, username, display_name, created_at) values
  ('aaaaaaaa-0000-0000-0000-0000000000a1', 'b0000000-0000-0000-0000-00000000000a', 'owner', null, 'Owner A', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000a2', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'ada', 'Ada', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000b1', 'b0000000-0000-0000-0000-00000000000b', 'owner', null, 'Owner B', now() - interval '30 days');

-- Water counts its own 10; Coke uses a shared bottle (5 counted).
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select public.upsert_supply('d0000000-0000-0000-0000-000000000001', 'Bottle', 'bottle', 500, 1, 5);
select public.upsert_item('c0000000-0000-0000-0000-000000000001', 'Water', null, null, 20000, null, 2, 10, true, '[]');
select public.upsert_item('c0000000-0000-0000-0000-000000000002', 'Coke', null, null, 50000, null, 2, 0, false,
  '[{"supply_id":"d0000000-0000-0000-0000-000000000001","units_per_sale":1}]');
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000b1');
select public.upsert_item('c0000000-0000-0000-0000-0000000000b1', 'B item', null, null, 100, null, 1, 5, true, '[]');

-- Ada sold 3 Water and 8 Coke yesterday evening, offline, at the old Coke price.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select set_config('tests.sale', public.create_offline_order(
  'f0000000-0000-0000-0000-000000000001', 'OFF-K7QM-0001', now() - interval '20 hours',
  '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":3,"unit_price":20000,"name":"Water"},
    {"item_id":"c0000000-0000-0000-0000-000000000002","quantity":8,"unit_price":45000,"name":"Coke"}]',
  'cash', null, ' Chi ', null, null)::text, true);
select ok(current_setting('tests.sale', true) is not null, 'staff send a sale made offline');
select tests.clear_authentication();
select set_config('tests.order', current_setting('tests.sale')::jsonb ->> 'id', true);

select results_eq(
  $$ select offline_ref, offline_flags, total, customer_name, status, synced_at is not null
     from public.orders where id = current_setting('tests.order')::uuid $$,
  $$ values ('OFF-K7QM-0001'::text, array['price_changed']::text[], 420000::bigint, 'Chi'::text, 'completed'::text, true) $$,
  'it keeps its code and the receipt''s prices, flags the changed price, and is marked as sent'
);
select is(
  (select created_at from public.orders where id = current_setting('tests.order')::uuid),
  (select now() - interval '20 hours'),
  'it keeps the time it was made'
);
select is(
  (select date_key from public.orders where id = current_setting('tests.order')::uuid),
  ((now() - interval '20 hours') at time zone 'Africa/Lagos')::date,
  'and that time''s own business day'
);
select is(
  (select order_number from public.orders where id = current_setting('tests.order')::uuid),
  1::bigint,
  'it gets the next order number now'
);
select results_eq(
  $$ select name, unit_price, qty, line_total from public.order_lines
     where order_id = current_setting('tests.order')::uuid order by line_no $$,
  $$ values ('Water'::text, 20000::bigint, 3, 60000::bigint), ('Coke'::text, 45000::bigint, 8, 360000::bigint) $$,
  'the lines are what the receipt said'
);
select is(
  (select quantity from public.items where id = 'c0000000-0000-0000-0000-000000000001'),
  7,
  'own stock goes down'
);
select is(
  (select quantity from public.supplies where id = 'd0000000-0000-0000-0000-000000000001'),
  0,
  'a shared supply gives what it has and stops at 0'
);
select is(
  (select total_sales from public.daily_summaries
   where business_id = 'b0000000-0000-0000-0000-00000000000a'
     and date_key = ((now() - interval '20 hours') at time zone 'Africa/Lagos')::date),
  420000::bigint,
  'the sale counts on its own day'
);

-- Sent again: the same order, nothing taken twice.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select is(
  public.create_offline_order(
    'f0000000-0000-0000-0000-000000000001', 'OFF-K7QM-0001', now() - interval '20 hours',
    '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":3,"unit_price":20000,"name":"Water"}]',
    'cash', null, null, null, null) ->> 'id',
  current_setting('tests.order'),
  'sending it again returns the same order'
);
select tests.clear_authentication();
select is(
  (select quantity from public.items where id = 'c0000000-0000-0000-0000-000000000001'),
  7,
  'and takes nothing twice'
);

-- More than was counted: recorded, stops at 0, flagged.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select set_config('tests.short', public.create_offline_order(
  gen_random_uuid(), 'OFF-K7QM-0002', now() - interval '1 hour',
  '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":9,"unit_price":20000,"name":"Water"}]',
  'card', null, null, null, null)::text, true);
select tests.clear_authentication();
select is(
  current_setting('tests.short')::jsonb -> 'offline_flags',
  '["stock_short"]'::jsonb,
  'a sale beyond the count is recorded and flagged'
);
select is(
  (select quantity from public.items where id = 'c0000000-0000-0000-0000-000000000001'),
  0,
  'the count stops at 0'
);
select is(
  (select delta from public.stock_movements
   where order_id = (current_setting('tests.short')::jsonb ->> 'id')::uuid),
  -7,
  'the ledger shows what really came off'
);

-- A clock ahead of the server is corrected.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select set_config('tests.ahead', public.create_offline_order(
  gen_random_uuid(), 'OFF-K7QM-0003', now() + interval '2 days',
  '[{"item_id":"c0000000-0000-0000-0000-000000000002","quantity":1,"unit_price":50000,"name":"Coke"}]',
  'cash', null, null, null, null)::text, true);
select is(
  current_setting('tests.ahead')::jsonb -> 'offline_flags',
  '["clock_adjusted"]'::jsonb,
  'a time ahead of the server is flagged'
);
select ok(
  (current_setting('tests.ahead')::jsonb ->> 'created_at')::timestamptz <= now(),
  'and recorded as now'
);

-- Refusals.
select throws_ok(
  $$ select public.create_offline_order(gen_random_uuid(), '#0004', now(),
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1,"unit_price":20000,"name":"Water"}]',
       'cash', null, null, null, null) $$,
  'P0001', 'validation', 'only offline codes are accepted'
);
select throws_ok(
  $$ select public.create_offline_order(gen_random_uuid(), 'OFF-K7QM-0004', now() - interval '91 days',
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1,"unit_price":20000,"name":"Water"}]',
       'cash', null, null, null, null) $$,
  'P0001', 'validation', 'a sale older than 90 days is refused'
);
select throws_ok(
  $$ select public.create_offline_order(gen_random_uuid(), 'OFF-K7QM-0004', now(),
       '[{"item_id":"c0000000-0000-0000-0000-0000000000b1","quantity":1,"unit_price":100,"name":"B item"}]',
       'cash', null, null, null, null) $$,
  'P0001', 'validation', 'another business''s item is refused'
);
select throws_ok(
  $$ select public.create_offline_order(gen_random_uuid(), 'OFF-K7QM-0004', now(),
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1,"unit_price":20000,"name":"Water"},
         {"item_id":"c0000000-0000-0000-0000-000000000001","quantity":2,"unit_price":20000,"name":"Water"}]',
       'cash', null, null, null, null) $$,
  'P0001', 'validation', 'an item twice is refused'
);
select throws_ok(
  $$ select public.create_offline_order(gen_random_uuid(), 'OFF-K7QM-0004', now(),
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1.5,"unit_price":20000,"name":"Water"}]',
       'cash', null, null, null, null) $$,
  'P0001', 'validation', 'fractions are refused'
);
select throws_ok(
  $$ select public.create_offline_order(gen_random_uuid(), 'OFF-K7QM-0004', now(), '[]',
       'cash', null, null, null, null) $$,
  'P0001', 'validation', 'an empty sale is refused'
);
select throws_ok(
  $$ select public.create_offline_order(gen_random_uuid(), 'OFF-K7QM-0004', now(),
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1,"unit_price":-5,"name":"Water"}]',
       'cash', null, null, null, null) $$,
  'P0001', 'validation', 'a negative price is refused'
);

-- Only offline sales carry offline flags (orders can't be edited anyway,
-- except to void them).
select tests.clear_authentication();
select ok(
  exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'orders_offline_flags_only_offline'
      and conrelid = 'public.orders'::regclass
  ),
  'only offline sales may carry offline flags'
);

select * from finish();

rollback;
