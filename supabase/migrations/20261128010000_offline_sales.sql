-- Sales made offline. A phone that is signed in keeps selling without the
-- internet; each sale is kept on the phone and sent here when the connection
-- is back. The same rules as web/src/domain/offline.ts:
--
--   - The sale already happened and was paid for, so it is never refused over
--     stock: own stock and shared supplies give what they have and stop at 0,
--     and a shortfall in own stock flags the order 'stock_short'.
--   - It keeps the time, names and prices on its receipt. A price that changed
--     since flags 'price_changed'. A phone clock more than 5 minutes ahead is
--     corrected to now and flags 'clock_adjusted'. Older than 90 days: refused.
--   - It keeps the code on its receipt (offline_ref, "OFF-K7QM-0003") and gets
--     the next order number now. Sending it twice returns the first one.

alter table public.orders
  add column offline_ref text check (offline_ref ~ '^OFF-[2-9A-HJ-NP-Z]{4}-[0-9]{4,9}$'),
  add column offline_flags text[] not null default '{}'
    check (offline_flags <@ array['stock_short', 'price_changed', 'clock_adjusted']::text[]),
  -- When an offline sale arrived here. Null for orders made online.
  add column synced_at timestamptz,
  add constraint orders_offline_flags_only_offline
    check (offline_ref is not null or cardinality(offline_flags) = 0);

create index orders_offline_ref_idx on public.orders (business_id, offline_ref)
  where offline_ref is not null;

create function public.create_offline_order(
  p_client_order_id uuid,
  p_offline_ref text,
  p_sold_at timestamptz,
  p_lines jsonb,
  p_payment_method text,
  p_payment_reference text,
  p_customer_name text,
  p_customer_phone text,
  p_note text
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_profile public.profiles := private.require_member(v_user_id);
  v_business_id uuid := v_profile.business_id;
  v_user_name text := v_profile.display_name;
  v_reference text := private.clean_text(p_payment_reference);
  v_customer_name text := private.clean_text(p_customer_name);
  v_customer_phone text := private.clean_text(p_customer_phone);
  v_note text := private.clean_text(p_note);
  v_sold_at timestamptz := p_sold_at;
  v_raw_flags text[] := '{}';
  v_flags text[];
  v_date date;
  v_order_id uuid;
  v_order_number bigint;
  v_total bigint;
  v_count integer;
  v_row record;
  v_left integer;
  v_taken integer;
  v_constraint text;
  v_result jsonb;
begin
  if p_client_order_id is null then
    perform private.fail('validation');
  end if;

  -- Sent before (a retry, or the online request got through after all).
  select jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'created_at', o.created_at,
    'date_key', o.date_key, 'total', o.total, 'offline_flags', to_jsonb(o.offline_flags)
  ) into v_result
  from public.orders o
  where o.business_id = v_business_id and o.client_order_id = p_client_order_id;
  if found then
    return v_result;
  end if;

  if p_offline_ref is null or p_offline_ref !~ '^OFF-[2-9A-HJ-NP-Z]{4}-[0-9]{4,9}$'
    or p_sold_at is null or p_sold_at < now() - interval '90 days'
    or p_payment_method is null or p_payment_method not in ('cash', 'bank_transfer', 'card')
    or char_length(coalesce(v_reference, '')) > 60
    or char_length(coalesce(v_customer_name, '')) > 80
    or char_length(coalesce(v_customer_phone, '')) > 30
    or char_length(coalesce(v_note, '')) > 200 then
    perform private.fail('validation');
  end if;

  -- A phone clock ahead of the server: record it as made now.
  if v_sold_at > now() + interval '5 minutes' then
    v_sold_at := now();
    v_raw_flags := array_append(v_raw_flags, 'clock_adjusted');
  end if;

  -- The lines as the receipt had them: each item once, with its name and price.
  create temporary table if not exists pg_temp.offline_cart (
    item_id uuid primary key,
    qty integer not null,
    unit_price bigint not null,
    name text,
    line_no integer not null
  ) on commit drop;
  delete from pg_temp.offline_cart where true;
  begin
    insert into pg_temp.offline_cart (item_id, qty, unit_price, name, line_no)
    select
      (l.value ->> 'item_id')::uuid,
      (l.value ->> 'quantity')::integer,
      (l.value ->> 'unit_price')::bigint,
      private.clean_text(l.value ->> 'name'),
      l.ordinality::integer
    from jsonb_array_elements(
      case when jsonb_typeof(p_lines) = 'array' then p_lines else '[]'::jsonb end
    ) with ordinality as l (value, ordinality);
  exception
    when unique_violation or invalid_text_representation or numeric_value_out_of_range
      or not_null_violation then
      perform private.fail('validation');
  end;

  select count(*) into v_count from pg_temp.offline_cart;
  if v_count = 0 or v_count > 100 or exists (
    select 1 from pg_temp.offline_cart c
    where c.qty is null or c.qty < 1 or c.qty > 10000
      or c.unit_price < 0 or c.unit_price > 1000000000000
      or c.name is null or char_length(c.name) > 120
  ) then
    perform private.fail('validation');
  end if;

  -- Lock the items, in id order. Each must be this business's, on sale or
  -- not: the sale happened.
  perform 1
  from public.items i
  join pg_temp.offline_cart c on c.item_id = i.id
  where i.business_id = v_business_id
  order by i.id
  for update of i;

  if exists (
    select 1 from pg_temp.offline_cart c
    left join public.items i on i.id = c.item_id and i.business_id = v_business_id
    where i.id is null
  ) then
    perform private.fail('validation');
  end if;

  if exists (
    select 1 from pg_temp.offline_cart c
    join public.items i on i.id = c.item_id
    where i.tracks_own_stock and c.qty > greatest(i.quantity, 0)
  ) then
    v_raw_flags := array_append(v_raw_flags, 'stock_short');
  end if;
  if exists (
    select 1 from pg_temp.offline_cart c
    join public.items i on i.id = c.item_id
    where i.price <> c.unit_price
  ) then
    v_raw_flags := array_append(v_raw_flags, 'price_changed');
  end if;
  v_flags := array(
    select f from unnest(array['stock_short', 'price_changed', 'clock_adjusted']) as f
    where f = any (v_raw_flags)
  );

  -- Shared supplies, locked in id order (the same lock order as everywhere).
  perform 1
  from public.supplies s
  where s.id in (
    select u.supply_id from public.item_supplies u
    join pg_temp.offline_cart c on c.item_id = u.item_id
  )
  order by s.id
  for update of s;

  -- The sale's own day, in the business's time zone.
  select (v_sold_at at time zone b.timezone)::date into v_date
  from public.businesses b
  where b.id = v_business_id;

  update public.businesses b
  set order_counter = b.order_counter + 1
  where b.id = v_business_id
  returning b.order_counter into v_order_number;

  select sum(c.unit_price * c.qty) into v_total from pg_temp.offline_cart c;

  insert into public.orders (
    business_id, order_number, client_order_id, staff_id, staff_name, total,
    payment_method, payment_reference, payment_confirmed_by, payment_confirmed_by_name,
    payment_confirmed_at, customer_name, customer_phone, note, date_key, created_at,
    offline_ref, offline_flags, synced_at
  ) values (
    v_business_id, v_order_number, p_client_order_id, v_user_id, v_user_name, v_total,
    p_payment_method, v_reference, v_user_id, v_user_name,
    v_sold_at, v_customer_name, v_customer_phone, v_note, v_date, v_sold_at,
    p_offline_ref, v_flags, now()
  )
  returning id into v_order_id;

  insert into public.order_lines (order_id, business_id, item_id, name, unit_price, qty, line_total, line_no)
  select v_order_id, v_business_id, c.item_id, c.name, c.unit_price, c.qty, c.unit_price * c.qty, c.line_no
  from pg_temp.offline_cart c;

  -- Own stock gives what it has and stops at 0, items in id order.
  for v_row in
    select i.id, i.name, i.quantity, c.qty
    from pg_temp.offline_cart c join public.items i on i.id = c.item_id
    where i.tracks_own_stock
    order by i.id
  loop
    v_taken := least(v_row.qty, greatest(v_row.quantity, 0));
    continue when v_taken = 0;
    update public.items set quantity = quantity - v_taken where id = v_row.id;
    insert into public.stock_movements (
      business_id, item_id, item_name, type, delta, quantity_before, quantity_after,
      order_id, created_by, created_by_name, date_key
    ) values (
      v_business_id, v_row.id, v_row.name, 'sale', -v_taken, v_row.quantity,
      v_row.quantity - v_taken, v_order_id, v_user_id, v_user_name, v_date
    );
  end loop;

  -- Each supply gives what is counted, line by line, and stops at 0.
  for v_row in
    select s.id as supply_id, s.name as supply_name, i.id as item_id, i.name as item_name,
           c.qty * u.units_per_sale as used
    from pg_temp.offline_cart c
    join public.items i on i.id = c.item_id
    join public.item_supplies u on u.item_id = c.item_id
    join public.supplies s on s.id = u.supply_id
    order by c.line_no, s.id
  loop
    select s.quantity into v_left from public.supplies s where s.id = v_row.supply_id;
    v_taken := least(v_row.used, greatest(v_left, 0));
    continue when v_taken = 0;
    insert into public.stock_movements (
      business_id, supply_id, item_name, source_item_id, source_item_name, type, delta,
      quantity_before, quantity_after, order_id, created_by, created_by_name, date_key
    ) values (
      v_business_id, v_row.supply_id, v_row.supply_name, v_row.item_id, v_row.item_name, 'sale',
      -v_taken, v_left, v_left - v_taken, v_order_id, v_user_id, v_user_name, v_date
    );
    update public.supplies set quantity = quantity - v_taken where id = v_row.supply_id;
  end loop;

  perform private.add_to_daily_summary(v_business_id, v_date, p_payment_method, v_total, false);

  return jsonb_build_object(
    'id', v_order_id, 'order_number', v_order_number, 'created_at', v_sold_at,
    'date_key', v_date, 'total', v_total, 'offline_flags', to_jsonb(v_flags)
  );
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'orders_business_id_client_order_id_key' then
      -- The same sale arrived a moment earlier in another request.
      return (
        select jsonb_build_object(
          'id', o.id, 'order_number', o.order_number, 'created_at', o.created_at,
          'date_key', o.date_key, 'total', o.total, 'offline_flags', to_jsonb(o.offline_flags)
        )
        from public.orders o
        where o.business_id = v_business_id and o.client_order_id = p_client_order_id
      );
    end if;
    raise;
end;
$$;

grant execute on function public.create_offline_order(
  uuid, text, timestamptz, jsonb, text, text, text, text, text
) to authenticated;
