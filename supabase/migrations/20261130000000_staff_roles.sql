-- Staff roles, and the branches each person works at.
--
--   - Staff keep their login. Each has one role, the same at every branch they
--     work at: manager, sales (what every staff member was until now),
--     inventory or viewer. Owners can do everything, at every branch.
--   - staff_branches records which branches a person works at, from when, and
--     until when; ended rows stay as history. Staff act only at the branches
--     they currently work at. Everyone starts at the main branch.
--   - One permission table, private.role_can(role, action), used by every
--     function and read rule here. The app shows and hides with the same table
--     (web/src/domain/permissions.ts).

-- ---------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column staff_role text check (staff_role in ('manager', 'sales', 'inventory', 'viewer')),
  -- When the role last changed: an offline sale made before then was made
  -- under the earlier role.
  add column staff_role_changed_at timestamptz;

update public.profiles p set staff_role = 'sales' where p.role = 'staff' and p.staff_role is null;

alter table public.profiles
  add constraint profiles_staff_role_for_staff check ((role = 'staff') = (staff_role is not null));

-- New staff start as sales staff.
create function private.default_staff_role() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role = 'staff' and new.staff_role is null then
    new.staff_role := 'sales';
  end if;
  return new;
end;
$$;

create trigger profiles_default_staff_role
  before insert on public.profiles
  for each row execute function private.default_staff_role();

-- What each role may do. Owners may do everything.
--   work:         be at a branch at all (see it, its stock, sell from its list)
--   sell:         take orders and hold them
--   view_sales:   the branch's orders, dashboard and reports
--   view_stock:   the branch's stock ledger and deliveries
--   stock:        record deliveries and stock counts
--   void:         cancel orders
--   manage_staff: turn staff at the branch on or off, reset their passwords
--   audit:        read the branch's audit log
create function private.role_can(p_role text, p_action text) returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_role = 'owner' then true
    when p_action = 'work' then p_role in ('manager', 'sales', 'inventory', 'viewer')
    when p_action = 'sell' then p_role in ('manager', 'sales')
    when p_action = 'view_sales' then p_role in ('manager', 'viewer')
    when p_action = 'view_stock' then p_role in ('manager', 'inventory', 'viewer')
    when p_action = 'stock' then p_role in ('manager', 'inventory')
    when p_action in ('void', 'manage_staff', 'audit') then p_role = 'manager'
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- Where each person works
-- ---------------------------------------------------------------------------

create table public.staff_branches (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete restrict,
  profile_id uuid not null references public.profiles (id) on delete restrict,
  branch_id uuid not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  assigned_by uuid references auth.users (id) on delete set null,
  foreign key (branch_id, business_id) references public.branches (id, business_id),
  check (ended_at is null or ended_at >= started_at)
);

create unique index staff_branches_current on public.staff_branches (profile_id, branch_id)
  where ended_at is null;
create index staff_branches_branch_idx on public.staff_branches (business_id, branch_id)
  where ended_at is null;

-- History is kept: a row can only be ended, never changed otherwise or removed.
create function private.only_end_staff_branch() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.ended_at is not null
    or new.ended_at is null
    or (new.id, new.business_id, new.profile_id, new.branch_id, new.started_at, new.assigned_by)
       is distinct from
       (old.id, old.business_id, old.profile_id, old.branch_id, old.started_at, old.assigned_by) then
    raise exception 'append_only' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger staff_branches_only_end
  before update on public.staff_branches
  for each row execute function private.only_end_staff_branch();
create trigger staff_branches_no_delete
  before delete on public.staff_branches
  for each row execute function private.forbid_change();

-- Everyone on the staff so far works at the main branch, since they joined.
insert into public.staff_branches (business_id, profile_id, branch_id, started_at)
select p.business_id, p.id, private.default_branch(p.business_id), p.created_at
from public.profiles p
where p.role = 'staff';

-- New staff start at the main branch.
create function private.add_staff_to_main_branch() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role = 'staff' then
    insert into public.staff_branches (business_id, profile_id, branch_id, started_at, assigned_by)
    values (
      new.business_id, new.id, private.default_branch(new.business_id), new.created_at, new.created_by
    );
  end if;
  return null;
end;
$$;

create trigger profiles_add_staff_to_main_branch
  after insert on public.profiles
  for each row execute function private.add_staff_to_main_branch();

-- ---------------------------------------------------------------------------
-- Permission helpers
-- ---------------------------------------------------------------------------

-- Does this person work at this branch now?
create function private.works_at(p_profile_id uuid, p_branch_id uuid) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.staff_branches s
    where s.profile_id = p_profile_id and s.branch_id = p_branch_id and s.ended_at is null
  )
$$;

-- Stops unless this member may do this at this branch (one of the business's,
-- checked by the caller). Owners always may.
create function private.require_branch(
  p_profile public.profiles,
  p_branch_id uuid,
  p_action text
) returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_profile.role = 'owner' then
    return;
  end if;
  if not private.role_can(p_profile.staff_role, p_action)
    or not private.works_at(p_profile.id, p_branch_id) then
    perform private.fail('permission_denied');
  end if;
end;
$$;

-- For a sale made offline: could this person sell at this branch when it was
-- made? They must have worked there then, the branch must have been open then,
-- and their role must allow selling, unless it changed after the sale.
create function private.could_sell_at(
  p_profile public.profiles,
  p_branch_id uuid,
  p_sold_at timestamptz
) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    exists (
      select 1 from public.branches b
      where b.id = p_branch_id and (b.deactivated_at is null or b.deactivated_at >= p_sold_at)
    )
    and (
      p_profile.role = 'owner'
      or (
        exists (
          select 1 from public.staff_branches s
          where s.profile_id = p_profile.id
            and s.branch_id = p_branch_id
            and s.started_at <= p_sold_at
            and (s.ended_at is null or s.ended_at > p_sold_at)
        )
        and (
          private.role_can(p_profile.staff_role, 'sell')
          or coalesce(p_profile.staff_role_changed_at > p_sold_at, false)
        )
      )
    )
$$;

-- For read rules: the branches the signed-in person may do this at. Owners:
-- every branch of their business.
create function private.my_branches(p_action text) returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(b.id), '{}')
  from public.profiles p
  join public.branches b on b.business_id = p.business_id
  where p.id = (select auth.uid())
    and p.business_id = (select private.my_business_id())
    and private.role_can(coalesce(p.staff_role, p.role), p_action)
    and (p.role = 'owner' or private.works_at(p.id, b.id))
$$;

grant execute on function private.my_branches(text) to authenticated;

-- Can this member manage (turn on or off, reset the password of) that staff
-- member? Owners: anyone on their staff. Managers: sales, inventory and
-- viewer staff who work only at branches the manager works at.
create function private.can_manage_staff(p_caller public.profiles, p_staff_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles t
    where t.id = p_staff_id
      and t.business_id = p_caller.business_id
      and t.role = 'staff'
      and (
        p_caller.role = 'owner'
        or (
          p_caller.staff_role = 'manager'
          and t.staff_role <> 'manager'
          and exists (
            select 1 from public.staff_branches s
            where s.profile_id = t.id and s.ended_at is null
          )
          and not exists (
            select 1 from public.staff_branches s
            where s.profile_id = t.id
              and s.ended_at is null
              and not private.works_at(p_caller.id, s.branch_id)
          )
        )
      )
  )
$$;

-- ---------------------------------------------------------------------------
-- Read rules: by role and branch
-- ---------------------------------------------------------------------------

alter table public.staff_branches enable row level security;
grant select on public.staff_branches to authenticated;

create policy "Owners read where everyone works; staff their own; managers their branches"
  on public.staff_branches for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and (
      (select private.my_role()) = 'owner'
      or profile_id = (select auth.uid())
      or branch_id = any ((select private.my_branches('manage_staff'))::uuid[])
    )
  );

create policy "Managers read the staff at their branches"
  on public.profiles for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and role = 'staff'
    and exists (
      select 1 from public.staff_branches s
      where s.profile_id = profiles.id
        and s.ended_at is null
        and s.branch_id = any ((select private.my_branches('manage_staff'))::uuid[])
    )
  );

drop policy "Members read their business's open branches; owners all" on public.branches;
create policy "Owners read every branch; staff the open ones they work at"
  on public.branches for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and ((select private.my_role()) = 'owner' or (active and id = any ((select private.my_branches('work'))::uuid[])))
  );

drop policy "Members read their business's branch stock" on public.branch_item_stock;
create policy "Members read the stock of the branches they work at"
  on public.branch_item_stock for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and branch_id = any ((select private.my_branches('work'))::uuid[])
  );

drop policy "Members read their business's branch supplies" on public.branch_supply_stock;
create policy "Members read the supplies of the branches they work at"
  on public.branch_supply_stock for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and branch_id = any ((select private.my_branches('work'))::uuid[])
  );

drop policy "Owners read all orders; staff their own from today" on public.orders;
create policy "Owners and branch viewers read orders; staff their own from today"
  on public.orders for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and (
      branch_id = any ((select private.my_branches('view_sales'))::uuid[])
      or (staff_id = (select auth.uid()) and date_key = (select private.my_today()))
    )
  );

drop policy "Owners read all holds; staff their own" on public.held_orders;
create policy "Owners and branch viewers read holds; staff their own"
  on public.held_orders for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and (
      branch_id = any ((select private.my_branches('view_sales'))::uuid[])
      or staff_id = (select auth.uid())
    )
  );

drop policy "Owners read daily totals" on public.daily_summaries;
create policy "Owners and branch viewers read daily totals"
  on public.daily_summaries for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and branch_id = any ((select private.my_branches('view_sales'))::uuid[])
  );

drop policy "Owners can read the stock ledger" on public.stock_movements;
create policy "Owners and branch stock viewers read the ledger"
  on public.stock_movements for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and branch_id = any ((select private.my_branches('view_stock'))::uuid[])
  );

drop policy "Owners can read restocks" on public.restocks;
create policy "Owners and branch stock viewers read deliveries"
  on public.restocks for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and branch_id = any ((select private.my_branches('view_stock'))::uuid[])
  );

drop policy "Owners read their business's audit log" on public.audit_log;
create policy "Owners read the audit log; managers their branches'"
  on public.audit_log for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and (
      (select private.my_role()) = 'owner'
      or branch_id = any ((select private.my_branches('audit'))::uuid[])
    )
  );

-- ---------------------------------------------------------------------------
-- Functions that now check the person's role and branch
-- ---------------------------------------------------------------------------

create or replace function public.record_restock(
  p_client_id uuid,
  p_received_on date,
  p_supplier text,
  p_note text,
  p_lines jsonb,
  p_branch_id uuid default null
) returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_profile public.profiles := private.require_member(v_user_id);
  v_business_id uuid := v_profile.business_id;
  v_user_name text := private.display_name(v_user_id);
  v_today date := private.business_today(v_business_id);
  v_supplier text := private.clean_text(p_supplier);
  v_note text := private.clean_text(p_note);
  v_branch_id uuid;
  v_restock_id uuid;
  v_line record;
  v_item public.items%rowtype;
  v_supply public.supplies%rowtype;
  v_constraint text;
begin
  if p_client_id is null then
    perform private.fail('validation');
  end if;

  select r.id into v_restock_id
  from public.restocks r
  where r.business_id = v_business_id and r.client_id = p_client_id;
  if found then
    return v_restock_id;
  end if;

  v_branch_id := private.use_branch(v_business_id, p_branch_id);
  perform private.require_branch(v_profile, v_branch_id, 'stock');

  if p_received_on is null
    or p_received_on > v_today
    or p_received_on < v_today - 366
    or char_length(coalesce(v_supplier, '')) > 80
    or char_length(coalesce(v_note, '')) > 200
    or jsonb_typeof(p_lines) is distinct from 'array'
    or jsonb_array_length(p_lines) not between 1 and 100 then
    perform private.fail('validation');
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_lines)
      as l (item_id uuid, supply_id uuid, quantity integer, unit_cost bigint)
    where (l.item_id is null) = (l.supply_id is null)
      or l.quantity is null
      or l.quantity not between 1 and 1000000
      or l.unit_cost not between 0 and 1000000000000
  )
  or (
    select count(distinct coalesce(l.item_id, l.supply_id))
    from jsonb_to_recordset(p_lines) as l (item_id uuid, supply_id uuid)
  ) <> jsonb_array_length(p_lines) then
    perform private.fail('validation');
  end if;

  insert into public.restocks (
    business_id, branch_id, client_id, supplier, note, received_on, created_by, created_by_name
  ) values (
    v_business_id, v_branch_id, p_client_id, v_supplier, v_note, p_received_on, v_user_id, v_user_name
  )
  returning id into v_restock_id;

  -- Items, then supplies, each by id: the same lock order as everywhere.
  for v_line in
    select l.item_id, l.supply_id, l.quantity, l.unit_cost
    from jsonb_to_recordset(p_lines)
      as l (item_id uuid, supply_id uuid, quantity integer, unit_cost bigint)
    order by (l.item_id is null), coalesce(l.item_id, l.supply_id)
  loop
    if v_line.supply_id is not null then
      select * into v_supply
      from public.supplies s
      where s.id = v_line.supply_id and s.business_id = v_business_id
      for update;
      if not found then
        perform private.fail('not_found');
      end if;
      if not v_supply.active then
        perform private.fail('item_archived');
      end if;
      perform private.change_supply_stock(
        v_business_id, v_branch_id, v_supply.id, v_supply.name, 'restock', v_line.quantity,
        v_user_id, v_user_name, v_today, null, v_restock_id, v_supplier, v_line.unit_cost,
        null, v_note
      );
    else
      select * into v_item
      from public.items i
      where i.id = v_line.item_id and i.business_id = v_business_id
      for update;
      if not found then
        perform private.fail('not_found');
      end if;
      if not v_item.active then
        perform private.fail('item_archived');
      end if;
      if not v_item.tracks_own_stock then
        perform private.fail('stock_not_counted');
      end if;
      perform private.change_item_stock(
        v_business_id, v_branch_id, v_item.id, v_item.name, 'restock', v_line.quantity,
        v_user_id, v_user_name, v_today, null, v_restock_id, v_supplier, v_line.unit_cost,
        null, v_note
      );
    end if;
  end loop;

  perform private.audit(
    v_business_id, v_branch_id, v_user_id, 'stock.restock', 'restock', v_restock_id::text,
    'Recorded a delivery of ' || jsonb_array_length(p_lines) || ' line' ||
      case when jsonb_array_length(p_lines) = 1 then '' else 's' end ||
      coalesce(' from ' || v_supplier, ''),
    null, jsonb_build_object('lines', p_lines, 'received_on', p_received_on, 'supplier', v_supplier)
  );

  return v_restock_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'restocks_business_id_client_id_key' then
      return (
        select r.id from public.restocks r
        where r.business_id = v_business_id and r.client_id = p_client_id
      );
    end if;
    raise;
  when invalid_text_representation or numeric_value_out_of_range then
    perform private.fail('validation');
end;
$$;

create or replace function public.adjust_stock(
  p_item_id uuid,
  p_supply_id uuid,
  p_counted_quantity integer,
  p_expected_quantity integer,
  p_reason text,
  p_note text,
  p_branch_id uuid default null
) returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_profile public.profiles := private.require_member(v_user_id);
  v_business_id uuid := v_profile.business_id;
  v_note text := private.clean_text(p_note);
  v_branch_id uuid;
  v_item public.items%rowtype;
  v_supply public.supplies%rowtype;
  v_current integer;
  v_name text;
begin
  if (p_item_id is null) = (p_supply_id is null)
    or p_counted_quantity is null
    or p_counted_quantity not between 0 and 1000000000
    or p_expected_quantity is null
    or p_reason is null
    or p_reason not in ('damaged', 'expired', 'lost_or_stolen', 'miscount', 'other')
    or char_length(coalesce(v_note, '')) > 200
    or (p_reason = 'other' and v_note is null) then
    perform private.fail('validation');
  end if;
  v_branch_id := private.use_branch(v_business_id, p_branch_id);
  perform private.require_branch(v_profile, v_branch_id, 'stock');

  if p_supply_id is not null then
    select * into v_supply
    from public.supplies s
    where s.id = p_supply_id and s.business_id = v_business_id
    for update;
    if not found then
      perform private.fail('not_found');
    end if;
    v_current := private.lock_supply_stock(v_business_id, v_branch_id, p_supply_id);
    v_name := v_supply.name;
  else
    select * into v_item
    from public.items i
    where i.id = p_item_id and i.business_id = v_business_id
    for update;
    if not found then
      perform private.fail('not_found');
    end if;
    if not v_item.tracks_own_stock then
      perform private.fail('stock_not_counted');
    end if;
    v_current := private.lock_item_stock(v_business_id, v_branch_id, p_item_id);
    v_name := v_item.name;
  end if;

  if v_current <> p_expected_quantity then
    perform private.fail('conflict');
  end if;
  if p_counted_quantity = v_current then
    perform private.fail('validation');
  end if;

  if p_supply_id is not null then
    perform private.change_supply_stock(
      v_business_id, v_branch_id, p_supply_id, v_name, 'adjustment', p_counted_quantity - v_current,
      v_user_id, private.display_name(v_user_id), private.business_today(v_business_id),
      null, null, null, null, p_reason, v_note
    );
  else
    perform private.change_item_stock(
      v_business_id, v_branch_id, p_item_id, v_name, 'adjustment', p_counted_quantity - v_current,
      v_user_id, private.display_name(v_user_id), private.business_today(v_business_id),
      null, null, null, null, p_reason, v_note
    );
  end if;

  perform private.audit(
    v_business_id, v_branch_id, v_user_id, 'stock.adjust',
    case when p_supply_id is null then 'item' else 'supply' end,
    coalesce(p_item_id, p_supply_id)::text,
    'Counted ' || v_name || ': ' || v_current || ' to ' || p_counted_quantity,
    jsonb_build_object('quantity', v_current),
    jsonb_build_object('quantity', p_counted_quantity),
    jsonb_build_object('reason', p_reason, 'note', v_note, 'difference', p_counted_quantity - v_current)
  );

  return p_counted_quantity;
end;
$$;

create or replace function public.create_order(
  p_client_order_id uuid,
  p_lines jsonb,
  p_payment_method text,
  p_payment_reference text,
  p_payment_confirmed boolean,
  p_customer_name text,
  p_customer_phone text,
  p_note text,
  p_held_order_id uuid default null,
  p_branch_id uuid default null
) returns uuid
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
  v_today date := private.business_today(v_business_id);
  v_reference text := private.clean_text(p_payment_reference);
  v_customer_name text := private.clean_text(p_customer_name);
  v_customer_phone text := private.clean_text(p_customer_phone);
  v_note text := private.clean_text(p_note);
  v_branch_id uuid;
  v_order_id uuid;
  v_order_number bigint;
  v_total bigint;
  v_line_count integer;
  v_row record;
  v_left integer;
  v_taken integer;
  v_constraint text;
begin
  if p_client_order_id is null then
    perform private.fail('validation');
  end if;

  select o.id into v_order_id
  from public.orders o
  where o.business_id = v_business_id and o.client_order_id = p_client_order_id;
  if found then
    return v_order_id;
  end if;

  if p_payment_confirmed is distinct from true then
    perform private.fail('payment_not_confirmed');
  end if;
  if p_payment_method is null or p_payment_method not in ('cash', 'bank_transfer', 'card')
    or char_length(coalesce(v_reference, '')) > 60
    or char_length(coalesce(v_customer_name, '')) > 80
    or char_length(coalesce(v_customer_phone, '')) > 30
    or char_length(coalesce(v_note, '')) > 200 then
    perform private.fail('validation');
  end if;
  v_branch_id := private.use_branch(v_business_id, p_branch_id);
  perform private.require_branch(v_profile, v_branch_id, 'sell');

  create temporary table if not exists pg_temp.cart (
    item_id uuid primary key, qty integer not null, line_no integer not null
  ) on commit drop;
  delete from pg_temp.cart where true;
  insert into pg_temp.cart select * from private.normalize_cart(p_lines);

  select count(*) into v_line_count from pg_temp.cart;
  if v_line_count = 0 or v_line_count > 100
    or exists (select 1 from pg_temp.cart c where c.qty > 10000) then
    perform private.fail('validation');
  end if;

  -- Lock the items, in id order, then check every one is on sale here.
  perform 1
  from public.items i
  join pg_temp.cart c on c.item_id = i.id
  where i.business_id = v_business_id
  order by i.id
  for update of i;

  if exists (
    select 1 from pg_temp.cart c
    left join public.items i on i.id = c.item_id and i.business_id = v_business_id
    where i.id is null or not i.active
  ) then
    perform private.fail('item_unavailable');
  end if;

  -- This branch's own stock, locked in item id order, then checked.
  for v_row in
    select i.id from pg_temp.cart c join public.items i on i.id = c.item_id
    where i.tracks_own_stock
    order by i.id
  loop
    perform private.lock_item_stock(v_business_id, v_branch_id, v_row.id);
  end loop;
  if exists (
    select 1 from pg_temp.cart c
    join public.items i on i.id = c.item_id
    left join public.branch_item_stock s on s.branch_id = v_branch_id and s.item_id = c.item_id
    where i.tracks_own_stock and c.qty > coalesce(s.quantity, 0)
  ) then
    perform private.fail('insufficient_stock');
  end if;

  -- This branch's shared supplies never refuse a sale; locked in id order.
  for v_row in
    select distinct u.supply_id from public.item_supplies u
    join pg_temp.cart c on c.item_id = u.item_id
    order by u.supply_id
  loop
    perform private.lock_supply_stock(v_business_id, v_branch_id, v_row.supply_id);
  end loop;

  update public.businesses b
  set order_counter = b.order_counter + 1
  where b.id = v_business_id
  returning b.order_counter into v_order_number;

  select sum(i.price * c.qty) into v_total
  from pg_temp.cart c join public.items i on i.id = c.item_id;

  insert into public.orders (
    business_id, branch_id, order_number, client_order_id, staff_id, staff_name, total,
    payment_method, payment_reference, payment_confirmed_by, payment_confirmed_by_name,
    payment_confirmed_at, customer_name, customer_phone, note, date_key
  ) values (
    v_business_id, v_branch_id, v_order_number, p_client_order_id, v_user_id, v_user_name, v_total,
    p_payment_method, v_reference, v_user_id, v_user_name,
    now(), v_customer_name, v_customer_phone, v_note, v_today
  )
  returning id into v_order_id;

  insert into public.order_lines (order_id, business_id, item_id, name, unit_price, qty, line_total, line_no)
  select v_order_id, v_business_id, i.id, i.name, i.price, c.qty, i.price * c.qty, c.line_no
  from pg_temp.cart c join public.items i on i.id = c.item_id;

  for v_row in
    select i.id, i.name, c.qty
    from pg_temp.cart c join public.items i on i.id = c.item_id
    where i.tracks_own_stock
    order by i.id
  loop
    perform private.change_item_stock(
      v_business_id, v_branch_id, v_row.id, v_row.name, 'sale', -v_row.qty,
      v_user_id, v_user_name, v_today, v_order_id
    );
  end loop;

  -- Each supply gives what is counted at this branch, line by line, and stops at 0.
  for v_row in
    select s.id as supply_id, s.name as supply_name, i.id as item_id, i.name as item_name,
           c.qty * u.units_per_sale as used
    from pg_temp.cart c
    join public.items i on i.id = c.item_id
    join public.item_supplies u on u.item_id = c.item_id
    join public.supplies s on s.id = u.supply_id
    order by c.line_no, s.id
  loop
    v_left := private.lock_supply_stock(v_business_id, v_branch_id, v_row.supply_id);
    v_taken := least(v_row.used, greatest(v_left, 0));
    continue when v_taken = 0;
    perform private.change_supply_stock(
      v_business_id, v_branch_id, v_row.supply_id, v_row.supply_name, 'sale', -v_taken,
      v_user_id, v_user_name, v_today, v_order_id,
      p_source_item_id => v_row.item_id, p_source_item_name => v_row.item_name
    );
  end loop;

  perform private.add_to_daily_summary(
    v_business_id, v_branch_id, v_today, p_payment_method, v_total, false
  );

  if p_held_order_id is not null then
    delete from public.held_orders h
    where h.id = p_held_order_id
      and h.business_id = v_business_id
      and (v_profile.role = 'owner' or h.staff_id = v_user_id);
  end if;

  perform private.audit(
    v_business_id, v_branch_id, v_user_id, 'order.create', 'order', v_order_id::text,
    'Order #' || lpad(v_order_number::text, 4, '0') || ' confirmed',
    null,
    jsonb_build_object('order_number', v_order_number, 'total', v_total,
      'payment_method', p_payment_method, 'lines', v_line_count)
  );

  return v_order_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'orders_business_id_client_order_id_key' then
      return (
        select o.id from public.orders o
        where o.business_id = v_business_id and o.client_order_id = p_client_order_id
      );
    end if;
    raise;
end;
$$;

create or replace function public.create_offline_order(
  p_client_order_id uuid,
  p_offline_ref text,
  p_sold_at timestamptz,
  p_lines jsonb,
  p_payment_method text,
  p_payment_reference text,
  p_customer_name text,
  p_customer_phone text,
  p_note text,
  p_branch_id uuid default null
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
  v_branch_id uuid;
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

  select jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'created_at', o.created_at,
    'date_key', o.date_key, 'total', o.total, 'offline_flags', to_jsonb(o.offline_flags),
    'branch_id', o.branch_id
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
  -- The branch must be this business's. It may have been closed since: the
  -- sale still happened there.
  if p_branch_id is null then
    v_branch_id := private.default_branch(v_business_id);
  else
    select b.id into v_branch_id
    from public.branches b
    where b.id = p_branch_id and b.business_id = v_business_id;
    if not found then
      perform private.fail('validation');
    end if;
  end if;

  if v_sold_at > now() + interval '5 minutes' then
    v_sold_at := now();
    v_raw_flags := array_append(v_raw_flags, 'clock_adjusted');
  end if;

  -- The person must have been able to sell there when the sale was made, so
  -- a later change can't block a genuine sale, or move it.
  if not private.could_sell_at(v_profile, v_branch_id, v_sold_at) then
    perform private.fail('permission_denied');
  end if;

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

  for v_row in
    select i.id from pg_temp.offline_cart c join public.items i on i.id = c.item_id
    where i.tracks_own_stock
    order by i.id
  loop
    perform private.lock_item_stock(v_business_id, v_branch_id, v_row.id);
  end loop;

  if exists (
    select 1 from pg_temp.offline_cart c
    join public.items i on i.id = c.item_id
    left join public.branch_item_stock s on s.branch_id = v_branch_id and s.item_id = c.item_id
    where i.tracks_own_stock and c.qty > greatest(coalesce(s.quantity, 0), 0)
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

  for v_row in
    select distinct u.supply_id from public.item_supplies u
    join pg_temp.offline_cart c on c.item_id = u.item_id
    order by u.supply_id
  loop
    perform private.lock_supply_stock(v_business_id, v_branch_id, v_row.supply_id);
  end loop;

  select (v_sold_at at time zone b.timezone)::date into v_date
  from public.businesses b
  where b.id = v_business_id;

  update public.businesses b
  set order_counter = b.order_counter + 1
  where b.id = v_business_id
  returning b.order_counter into v_order_number;

  select sum(c.unit_price * c.qty) into v_total from pg_temp.offline_cart c;

  insert into public.orders (
    business_id, branch_id, order_number, client_order_id, staff_id, staff_name, total,
    payment_method, payment_reference, payment_confirmed_by, payment_confirmed_by_name,
    payment_confirmed_at, customer_name, customer_phone, note, date_key, created_at,
    offline_ref, offline_flags, synced_at
  ) values (
    v_business_id, v_branch_id, v_order_number, p_client_order_id, v_user_id, v_user_name, v_total,
    p_payment_method, v_reference, v_user_id, v_user_name,
    v_sold_at, v_customer_name, v_customer_phone, v_note, v_date, v_sold_at,
    p_offline_ref, v_flags, now()
  )
  returning id into v_order_id;

  insert into public.order_lines (order_id, business_id, item_id, name, unit_price, qty, line_total, line_no)
  select v_order_id, v_business_id, c.item_id, c.name, c.unit_price, c.qty, c.unit_price * c.qty, c.line_no
  from pg_temp.offline_cart c;

  for v_row in
    select i.id, i.name, c.qty
    from pg_temp.offline_cart c join public.items i on i.id = c.item_id
    where i.tracks_own_stock
    order by i.id
  loop
    v_left := private.lock_item_stock(v_business_id, v_branch_id, v_row.id);
    v_taken := least(v_row.qty, greatest(v_left, 0));
    continue when v_taken = 0;
    perform private.change_item_stock(
      v_business_id, v_branch_id, v_row.id, v_row.name, 'sale', -v_taken,
      v_user_id, v_user_name, v_date, v_order_id
    );
  end loop;

  for v_row in
    select s.id as supply_id, s.name as supply_name, i.id as item_id, i.name as item_name,
           c.qty * u.units_per_sale as used
    from pg_temp.offline_cart c
    join public.items i on i.id = c.item_id
    join public.item_supplies u on u.item_id = c.item_id
    join public.supplies s on s.id = u.supply_id
    order by c.line_no, s.id
  loop
    v_left := private.lock_supply_stock(v_business_id, v_branch_id, v_row.supply_id);
    v_taken := least(v_row.used, greatest(v_left, 0));
    continue when v_taken = 0;
    perform private.change_supply_stock(
      v_business_id, v_branch_id, v_row.supply_id, v_row.supply_name, 'sale', -v_taken,
      v_user_id, v_user_name, v_date, v_order_id,
      p_source_item_id => v_row.item_id, p_source_item_name => v_row.item_name
    );
  end loop;

  perform private.add_to_daily_summary(
    v_business_id, v_branch_id, v_date, p_payment_method, v_total, false
  );

  perform private.audit(
    v_business_id, v_branch_id, v_user_id, 'order.offline_sync', 'order', v_order_id::text,
    'Order #' || lpad(v_order_number::text, 4, '0') || ' sold offline as ' || p_offline_ref,
    null,
    jsonb_build_object('order_number', v_order_number, 'total', v_total, 'sold_at', v_sold_at,
      'offline_ref', p_offline_ref, 'flags', to_jsonb(v_flags))
  );

  return jsonb_build_object(
    'id', v_order_id, 'order_number', v_order_number, 'created_at', v_sold_at,
    'date_key', v_date, 'total', v_total, 'offline_flags', to_jsonb(v_flags),
    'branch_id', v_branch_id
  );
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'orders_business_id_client_order_id_key' then
      return (
        select jsonb_build_object(
          'id', o.id, 'order_number', o.order_number, 'created_at', o.created_at,
          'date_key', o.date_key, 'total', o.total, 'offline_flags', to_jsonb(o.offline_flags),
    'branch_id', o.branch_id
        )
        from public.orders o
        where o.business_id = v_business_id and o.client_order_id = p_client_order_id
      );
    end if;
    raise;
end;
$$;

create or replace function public.void_order(p_order_id uuid, p_reason text) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_profile public.profiles := private.require_member(v_user_id);
  v_business_id uuid := v_profile.business_id;
  v_user_name text := private.display_name(v_user_id);
  v_today date := private.business_today(v_business_id);
  v_reason text := private.clean_text(p_reason);
  v_order public.orders%rowtype;
  v_sale record;
begin
  select * into v_order
  from public.orders o
  where o.id = p_order_id and o.business_id = v_business_id
  for update;
  if not found then
    perform private.fail('not_found');
  end if;
  if v_reason is null or char_length(v_reason) > 200 then
    perform private.fail('validation');
  end if;
  if v_order.status <> 'completed' then
    perform private.fail('conflict');
  end if;
  perform private.require_branch(v_profile, v_order.branch_id, 'void');

  -- Items first, then supplies, each by id: the same lock order as everywhere.
  for v_sale in
    select m.branch_id, m.item_id, m.supply_id, m.item_name, m.source_item_id, m.source_item_name, m.delta
    from public.stock_movements m
    where m.order_id = v_order.id and m.type = 'sale'
    order by (m.item_id is null), coalesce(m.item_id, m.supply_id), m.created_at
  loop
    if v_sale.item_id is not null then
      perform private.change_item_stock(
        v_business_id, v_sale.branch_id, v_sale.item_id, v_sale.item_name, 'void', -v_sale.delta,
        v_user_id, v_user_name, v_today, v_order.id
      );
    else
      perform private.change_supply_stock(
        v_business_id, v_sale.branch_id, v_sale.supply_id, v_sale.item_name, 'void', -v_sale.delta,
        v_user_id, v_user_name, v_today, v_order.id,
        p_source_item_id => v_sale.source_item_id, p_source_item_name => v_sale.source_item_name
      );
    end if;
  end loop;

  perform private.add_to_daily_summary(
    v_business_id, v_order.branch_id, v_order.date_key, v_order.payment_method, v_order.total, true
  );

  update public.orders
  set status = 'voided', voided_at = now(), voided_by = v_user_id, voided_by_name = v_user_name,
      void_reason = v_reason
  where id = v_order.id;

  perform private.audit(
    v_business_id, v_order.branch_id, v_user_id, 'order.void', 'order', v_order.id::text,
    'Voided order #' || lpad(v_order.order_number::text, 4, '0'),
    jsonb_build_object('status', 'completed'),
    jsonb_build_object('status', 'voided'),
    jsonb_build_object('reason', v_reason, 'total', v_order.total)
  );
end;
$$;

create or replace function public.save_held_order(
  p_held_order_id uuid,
  p_lines jsonb,
  p_customer_name text,
  p_customer_phone text,
  p_note text,
  p_branch_id uuid default null
) returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_profile public.profiles := private.require_member(v_user_id);
  v_business_id uuid := v_profile.business_id;
  v_customer_name text := private.clean_text(p_customer_name);
  v_customer_phone text := private.clean_text(p_customer_phone);
  v_note text := private.clean_text(p_note);
  v_branch_id uuid;
  v_held_id uuid;
  v_line_count integer;
begin
  if char_length(coalesce(v_customer_name, '')) > 80
    or char_length(coalesce(v_customer_phone, '')) > 30
    or char_length(coalesce(v_note, '')) > 200 then
    perform private.fail('validation');
  end if;

  create temporary table if not exists pg_temp.held_cart (
    item_id uuid primary key, qty integer not null, line_no integer not null
  ) on commit drop;
  delete from pg_temp.held_cart where true;
  insert into pg_temp.held_cart select * from private.normalize_cart(p_lines);

  select count(*) into v_line_count from pg_temp.held_cart;
  if v_line_count = 0 or v_line_count > 100
    or exists (select 1 from pg_temp.held_cart c where c.qty > 10000) then
    perform private.fail('validation');
  end if;
  if exists (
    select 1 from pg_temp.held_cart c
    left join public.items i on i.id = c.item_id and i.business_id = v_business_id
    where i.id is null or not i.active
  ) then
    perform private.fail('item_unavailable');
  end if;

  select h.id, h.branch_id into v_held_id, v_branch_id
  from public.held_orders h
  where h.id = p_held_order_id
    and h.business_id = v_business_id
    and (v_profile.role = 'owner' or h.staff_id = v_user_id)
  for update;

  if v_held_id is not null then
    perform private.require_branch(v_profile, v_branch_id, 'sell');
    update public.held_orders
    set customer_name = v_customer_name, customer_phone = v_customer_phone, note = v_note,
        updated_at = now()
    where id = v_held_id;
    delete from public.held_order_lines where held_order_id = v_held_id;
  else
    v_branch_id := private.use_branch(v_business_id, p_branch_id);
    perform private.require_branch(v_profile, v_branch_id, 'sell');
    insert into public.held_orders (
      business_id, branch_id, staff_id, staff_name, customer_name, customer_phone, note
    ) values (
      v_business_id, v_branch_id, v_user_id, v_profile.display_name, v_customer_name,
      v_customer_phone, v_note
    )
    returning id into v_held_id;
  end if;

  insert into public.held_order_lines (held_order_id, business_id, item_id, qty, line_no)
  select v_held_id, v_business_id, c.item_id, c.qty, c.line_no from pg_temp.held_cart c;

  return v_held_id;
end;
$$;

create or replace function public.owner_dashboard(p_branch_id uuid default null) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := private.require_member((select auth.uid()));
  v_business_id uuid := v_profile.business_id;
  v_today date := private.business_today(v_business_id);
begin
  if p_branch_id is not null and not exists (
    select 1 from public.branches b where b.id = p_branch_id and b.business_id = v_business_id
  ) then
    perform private.fail('not_found');
  end if;
  -- Every branch together is the owner's view; others see one branch they work at.
  if p_branch_id is null then
    if v_profile.role <> 'owner' then
      perform private.fail('permission_denied');
    end if;
  else
    perform private.require_branch(v_profile, p_branch_id, 'view_sales');
  end if;
  return jsonb_build_object(
    'today', private.day_summary(v_business_id, p_branch_id, v_today),
    'yesterday', private.day_summary(v_business_id, p_branch_id, v_today - 1),
    'top_items_today', private.item_sales(v_business_id, p_branch_id, v_today, v_today, 5)
  );
end;
$$;

create or replace function public.sales_report(p_from date, p_to date, p_branch_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := private.require_member((select auth.uid()));
  v_business_id uuid := v_profile.business_id;
  v_result jsonb;
begin
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from + 1 > 366 then
    perform private.fail('validation');
  end if;
  if p_branch_id is not null and not exists (
    select 1 from public.branches b where b.id = p_branch_id and b.business_id = v_business_id
  ) then
    perform private.fail('not_found');
  end if;
  -- Every branch together is the owner's view; others see one branch they work at.
  if p_branch_id is null then
    if v_profile.role <> 'owner' then
      perform private.fail('permission_denied');
    end if;
  else
    perform private.require_branch(v_profile, p_branch_id, 'view_sales');
  end if;

  with
    in_range as (
      select o.*
      from public.orders o
      where o.business_id = v_business_id
        and o.date_key between p_from and p_to
        and (p_branch_id is null or o.branch_id = p_branch_id)
    ),
    completed as (select * from in_range where status = 'completed')
  select jsonb_build_object(
    'sales', (select coalesce(sum(c.total), 0) from completed c),
    'orders', (select count(*) from completed),
    'voided', (select count(*) from in_range r where r.status = 'voided'),
    'voided_total', (select coalesce(sum(r.total), 0) from in_range r where r.status = 'voided'),
    'by_payment_method', (
      select jsonb_object_agg(m.method, jsonb_build_object('sales', m.sales, 'orders', m.orders))
      from (
        select v.method, coalesce(sum(c.total), 0) as sales, count(c.id) as orders
        from (values ('cash'), ('bank_transfer'), ('card')) as v (method)
        left join completed c on c.payment_method = v.method
        group by v.method
      ) m
    ),
    'by_staff', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'staff_id', s.staff_id, 'staff_name', s.staff_name, 'sales', s.sales, 'orders', s.orders
          )
          order by s.sales desc, s.first_sold
        ),
        '[]'::jsonb
      )
      from (
        select
          coalesce(c.staff_id::text, '') as staff_id,
          (array_agg(c.staff_name order by c.created_at))[1] as staff_name,
          sum(c.total) as sales,
          count(*) as orders,
          min(c.created_at) as first_sold
        from completed c
        group by 1
      ) s
    ),
    'by_branch', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object('branch_id', s.branch_id, 'sales', s.sales, 'orders', s.orders)
          order by s.sales desc, s.branch_id
        ),
        '[]'::jsonb
      )
      from (
        select c.branch_id, sum(c.total) as sales, count(*) as orders
        from completed c
        group by c.branch_id
      ) s
    ),
    'by_day', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object('date_key', d.date_key, 'sales', d.sales, 'orders', d.orders)
          order by d.date_key
        ),
        '[]'::jsonb
      )
      from (
        select c.date_key, sum(c.total) as sales, count(*) as orders
        from completed c
        group by c.date_key
      ) d
    ),
    'items', private.item_sales(v_business_id, p_branch_id, p_from, p_to, null),
    'supply_use', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'supply_id', u.supply_id,
            'source_item_id', u.source_item_id,
            'source_item_name', u.source_item_name,
            'used', u.used
          )
          order by u.supply_id, u.used desc, u.first_used
        ),
        '[]'::jsonb
      )
      from (
        select
          m.supply_id,
          m.source_item_id,
          (array_agg(m.source_item_name order by m.created_at))[1] as source_item_name,
          sum(-m.delta) as used,
          min(m.created_at) as first_used
        from public.stock_movements m
        join completed c on c.id = m.order_id
        where m.business_id = v_business_id and m.supply_id is not null and m.type = 'sale'
        group by m.supply_id, m.source_item_id
      ) u
    )
  )
  into v_result;

  return v_result;
end;
$$;

create or replace function public.get_session_state(p_record_login boolean default false) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_profile public.profiles%rowtype;
  v_business public.businesses%rowtype;
  v_access text;
begin
  if v_user_id is null then
    perform private.fail('unauthenticated');
  end if;

  if private.user_is_super_admin(v_user_id) then
    return jsonb_build_object('kind', 'super_admin', 'user_id', v_user_id);
  end if;

  select * into v_profile from public.profiles p where p.id = v_user_id;
  if not found then
    return jsonb_build_object('kind', 'none', 'user_id', v_user_id);
  end if;

  select * into v_business from public.businesses b where b.id = v_profile.business_id;
  v_access := private.business_access_state(v_business.id);

  if p_record_login and v_profile.active and v_access = 'ok' then
    update public.profiles set last_login_at = now() where id = v_user_id;
  end if;

  return jsonb_build_object(
    'kind', 'member',
    'user_id', v_user_id,
    'role', v_profile.role,
    'staff_role', v_profile.staff_role,
    'display_name', v_profile.display_name,
    'username', v_profile.username,
    'active', v_profile.active,
    'access', v_access,
    'business', jsonb_build_object(
      'id', v_business.id,
      'name', v_business.name,
      'business_code', v_business.business_code,
      'currency_code', v_business.currency_code,
      'timezone', v_business.timezone,
      'access_ends_at', v_business.subscription_ends_at,
      'branches_enabled', v_business.branches_enabled,
      'max_branches', v_business.max_branches
    ),
    -- The default first, then by name. Staff see only the open branches they work at.
    'branches', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', b.id, 'name', b.name, 'code', b.code, 'address', b.address, 'phone', b.phone,
          'is_default', b.is_default, 'active', b.active
        )
        order by b.is_default desc, b.name_lower
      )
      from public.branches b
      where b.business_id = v_business.id
        and (
          v_profile.role = 'owner'
          or (b.active and private.works_at(v_profile.id, b.id))
        )
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Managing staff
-- ---------------------------------------------------------------------------

-- Turns a staff account off (signed out everywhere, never deleted) or on.
-- Owners: anyone on their staff. Managers: staff who work only at their
-- branches, other managers excepted.
create or replace function public.set_staff_active(p_staff_id uuid, p_active boolean) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_caller public.profiles := private.require_member(v_user_id);
  v_staff public.profiles%rowtype;
begin
  if p_active is null then
    perform private.fail('validation');
  end if;
  select * into v_staff from public.profiles p
  where p.id = p_staff_id and p.business_id = v_caller.business_id and p.role = 'staff'
  for update;
  if not found then
    perform private.fail(case when v_caller.role = 'owner' then 'not_found' else 'permission_denied' end);
  end if;
  if not private.can_manage_staff(v_caller, p_staff_id) then
    perform private.fail('permission_denied');
  end if;
  if v_staff.active = p_active then
    return;
  end if;

  update public.profiles p set active = p_active where p.id = p_staff_id;

  if not p_active then
    -- Sign them out everywhere. Reads are refused already; this is tidying up.
    begin
      delete from auth.sessions s where s.user_id = p_staff_id;
    exception
      when insufficient_privilege or undefined_table then
        null;
    end;
  end if;

  perform private.audit(
    v_caller.business_id, null, v_user_id,
    case when p_active then 'staff.activate' else 'staff.deactivate' end,
    'staff', p_staff_id::text,
    case when p_active then 'Turned on ' else 'Turned off ' end || v_staff.display_name,
    jsonb_build_object('active', v_staff.active), jsonb_build_object('active', p_active)
  );
end;
$$;

-- Before the reset-staff-password function sets a new password: may the
-- caller (an owner, or a manager of that person's branches) do it?
create or replace function public.staff_reset_precheck(p_owner_id uuid, p_staff_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles := private.require_member(p_owner_id);
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = p_staff_id and p.business_id = v_caller.business_id and p.role = 'staff'
  ) then
    perform private.fail(case when v_caller.role = 'owner' then 'not_found' else 'permission_denied' end);
  end if;
  if not private.can_manage_staff(v_caller, p_staff_id) then
    perform private.fail('permission_denied');
  end if;
end;
$$;

-- Owner only: a staff member's role, the same at every branch they work at.
create function public.set_staff_role(p_staff_id uuid, p_role text) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_staff public.profiles%rowtype;
begin
  if p_role is null or p_role not in ('manager', 'sales', 'inventory', 'viewer') then
    perform private.fail('validation');
  end if;
  select * into v_staff from public.profiles p
  where p.id = p_staff_id and p.business_id = v_business_id and p.role = 'staff'
  for update;
  if not found then
    perform private.fail('not_found');
  end if;
  if v_staff.staff_role = p_role then
    return;
  end if;

  update public.profiles p
  set staff_role = p_role, staff_role_changed_at = now()
  where p.id = p_staff_id;

  perform private.audit(
    v_business_id, null, v_user_id, 'staff.role_change', 'staff', p_staff_id::text,
    'Made ' || v_staff.display_name || ' ' || case p_role
      when 'manager' then 'a manager'
      when 'sales' then 'sales staff'
      when 'inventory' then 'inventory staff'
      else 'a viewer'
    end,
    jsonb_build_object('staff_role', v_staff.staff_role), jsonb_build_object('staff_role', p_role)
  );
end;
$$;

-- Owner only: the open branches a staff member works at (at least one).
-- Branches left out end today and stay in the history.
create function public.set_staff_branches(p_staff_id uuid, p_branch_ids uuid[]) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_staff public.profiles%rowtype;
  v_wanted uuid[];
  v_before uuid[];
begin
  select array_agg(distinct x) into v_wanted from unnest(coalesce(p_branch_ids, '{}')) as x;
  if v_wanted is null or cardinality(v_wanted) > 100 or array_position(v_wanted, null) is not null then
    perform private.fail('validation');
  end if;
  select * into v_staff from public.profiles p
  where p.id = p_staff_id and p.business_id = v_business_id and p.role = 'staff'
  for update;
  if not found then
    perform private.fail('not_found');
  end if;
  if exists (
    select 1 from unnest(v_wanted) as w (id)
    where not exists (
      select 1 from public.branches b where b.id = w.id and b.business_id = v_business_id
    )
  ) then
    perform private.fail('not_found');
  end if;
  if exists (
    select 1 from unnest(v_wanted) as w (id)
    join public.branches b on b.id = w.id
    where not b.active and not private.works_at(p_staff_id, b.id)
  ) then
    perform private.fail('branch_inactive');
  end if;

  select coalesce(array_agg(s.branch_id order by s.branch_id), '{}') into v_before
  from public.staff_branches s
  where s.profile_id = p_staff_id and s.ended_at is null;

  update public.staff_branches s
  set ended_at = now()
  where s.profile_id = p_staff_id and s.ended_at is null and not (s.branch_id = any (v_wanted));

  insert into public.staff_branches (business_id, profile_id, branch_id, assigned_by)
  select v_business_id, p_staff_id, w.id, v_user_id
  from unnest(v_wanted) as w (id)
  where not private.works_at(p_staff_id, w.id);

  if v_before is distinct from (select array_agg(x order by x) from unnest(v_wanted) as x) then
    perform private.audit(
      v_business_id, null, v_user_id, 'staff.branches', 'staff', p_staff_id::text,
      'Changed where ' || v_staff.display_name || ' works',
      jsonb_build_object('branch_ids', to_jsonb(v_before)),
      jsonb_build_object('branch_ids', (select to_jsonb(array_agg(x order by x)) from unnest(v_wanted) as x))
    );
  end if;
end;
$$;

grant execute on function public.set_staff_role(uuid, text) to authenticated;
grant execute on function public.set_staff_branches(uuid, uuid[]) to authenticated;
