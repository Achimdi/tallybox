-- Branches: one business, several locations.
--
--   - Every business has branches; exactly one active default branch. Existing
--     businesses get a default "Main branch" here, and new businesses get one
--     automatically. Branches are deactivated, never deleted.
--   - More than one branch is opt-in per business: the developer sets
--     branches_enabled and max_branches.
--   - The catalogue (items, supplies, prices, costs) stays business-wide. Stock
--     is per branch: branch_item_stock and branch_supply_stock. Each branch's
--     quantity always equals the sum of its own ledger movements.
--   - Orders, held orders, restocks, the ledger and daily totals belong to a
--     branch. Every function that takes a branch treats a missing one as the
--     business's default branch, so apps opened before this change keep
--     working.
--   - items.quantity and supplies.quantity are kept equal to the default
--     branch's stock (for those older apps). They will be removed later, in
--     a separate migration.
--   - audit_log: an append-only record of important actions, written only by
--     the database functions themselves, in the same transaction.

-- ---------------------------------------------------------------------------
-- Branches
-- ---------------------------------------------------------------------------

alter table public.businesses
  add column branches_enabled boolean not null default false,
  add column max_branches integer not null default 1 check (max_branches between 1 and 100);

create table public.branches (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete restrict,
  name text not null check (char_length(name) between 1 and 80),
  name_lower text generated always as (lower(name)) stored,
  -- Lowercase letters, digits and hyphens, 2 to 20, unique within the business.
  code text not null check (code ~ '^[a-z0-9][a-z0-9-]{0,18}[a-z0-9]$'),
  address text check (char_length(address) <= 200),
  phone text check (char_length(phone) <= 30),
  is_default boolean not null default false,
  active boolean not null default true,
  deactivated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, code),
  unique (business_id, name_lower),
  unique (id, business_id),
  -- The default branch is always open.
  check (active or not is_default),
  check (active = (deactivated_at is null))
);

create unique index branches_one_default on public.branches (business_id) where is_default;

create trigger branches_no_delete
  before delete on public.branches
  for each row execute function private.forbid_change();
create trigger branches_touch_updated_at
  before update on public.branches
  for each row execute function private.touch_updated_at();

-- The business's default branch.
create function private.default_branch(p_business_id uuid) returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select b.id from public.branches b where b.business_id = p_business_id and b.is_default
$$;

-- Every new business starts with its default branch.
create function private.add_default_branch() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.branches (business_id, name, code, is_default)
  values (new.id, 'Main branch', 'main', true);
  return null;
end;
$$;

create trigger businesses_add_default_branch
  after insert on public.businesses
  for each row execute function private.add_default_branch();

insert into public.branches (business_id, name, code, is_default)
select b.id, 'Main branch', 'main', true
from public.businesses b
where not exists (select 1 from public.branches x where x.business_id = b.id);

-- ---------------------------------------------------------------------------
-- Stock per branch
-- ---------------------------------------------------------------------------

create table public.branch_item_stock (
  branch_id uuid not null,
  item_id uuid not null,
  business_id uuid not null,
  quantity integer not null default 0 check (quantity >= 0),
  -- This branch's own low-stock level for the item. Null: the item's level.
  low_stock_level integer check (low_stock_level between 0 and 1000000),
  primary key (branch_id, item_id),
  foreign key (branch_id, business_id) references public.branches (id, business_id),
  foreign key (item_id, business_id) references public.items (id, business_id)
);

create table public.branch_supply_stock (
  branch_id uuid not null,
  supply_id uuid not null,
  business_id uuid not null,
  quantity integer not null default 0 check (quantity >= 0),
  low_stock_level integer check (low_stock_level between 0 and 1000000),
  primary key (branch_id, supply_id),
  foreign key (branch_id, business_id) references public.branches (id, business_id),
  foreign key (supply_id, business_id) references public.supplies (id, business_id)
);

create index branch_item_stock_item_idx on public.branch_item_stock (business_id, item_id);
create index branch_supply_stock_supply_idx on public.branch_supply_stock (business_id, supply_id);

-- Today's stock is the default branch's stock.
insert into public.branch_item_stock (branch_id, item_id, business_id, quantity)
select private.default_branch(i.business_id), i.id, i.business_id, i.quantity
from public.items i;

insert into public.branch_supply_stock (branch_id, supply_id, business_id, quantity)
select private.default_branch(s.business_id), s.id, s.business_id, s.quantity
from public.supplies s;

-- Apps opened before branches read items.quantity and supplies.quantity: keep
-- them equal to the default branch.
create function private.mirror_default_item_stock() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.branch_id = private.default_branch(new.business_id) then
    update public.items i set quantity = new.quantity
    where i.id = new.item_id and i.quantity <> new.quantity;
  end if;
  return null;
end;
$$;

create function private.mirror_default_supply_stock() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.branch_id = private.default_branch(new.business_id) then
    update public.supplies s set quantity = new.quantity
    where s.id = new.supply_id and s.quantity <> new.quantity;
  end if;
  return null;
end;
$$;

create trigger branch_item_stock_mirror
  after insert or update of quantity on public.branch_item_stock
  for each row execute function private.mirror_default_item_stock();
create trigger branch_supply_stock_mirror
  after insert or update of quantity on public.branch_supply_stock
  for each row execute function private.mirror_default_supply_stock();

-- ---------------------------------------------------------------------------
-- A branch on every operational record
-- ---------------------------------------------------------------------------

alter table public.stock_movements add column branch_id uuid;
alter table public.orders add column branch_id uuid;
alter table public.held_orders add column branch_id uuid;
alter table public.restocks add column branch_id uuid;
alter table public.daily_summaries add column branch_id uuid;

-- Everything so far happened at the default branch. The history guards are
-- paused for this one backfill, inside this migration's transaction.
alter table public.stock_movements disable trigger stock_movements_append_only;
alter table public.restocks disable trigger restocks_append_only;
alter table public.orders disable trigger orders_only_void;

update public.stock_movements m set branch_id = private.default_branch(m.business_id)
where m.branch_id is null;
update public.restocks r set branch_id = private.default_branch(r.business_id)
where r.branch_id is null;
update public.orders o set branch_id = private.default_branch(o.business_id)
where o.branch_id is null;
update public.held_orders h set branch_id = private.default_branch(h.business_id)
where h.branch_id is null;
update public.daily_summaries d set branch_id = private.default_branch(d.business_id)
where d.branch_id is null;

alter table public.stock_movements enable trigger stock_movements_append_only;
alter table public.restocks enable trigger restocks_append_only;
alter table public.orders enable trigger orders_only_void;

alter table public.stock_movements
  alter column branch_id set not null,
  add constraint stock_movements_branch_fk
    foreign key (branch_id, business_id) references public.branches (id, business_id);
alter table public.orders
  alter column branch_id set not null,
  add constraint orders_branch_fk
    foreign key (branch_id, business_id) references public.branches (id, business_id);
alter table public.held_orders
  alter column branch_id set not null,
  add constraint held_orders_branch_fk
    foreign key (branch_id, business_id) references public.branches (id, business_id);
alter table public.restocks
  alter column branch_id set not null,
  add constraint restocks_branch_fk
    foreign key (branch_id, business_id) references public.branches (id, business_id);
alter table public.daily_summaries
  alter column branch_id set not null,
  add constraint daily_summaries_branch_fk
    foreign key (branch_id, business_id) references public.branches (id, business_id),
  drop constraint daily_summaries_pkey,
  add primary key (business_id, branch_id, date_key);

create index orders_branch_date_idx on public.orders (business_id, branch_id, date_key desc, created_at desc);
create index stock_movements_branch_item_idx on public.stock_movements (branch_id, item_id, created_at desc);
create index stock_movements_branch_supply_idx on public.stock_movements (branch_id, supply_id, created_at desc);
create index held_orders_branch_idx on public.held_orders (business_id, branch_id, updated_at desc);
create index restocks_branch_idx on public.restocks (business_id, branch_id, received_on desc);

-- A safety net for anything that still saves without a branch (an older app,
-- or a direct insert in a test): it belongs to the default branch.
create function private.fill_default_branch() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.branch_id is null then
    new.branch_id := private.default_branch(new.business_id);
  end if;
  return new;
end;
$$;

create trigger stock_movements_default_branch before insert on public.stock_movements
  for each row execute function private.fill_default_branch();
create trigger orders_default_branch before insert on public.orders
  for each row execute function private.fill_default_branch();
create trigger held_orders_default_branch before insert on public.held_orders
  for each row execute function private.fill_default_branch();
create trigger restocks_default_branch before insert on public.restocks
  for each row execute function private.fill_default_branch();
create trigger daily_summaries_default_branch before insert on public.daily_summaries
  for each row execute function private.fill_default_branch();

-- ---------------------------------------------------------------------------
-- Audit log
-- ---------------------------------------------------------------------------

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete restrict,
  -- Null for business-wide actions (settings, the catalogue).
  branch_id uuid,
  actor_user_id uuid references auth.users (id) on delete set null,
  actor_name text not null,
  actor_role text not null check (actor_role in ('owner', 'staff', 'super_admin', 'system')),
  -- "order.void", "stock.adjust", "branch.create"...
  action text not null check (action ~ '^[a-z_]+\.[a-z_]+$'),
  entity_type text not null check (char_length(entity_type) between 1 and 40),
  entity_id text,
  description text not null check (char_length(description) <= 300),
  before_data jsonb,
  after_data jsonb,
  metadata jsonb,
  created_at timestamptz not null default now(),
  foreign key (branch_id, business_id) references public.branches (id, business_id)
);

create index audit_log_business_idx on public.audit_log (business_id, created_at desc);
create index audit_log_branch_idx on public.audit_log (business_id, branch_id, created_at desc);
create index audit_log_actor_idx on public.audit_log (business_id, actor_user_id, created_at desc);
create index audit_log_action_idx on public.audit_log (business_id, action, created_at desc);

create trigger audit_log_append_only
  before update or delete on public.audit_log
  for each row execute function private.forbid_change();
create trigger audit_log_no_truncate
  before truncate on public.audit_log
  for each statement execute function private.forbid_change();

-- Writes one audit entry. Who did it is always worked out here, from the
-- signed-in user; nothing the browser says about it is trusted.
create function private.audit(
  p_business_id uuid,
  p_branch_id uuid,
  p_actor_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id text,
  p_description text,
  p_before jsonb default null,
  p_after jsonb default null,
  p_metadata jsonb default null
) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_name text;
begin
  if p_actor_id is null then
    v_role := 'system';
    v_name := 'Tallybox';
  elsif private.user_is_super_admin(p_actor_id) then
    v_role := 'super_admin';
    v_name := 'Tallybox support';
  else
    select p.role, p.display_name into v_role, v_name from public.profiles p where p.id = p_actor_id;
    v_role := coalesce(v_role, 'system');
    v_name := coalesce(v_name, 'Unknown');
  end if;

  insert into public.audit_log (
    business_id, branch_id, actor_user_id, actor_name, actor_role, action, entity_type,
    entity_id, description, before_data, after_data, metadata
  ) values (
    p_business_id, p_branch_id, p_actor_id, v_name, v_role, p_action, p_entity_type,
    p_entity_id, left(p_description, 300), p_before, p_after, p_metadata
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security: read-only, own business only
-- ---------------------------------------------------------------------------

alter table public.branches enable row level security;
alter table public.branch_item_stock enable row level security;
alter table public.branch_supply_stock enable row level security;
alter table public.audit_log enable row level security;

grant select on public.branches, public.branch_item_stock, public.branch_supply_stock,
  public.audit_log to authenticated;

create policy "Members read their business's open branches; owners all"
  on public.branches for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and (active or (select private.my_role()) = 'owner')
  );

create policy "Members read their business's branch stock"
  on public.branch_item_stock for select to authenticated
  using (business_id = (select private.my_business_id()));

create policy "Members read their business's branch supplies"
  on public.branch_supply_stock for select to authenticated
  using (business_id = (select private.my_business_id()));

create policy "Owners read their business's audit log"
  on public.audit_log for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and (select private.my_role()) = 'owner'
  );

-- ---------------------------------------------------------------------------
-- Helpers for stock at a branch
-- ---------------------------------------------------------------------------

-- The branch an action happens at: the one given (it must be this business's
-- and open), or the default branch when none is given.
create function private.use_branch(p_business_id uuid, p_branch_id uuid) returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch public.branches%rowtype;
begin
  if p_branch_id is null then
    select * into v_branch from public.branches b
    where b.business_id = p_business_id and b.is_default;
  else
    select * into v_branch from public.branches b
    where b.id = p_branch_id and b.business_id = p_business_id;
  end if;
  if not found then
    perform private.fail('not_found');
  end if;
  if not v_branch.active then
    perform private.fail('branch_inactive');
  end if;
  return v_branch.id;
end;
$$;

-- Locks an item's stock row at a branch (making it, at 0, the first time) and
-- returns the quantity. The item itself is locked first, then its branch row,
-- and callers go through items, then supplies, each by id: the same order
-- everywhere, so two changes at the same moment can never deadlock.
create function private.lock_item_stock(p_business_id uuid, p_branch_id uuid, p_item_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_quantity integer;
begin
  perform 1 from public.items i
  where i.id = p_item_id and i.business_id = p_business_id
  for update;
  insert into public.branch_item_stock (branch_id, item_id, business_id)
  values (p_branch_id, p_item_id, p_business_id)
  on conflict (branch_id, item_id) do nothing;
  select s.quantity into v_quantity
  from public.branch_item_stock s
  where s.branch_id = p_branch_id and s.item_id = p_item_id
  for update;
  return v_quantity;
end;
$$;

create function private.lock_supply_stock(p_business_id uuid, p_branch_id uuid, p_supply_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_quantity integer;
begin
  perform 1 from public.supplies s
  where s.id = p_supply_id and s.business_id = p_business_id
  for update;
  insert into public.branch_supply_stock (branch_id, supply_id, business_id)
  values (p_branch_id, p_supply_id, p_business_id)
  on conflict (branch_id, supply_id) do nothing;
  select s.quantity into v_quantity
  from public.branch_supply_stock s
  where s.branch_id = p_branch_id and s.supply_id = p_supply_id
  for update;
  return v_quantity;
end;
$$;

-- The one way an item's stock changes: its branch quantity and a ledger entry,
-- together. Returns the new quantity.
create function private.change_item_stock(
  p_business_id uuid,
  p_branch_id uuid,
  p_item_id uuid,
  p_item_name text,
  p_type text,
  p_delta integer,
  p_user_id uuid,
  p_user_name text,
  p_date_key date,
  p_order_id uuid default null,
  p_restock_id uuid default null,
  p_supplier text default null,
  p_unit_cost bigint default null,
  p_reason text default null,
  p_note text default null
) returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_before integer := private.lock_item_stock(p_business_id, p_branch_id, p_item_id);
begin
  update public.branch_item_stock s set quantity = v_before + p_delta
  where s.branch_id = p_branch_id and s.item_id = p_item_id;

  insert into public.stock_movements (
    business_id, branch_id, item_id, item_name, type, delta, quantity_before, quantity_after,
    order_id, restock_id, supplier, unit_cost, reason, note, created_by, created_by_name, date_key
  ) values (
    p_business_id, p_branch_id, p_item_id, p_item_name, p_type, p_delta, v_before, v_before + p_delta,
    p_order_id, p_restock_id, p_supplier, p_unit_cost, p_reason, p_note, p_user_id, p_user_name, p_date_key
  );
  return v_before + p_delta;
end;
$$;

create function private.change_supply_stock(
  p_business_id uuid,
  p_branch_id uuid,
  p_supply_id uuid,
  p_supply_name text,
  p_type text,
  p_delta integer,
  p_user_id uuid,
  p_user_name text,
  p_date_key date,
  p_order_id uuid default null,
  p_restock_id uuid default null,
  p_supplier text default null,
  p_unit_cost bigint default null,
  p_reason text default null,
  p_note text default null,
  p_source_item_id uuid default null,
  p_source_item_name text default null
) returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_before integer := private.lock_supply_stock(p_business_id, p_branch_id, p_supply_id);
begin
  update public.branch_supply_stock s set quantity = v_before + p_delta
  where s.branch_id = p_branch_id and s.supply_id = p_supply_id;

  insert into public.stock_movements (
    business_id, branch_id, supply_id, item_name, source_item_id, source_item_name, type, delta,
    quantity_before, quantity_after, order_id, restock_id, supplier, unit_cost, reason, note,
    created_by, created_by_name, date_key
  ) values (
    p_business_id, p_branch_id, p_supply_id, p_supply_name, p_source_item_id, p_source_item_name,
    p_type, p_delta, v_before, v_before + p_delta, p_order_id, p_restock_id, p_supplier, p_unit_cost,
    p_reason, p_note, p_user_id, p_user_name, p_date_key
  );
  return v_before + p_delta;
end;
$$;

-- For tests and operations: stock whose branch quantity does not match that
-- branch's ledger. Should always return nothing.
drop function private.stock_mismatches(uuid);

create function private.stock_mismatches(p_business_id uuid)
returns table (kind text, branch_id uuid, id uuid, quantity integer, ledger_total bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with item_ledger as (
    select m.branch_id, m.item_id as id, sum(m.delta) as total
    from public.stock_movements m
    where m.business_id = p_business_id and m.item_id is not null
    group by m.branch_id, m.item_id
  ),
  supply_ledger as (
    select m.branch_id, m.supply_id as id, sum(m.delta) as total
    from public.stock_movements m
    where m.business_id = p_business_id and m.supply_id is not null
    group by m.branch_id, m.supply_id
  )
  select 'item', coalesce(s.branch_id, l.branch_id), coalesce(s.item_id, l.id),
    coalesce(s.quantity, 0), coalesce(l.total, 0)
  from (select * from public.branch_item_stock x where x.business_id = p_business_id) s
  full join item_ledger l on l.branch_id = s.branch_id and l.id = s.item_id
  where coalesce(s.quantity, 0) <> coalesce(l.total, 0)
  union all
  select 'supply', coalesce(s.branch_id, l.branch_id), coalesce(s.supply_id, l.id),
    coalesce(s.quantity, 0), coalesce(l.total, 0)
  from (select * from public.branch_supply_stock x where x.business_id = p_business_id) s
  full join supply_ledger l on l.branch_id = s.branch_id and l.id = s.supply_id
  where coalesce(s.quantity, 0) <> coalesce(l.total, 0)
$$;

-- ---------------------------------------------------------------------------
-- Daily totals per branch
-- ---------------------------------------------------------------------------

drop function private.add_to_daily_summary(uuid, date, text, bigint, boolean);

create function private.add_to_daily_summary(
  p_business_id uuid,
  p_branch_id uuid,
  p_date_key date,
  p_payment_method text,
  p_total bigint,
  p_voided boolean
) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  insert into public.daily_summaries (business_id, branch_id, date_key)
  values (p_business_id, p_branch_id, p_date_key)
  on conflict (business_id, branch_id, date_key) do nothing;

  if p_voided then
    update public.daily_summaries d
    set
      total_sales = d.total_sales - p_total,
      order_count = d.order_count - 1,
      voided_count = d.voided_count + 1,
      voided_total = d.voided_total + p_total,
      by_payment_method = jsonb_set(
        d.by_payment_method, array[p_payment_method],
        to_jsonb((d.by_payment_method ->> p_payment_method)::bigint - p_total)
      )
    where d.business_id = p_business_id and d.branch_id = p_branch_id and d.date_key = p_date_key;
  else
    update public.daily_summaries d
    set
      total_sales = d.total_sales + p_total,
      order_count = d.order_count + 1,
      by_payment_method = jsonb_set(
        d.by_payment_method, array[p_payment_method],
        to_jsonb((d.by_payment_method ->> p_payment_method)::bigint + p_total)
      )
    where d.business_id = p_business_id and d.branch_id = p_branch_id and d.date_key = p_date_key;
  end if;
end;
$$;

-- One day's totals: one branch, or every branch added up (p_branch_id null).
drop function private.day_summary(uuid, date);

create function private.day_summary(p_business_id uuid, p_branch_id uuid, p_date date) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'date_key', p_date,
    'sales', coalesce(sum(d.total_sales), 0),
    'orders', coalesce(sum(d.order_count), 0),
    'voided', coalesce(sum(d.voided_count), 0),
    'voided_total', coalesce(sum(d.voided_total), 0),
    'by_payment_method', jsonb_build_object(
      'cash', coalesce(sum((d.by_payment_method ->> 'cash')::bigint), 0),
      'bank_transfer', coalesce(sum((d.by_payment_method ->> 'bank_transfer')::bigint), 0),
      'card', coalesce(sum((d.by_payment_method ->> 'card')::bigint), 0)
    )
  )
  from public.daily_summaries d
  where d.business_id = p_business_id
    and d.date_key = p_date
    and (p_branch_id is null or d.branch_id = p_branch_id)
$$;

-- Best sellers among completed orders: one branch, or all (p_branch_id null).
drop function private.item_sales(uuid, date, date, integer);

create function private.item_sales(
  p_business_id uuid,
  p_branch_id uuid,
  p_from date,
  p_to date,
  p_limit integer
) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object('item_id', s.item_id, 'name', s.name, 'quantity', s.quantity, 'sales', s.sales)
      order by s.sales desc, s.quantity desc, s.first_sold, s.first_line
    ),
    '[]'::jsonb
  )
  from (
    select
      l.item_id,
      (array_agg(l.name order by o.created_at, l.line_no))[1] as name,
      sum(l.qty) as quantity,
      sum(l.line_total) as sales,
      min(o.created_at) as first_sold,
      min(l.line_no) as first_line
    from public.orders o
    join public.order_lines l on l.order_id = o.id and l.business_id = o.business_id
    where o.business_id = p_business_id
      and (p_branch_id is null or o.branch_id = p_branch_id)
      and o.status = 'completed'
      and o.date_key between p_from and p_to
    group by l.item_id
    order by sales desc, quantity desc, first_sold, first_line
    limit p_limit
  ) s
$$;

-- ---------------------------------------------------------------------------
-- Items and supplies: opening stock goes to a branch
-- ---------------------------------------------------------------------------

drop function public.upsert_item(uuid, text, text, text, bigint, bigint, integer, integer, boolean, jsonb);

-- Creates an item, or updates it if it already exists (the app chooses the id,
-- so a retry never creates two). Stock is NOT changed here, except the opening
-- count of a new item that counts its own stock, which goes to p_branch_id
-- (the default branch when null). A change to how stock is counted applies to
-- new sales only and is recorded in stock_mode_changes.
create function public.upsert_item(
  p_item_id uuid,
  p_name text,
  p_category text,
  p_unit text,
  p_price bigint,
  p_cost_price bigint,
  p_low_stock_level integer,
  p_opening_quantity integer default 0,
  p_tracks_own_stock boolean default true,
  p_supplies jsonb default '[]'::jsonb,
  p_branch_id uuid default null
) returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_name text := private.clean_text(p_name);
  v_category text := private.clean_text(p_category);
  v_unit text := private.clean_text(p_unit);
  v_opening integer := coalesce(p_opening_quantity, 0);
  v_supplies jsonb := coalesce(p_supplies, '[]'::jsonb);
  v_branch_id uuid;
  v_existing public.items%rowtype;
  v_old_cost bigint;
  v_before jsonb;
  v_after jsonb;
  v_low integer;
  v_constraint text;
begin
  if p_item_id is null
    or v_name is null or char_length(v_name) > 80
    or char_length(coalesce(v_category, '')) > 40
    or char_length(coalesce(v_unit, '')) > 20
    or p_price is null or p_price not between 0 and 1000000000000
    or p_cost_price not between 0 and 1000000000000
    or p_low_stock_level not between 0 and 1000000
    or v_opening not between 0 and 1000000000
    or p_tracks_own_stock is null
    or jsonb_typeof(v_supplies) is distinct from 'array'
    or jsonb_array_length(v_supplies) > 10 then
    perform private.fail('validation');
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(v_supplies) as s (supply_id uuid, units_per_sale integer)
    where s.supply_id is null or s.units_per_sale is null or s.units_per_sale not between 1 and 1000
  )
  or (
    select count(distinct s.supply_id)
    from jsonb_to_recordset(v_supplies) as s (supply_id uuid)
  ) <> jsonb_array_length(v_supplies) then
    perform private.fail('validation');
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(v_supplies) as s (supply_id uuid)
    where not exists (
      select 1 from public.supplies x where x.id = s.supply_id and x.business_id = v_business_id
    )
  ) then
    perform private.fail('not_found');
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(v_supplies) as s (supply_id uuid)
    join public.supplies x on x.id = s.supply_id
    where not x.active
  ) then
    perform private.fail('item_archived');
  end if;

  select * into v_existing from public.items i
  where i.id = p_item_id and i.business_id = v_business_id
  for update;

  if found then
    select c.cost_price into v_old_cost from public.item_costs c where c.item_id = p_item_id;
    v_before := private.stock_mode_of(p_item_id);
    update public.items i
    set
      name = v_name,
      category = v_category,
      unit = v_unit,
      price = p_price,
      tracks_own_stock = p_tracks_own_stock,
      low_stock_level = coalesce(p_low_stock_level, i.low_stock_level)
    where i.id = p_item_id;
  else
    if not p_tracks_own_stock and v_opening > 0 then
      perform private.fail('validation');
    end if;
    v_branch_id := private.use_branch(v_business_id, p_branch_id);

    select coalesce(p_low_stock_level, b.default_low_stock_level) into v_low
    from public.businesses b
    where b.id = v_business_id;

    insert into public.items (
      id, business_id, name, category, unit, price, tracks_own_stock, quantity, low_stock_level
    ) values (
      p_item_id, v_business_id, v_name, v_category, v_unit, p_price, p_tracks_own_stock, 0, v_low
    );

    -- The opening count is added at the branch. Nothing is deducted from supplies.
    if v_opening > 0 then
      perform private.change_item_stock(
        v_business_id, v_branch_id, p_item_id, v_name, 'opening', v_opening,
        v_user_id, private.display_name(v_user_id), private.business_today(v_business_id)
      );
    end if;
  end if;

  delete from public.item_supplies s where s.item_id = p_item_id;
  insert into public.item_supplies (item_id, supply_id, business_id, units_per_sale)
  select p_item_id, s.supply_id, v_business_id, s.units_per_sale
  from jsonb_to_recordset(v_supplies) as s (supply_id uuid, units_per_sale integer);

  if v_existing.id is not null then
    v_after := private.stock_mode_of(p_item_id);
    if v_after is distinct from v_before then
      insert into public.stock_mode_changes (
        business_id, item_id, changed_by, changed_by_name, before, after
      ) values (
        v_business_id, p_item_id, v_user_id, private.display_name(v_user_id), v_before, v_after
      );
    end if;
  end if;

  if p_cost_price is null then
    delete from public.item_costs c where c.item_id = p_item_id;
  else
    insert into public.item_costs as c (item_id, business_id, cost_price)
    values (p_item_id, v_business_id, p_cost_price)
    on conflict (item_id) do update set cost_price = excluded.cost_price, updated_at = now();
  end if;

  if v_existing.id is null then
    perform private.audit(
      v_business_id, v_branch_id, v_user_id, 'item.create', 'item', p_item_id::text,
      'Added ' || v_name, null,
      jsonb_build_object('name', v_name, 'price', p_price, 'cost_price', p_cost_price,
        'opening_quantity', v_opening, 'tracks_own_stock', p_tracks_own_stock)
    );
  elsif (v_existing.name, v_existing.price, v_existing.category, v_existing.unit,
         v_existing.low_stock_level, v_existing.tracks_own_stock, v_old_cost)
        is distinct from
        (v_name, p_price, v_category, v_unit, coalesce(p_low_stock_level, v_existing.low_stock_level),
         p_tracks_own_stock, p_cost_price)
        or v_after is distinct from v_before then
    perform private.audit(
      v_business_id, null, v_user_id,
      case when v_existing.price <> p_price then 'item.price_change' else 'item.update' end,
      'item', p_item_id::text,
      case when v_existing.price <> p_price then 'Changed the price of ' || v_name
           else 'Changed ' || v_name end,
      jsonb_build_object('name', v_existing.name, 'price', v_existing.price, 'cost_price', v_old_cost,
        'category', v_existing.category, 'unit', v_existing.unit,
        'low_stock_level', v_existing.low_stock_level, 'stock_mode', v_before),
      jsonb_build_object('name', v_name, 'price', p_price, 'cost_price', p_cost_price,
        'category', v_category, 'unit', v_unit,
        'low_stock_level', coalesce(p_low_stock_level, v_existing.low_stock_level), 'stock_mode', v_after)
    );
  end if;

  return p_item_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'items_business_id_name_lower_key' then
      perform private.fail('item_name_taken');
    end if;
    if v_constraint = 'items_pkey' then
      perform private.fail('conflict');
    end if;
    raise;
  when invalid_text_representation or numeric_value_out_of_range then
    perform private.fail('validation');
end;
$$;

drop function public.upsert_supply(uuid, text, text, bigint, integer, integer);

-- Creates a supply, or updates it if it already exists (the app chooses the id).
-- Stock is NOT changed here, except the opening count of a new supply, which
-- goes to p_branch_id (the default branch when null).
create function public.upsert_supply(
  p_supply_id uuid,
  p_name text,
  p_unit text,
  p_cost_price bigint,
  p_low_stock_level integer,
  p_opening_quantity integer default 0,
  p_branch_id uuid default null
) returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_name text := private.clean_text(p_name);
  v_unit text := private.clean_text(p_unit);
  v_opening integer := coalesce(p_opening_quantity, 0);
  v_existing public.supplies%rowtype;
  v_old_cost bigint;
  v_branch_id uuid;
  v_low integer;
  v_constraint text;
begin
  if p_supply_id is null
    or v_name is null or char_length(v_name) > 80
    or char_length(coalesce(v_unit, '')) > 20
    or p_cost_price not between 0 and 1000000000000
    or p_low_stock_level not between 0 and 1000000
    or v_opening not between 0 and 1000000000 then
    perform private.fail('validation');
  end if;

  select * into v_existing from public.supplies s
  where s.id = p_supply_id and s.business_id = v_business_id
  for update;

  if found then
    select c.cost_price into v_old_cost from public.supply_costs c where c.supply_id = p_supply_id;
    update public.supplies s
    set name = v_name, unit = v_unit, low_stock_level = coalesce(p_low_stock_level, s.low_stock_level)
    where s.id = p_supply_id;
  else
    v_branch_id := private.use_branch(v_business_id, p_branch_id);
    select coalesce(p_low_stock_level, b.default_low_stock_level) into v_low
    from public.businesses b
    where b.id = v_business_id;

    insert into public.supplies (id, business_id, name, unit, quantity, low_stock_level)
    values (p_supply_id, v_business_id, v_name, v_unit, 0, v_low);

    if v_opening > 0 then
      perform private.change_supply_stock(
        v_business_id, v_branch_id, p_supply_id, v_name, 'opening', v_opening,
        v_user_id, private.display_name(v_user_id), private.business_today(v_business_id)
      );
    end if;
  end if;

  if p_cost_price is null then
    delete from public.supply_costs c where c.supply_id = p_supply_id;
  else
    insert into public.supply_costs as c (supply_id, business_id, cost_price)
    values (p_supply_id, v_business_id, p_cost_price)
    on conflict (supply_id) do update set cost_price = excluded.cost_price, updated_at = now();
  end if;

  if v_existing.id is null then
    perform private.audit(
      v_business_id, v_branch_id, v_user_id, 'supply.create', 'supply', p_supply_id::text,
      'Added the supply ' || v_name, null,
      jsonb_build_object('name', v_name, 'unit', v_unit, 'cost_price', p_cost_price,
        'opening_quantity', v_opening)
    );
  elsif (v_existing.name, v_existing.unit, v_existing.low_stock_level, v_old_cost)
        is distinct from
        (v_name, v_unit, coalesce(p_low_stock_level, v_existing.low_stock_level), p_cost_price) then
    perform private.audit(
      v_business_id, null, v_user_id, 'supply.update', 'supply', p_supply_id::text,
      'Changed the supply ' || v_name,
      jsonb_build_object('name', v_existing.name, 'unit', v_existing.unit,
        'low_stock_level', v_existing.low_stock_level, 'cost_price', v_old_cost),
      jsonb_build_object('name', v_name, 'unit', v_unit,
        'low_stock_level', coalesce(p_low_stock_level, v_existing.low_stock_level), 'cost_price', p_cost_price)
    );
  end if;

  return p_supply_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'supplies_business_id_name_lower_key' then
      perform private.fail('supply_name_taken');
    end if;
    if v_constraint = 'supplies_pkey' then
      perform private.fail('conflict');
    end if;
    raise;
end;
$$;

-- ---------------------------------------------------------------------------
-- Restock and adjust at a branch
-- ---------------------------------------------------------------------------

drop function public.record_restock(uuid, date, text, text, jsonb);

-- Records one delivery of items and supplies at a branch (the default branch
-- when p_branch_id is null). Saving the same p_client_id twice returns the
-- first delivery and adds nothing.
create function public.record_restock(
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
  v_business_id uuid := private.require_owner(v_user_id);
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

drop function public.adjust_stock(uuid, uuid, integer, integer, text, text);

-- Sets an item's own stock, or a supply, at a branch to what was actually
-- counted, with a reason. p_expected_quantity is what the person saw when they
-- counted: if stock changed since, the adjustment is refused with 'conflict'.
create function public.adjust_stock(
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
  v_business_id uuid := private.require_owner(v_user_id);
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

-- ---------------------------------------------------------------------------
-- Orders at a branch
-- ---------------------------------------------------------------------------

drop function public.create_order(uuid, jsonb, text, text, boolean, text, text, text, uuid);

-- Confirms an order at a branch (the default branch when p_branch_id is null)
-- and takes that branch's stock, in one transaction. Own stock can refuse
-- (insufficient_stock); shared supplies give what is counted and stop at 0.
-- Confirming the same p_client_order_id twice returns the first order.
create function public.create_order(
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

drop function public.create_offline_order(uuid, text, timestamptz, jsonb, text, text, text, text, text);

-- Records a sale made offline at the branch where it was made (p_branch_id,
-- the default branch when null, for phones that kept sales from before
-- branches). The same rules as before: never refused over stock (counts stop
-- at 0, flagged), keeps its time, names and prices, idempotent.
create function public.create_offline_order(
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

-- Cancels a completed order: each of its own sale entries is reversed at the
-- branch it was taken from, the day's totals go down, and the order is kept,
-- marked voided, with the reason.
create or replace function public.void_order(p_order_id uuid, p_reason text) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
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

drop function public.save_held_order(uuid, jsonb, text, text, text);

-- Saves a cart while waiting for payment, at a branch (the default branch when
-- null; an edited hold keeps its branch). Takes and reserves no stock.
create function public.save_held_order(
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

  select h.id into v_held_id
  from public.held_orders h
  where h.id = p_held_order_id
    and h.business_id = v_business_id
    and (v_profile.role = 'owner' or h.staff_id = v_user_id)
  for update;

  if v_held_id is not null then
    update public.held_orders
    set customer_name = v_customer_name, customer_phone = v_customer_phone, note = v_note,
        updated_at = now()
    where id = v_held_id;
    delete from public.held_order_lines where held_order_id = v_held_id;
  else
    v_branch_id := private.use_branch(v_business_id, p_branch_id);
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

-- ---------------------------------------------------------------------------
-- Dashboard and reports: one branch, or all of them
-- ---------------------------------------------------------------------------

drop function public.owner_dashboard();

-- Today and yesterday in the business's own time zone, and today's best
-- sellers, for one branch or every branch together (p_branch_id null).
create function public.owner_dashboard(p_branch_id uuid default null) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business_id uuid := private.require_owner((select auth.uid()));
  v_today date := private.business_today(v_business_id);
begin
  if p_branch_id is not null and not exists (
    select 1 from public.branches b where b.id = p_branch_id and b.business_id = v_business_id
  ) then
    perform private.fail('not_found');
  end if;
  return jsonb_build_object(
    'today', private.day_summary(v_business_id, p_branch_id, v_today),
    'yesterday', private.day_summary(v_business_id, p_branch_id, v_today - 1),
    'top_items_today', private.item_sales(v_business_id, p_branch_id, v_today, v_today, 5)
  );
end;
$$;

drop function public.sales_report(date, date);

-- The sums over orders for a range of business days (at most 366), for one
-- branch or every branch together (p_branch_id null).
create function public.sales_report(p_from date, p_to date, p_branch_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business_id uuid := private.require_owner((select auth.uid()));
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

-- ---------------------------------------------------------------------------
-- Who is signed in: now with the business's branches
-- ---------------------------------------------------------------------------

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
    -- The default first, then by name. Staff see only open branches.
    'branches', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', b.id, 'name', b.name, 'code', b.code, 'address', b.address, 'phone', b.phone,
          'is_default', b.is_default, 'active', b.active
        )
        order by b.is_default desc, b.name_lower
      )
      from public.branches b
      where b.business_id = v_business.id and (b.active or v_profile.role = 'owner')
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Managing branches (owner) and their limits (developer)
-- ---------------------------------------------------------------------------

-- Adds a branch (the app chooses the id, so a retry adds one). Refused unless
-- branches are switched on for the business and an open slot is left.
create function public.create_branch(
  p_branch_id uuid,
  p_name text,
  p_code text,
  p_address text,
  p_phone text
) returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_business public.businesses%rowtype;
  v_name text := private.clean_text(p_name);
  v_code text := lower(trim(coalesce(p_code, '')));
  v_address text := private.clean_text(p_address);
  v_phone text := private.clean_text(p_phone);
  v_constraint text;
begin
  if p_branch_id is null
    or v_name is null or char_length(v_name) > 80
    or v_code !~ '^[a-z0-9][a-z0-9-]{0,18}[a-z0-9]$'
    or char_length(coalesce(v_address, '')) > 200
    or char_length(coalesce(v_phone, '')) > 30 then
    perform private.fail('validation');
  end if;

  if exists (select 1 from public.branches b where b.id = p_branch_id and b.business_id = v_business_id) then
    return p_branch_id;
  end if;

  select * into v_business from public.businesses b where b.id = v_business_id for update;
  if not v_business.branches_enabled then
    perform private.fail('branches_not_enabled');
  end if;
  if (select count(*) from public.branches b where b.business_id = v_business_id and b.active)
     >= v_business.max_branches then
    perform private.fail('branch_limit');
  end if;

  insert into public.branches (id, business_id, name, code, address, phone)
  values (p_branch_id, v_business_id, v_name, v_code, v_address, v_phone);

  perform private.audit(
    v_business_id, p_branch_id, v_user_id, 'branch.create', 'branch', p_branch_id::text,
    'Added the branch ' || v_name, null,
    jsonb_build_object('name', v_name, 'code', v_code, 'address', v_address, 'phone', v_phone)
  );
  return p_branch_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'branches_business_id_name_lower_key' then
      perform private.fail('branch_name_taken');
    end if;
    if v_constraint = 'branches_business_id_code_key' then
      perform private.fail('branch_code_taken');
    end if;
    if v_constraint = 'branches_pkey' then
      perform private.fail('conflict');
    end if;
    raise;
end;
$$;

-- Changes a branch's name, code, address and phone.
create function public.update_branch(
  p_branch_id uuid,
  p_name text,
  p_code text,
  p_address text,
  p_phone text
) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_branch public.branches%rowtype;
  v_name text := private.clean_text(p_name);
  v_code text := lower(trim(coalesce(p_code, '')));
  v_address text := private.clean_text(p_address);
  v_phone text := private.clean_text(p_phone);
  v_constraint text;
begin
  if v_name is null or char_length(v_name) > 80
    or v_code !~ '^[a-z0-9][a-z0-9-]{0,18}[a-z0-9]$'
    or char_length(coalesce(v_address, '')) > 200
    or char_length(coalesce(v_phone, '')) > 30 then
    perform private.fail('validation');
  end if;

  select * into v_branch from public.branches b
  where b.id = p_branch_id and b.business_id = v_business_id
  for update;
  if not found then
    perform private.fail('not_found');
  end if;

  update public.branches b
  set name = v_name, code = v_code, address = v_address, phone = v_phone
  where b.id = p_branch_id;

  if (v_branch.name, v_branch.code, v_branch.address, v_branch.phone)
     is distinct from (v_name, v_code, v_address, v_phone) then
    perform private.audit(
      v_business_id, p_branch_id, v_user_id, 'branch.update', 'branch', p_branch_id::text,
      'Changed the branch ' || v_name,
      jsonb_build_object('name', v_branch.name, 'code', v_branch.code,
        'address', v_branch.address, 'phone', v_branch.phone),
      jsonb_build_object('name', v_name, 'code', v_code, 'address', v_address, 'phone', v_phone)
    );
  end if;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'branches_business_id_name_lower_key' then
      perform private.fail('branch_name_taken');
    end if;
    if v_constraint = 'branches_business_id_code_key' then
      perform private.fail('branch_code_taken');
    end if;
    raise;
end;
$$;

-- Closes a branch (its records are kept) or opens it again. The default
-- branch can't be closed; opening one again needs a free slot.
create function public.set_branch_active(p_branch_id uuid, p_active boolean) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_business public.businesses%rowtype;
  v_branch public.branches%rowtype;
begin
  if p_active is null then
    perform private.fail('validation');
  end if;
  select * into v_business from public.businesses b where b.id = v_business_id for update;
  select * into v_branch from public.branches b
  where b.id = p_branch_id and b.business_id = v_business_id
  for update;
  if not found then
    perform private.fail('not_found');
  end if;
  if v_branch.active = p_active then
    return;
  end if;

  if not p_active and v_branch.is_default then
    perform private.fail('branch_is_default');
  end if;
  if p_active and (
    select count(*) from public.branches b where b.business_id = v_business_id and b.active
  ) >= v_business.max_branches then
    perform private.fail('branch_limit');
  end if;

  update public.branches b
  set active = p_active, deactivated_at = case when p_active then null else now() end
  where b.id = p_branch_id;

  perform private.audit(
    v_business_id, p_branch_id, v_user_id,
    case when p_active then 'branch.activate' else 'branch.deactivate' end,
    'branch', p_branch_id::text,
    case when p_active then 'Opened the branch ' else 'Closed the branch ' end || v_branch.name,
    jsonb_build_object('active', v_branch.active), jsonb_build_object('active', p_active)
  );
end;
$$;

-- Makes an open branch the default (where a missing branch means).
create function public.set_default_branch(p_branch_id uuid) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_branch public.branches%rowtype;
  v_old uuid;
begin
  -- Items, then supplies, then the business: the same lock order as a sale.
  perform 1 from public.items i where i.business_id = v_business_id order by i.id for update;
  perform 1 from public.supplies s where s.business_id = v_business_id order by s.id for update;
  perform 1 from public.businesses b where b.id = v_business_id for update;
  select * into v_branch from public.branches b
  where b.id = p_branch_id and b.business_id = v_business_id;
  if not found then
    perform private.fail('not_found');
  end if;
  if not v_branch.active then
    perform private.fail('branch_inactive');
  end if;
  if v_branch.is_default then
    return;
  end if;

  v_old := private.default_branch(v_business_id);
  update public.branches b set is_default = false where b.id = v_old;
  update public.branches b set is_default = true where b.id = p_branch_id;

  -- items.quantity and supplies.quantity follow the default branch.
  update public.items i
  set quantity = coalesce((
    select s.quantity from public.branch_item_stock s
    where s.branch_id = p_branch_id and s.item_id = i.id
  ), 0)
  where i.business_id = v_business_id;
  update public.supplies x
  set quantity = coalesce((
    select s.quantity from public.branch_supply_stock s
    where s.branch_id = p_branch_id and s.supply_id = x.id
  ), 0)
  where x.business_id = v_business_id;

  perform private.audit(
    v_business_id, p_branch_id, v_user_id, 'branch.set_default', 'branch', p_branch_id::text,
    'Made ' || v_branch.name || ' the main branch',
    jsonb_build_object('default_branch_id', v_old),
    jsonb_build_object('default_branch_id', p_branch_id)
  );
end;
$$;

-- Developer only: switches branches on or off for a business and sets how many
-- may be open. Lowering the limit closes nothing; it stops new ones.
create function public.admin_set_branch_limits(
  p_business_id uuid,
  p_enabled boolean,
  p_max_branches integer
) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business public.businesses%rowtype;
begin
  perform private.require_super_admin(v_user_id);
  if p_enabled is null or p_max_branches is null or p_max_branches not between 1 and 100 then
    perform private.fail('validation');
  end if;
  select * into v_business from public.businesses b where b.id = p_business_id for update;
  if not found then
    perform private.fail('not_found');
  end if;

  update public.businesses b
  set branches_enabled = p_enabled, max_branches = p_max_branches
  where b.id = p_business_id;

  perform private.audit(
    p_business_id, null, v_user_id, 'business.branch_limits', 'business', p_business_id::text,
    'Branches ' || case when p_enabled then 'on' else 'off' end || ', up to ' || p_max_branches,
    jsonb_build_object('branches_enabled', v_business.branches_enabled, 'max_branches', v_business.max_branches),
    jsonb_build_object('branches_enabled', p_enabled, 'max_branches', p_max_branches)
  );
end;
$$;

-- The developer's view of one business: now with its branches, and its real
-- order counts (all orders, and today's in the business's own day).
create or replace function public.admin_get_business(p_business_id uuid) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform private.require_super_admin((select auth.uid()));

  select jsonb_build_object(
    'id', b.id,
    'name', b.name,
    'business_code', b.business_code,
    'status', b.status,
    'access_ends_at', b.subscription_ends_at,
    'access_filter', private.access_filter(b.subscription_ends_at),
    'created_at', b.created_at,
    'owner_name', (select p.display_name from public.profiles p where p.id = b.owner_id),
    'owner_email', (select u.email::text from auth.users u where u.id = b.owner_id),
    'staff_count',
      (select count(*) from public.profiles p where p.business_id = b.id and p.role = 'staff'),
    'active_staff_count',
      (select count(*) from public.profiles p
       where p.business_id = b.id and p.role = 'staff' and p.active),
    'last_activity_at',
      (select max(p.last_login_at) from public.profiles p where p.business_id = b.id),
    'suspended_at', b.suspended_at,
    'suspended_reason', b.suspended_reason,
    'phone', b.phone,
    'timezone', b.timezone,
    'currency_code', b.currency_code,
    'order_count', (select count(*) from public.orders o where o.business_id = b.id),
    'order_count_today',
      (select count(*) from public.orders o
       where o.business_id = b.id and o.date_key = private.business_today(b.id)),
    'branches_enabled', b.branches_enabled,
    'max_branches', b.max_branches,
    'open_branch_count',
      (select count(*) from public.branches x where x.business_id = b.id and x.active)
  )
  into v_result
  from public.businesses b
  where b.id = p_business_id;

  if v_result is null then
    perform private.fail('not_found');
  end if;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------

grant execute on function public.upsert_item(
  uuid, text, text, text, bigint, bigint, integer, integer, boolean, jsonb, uuid
) to authenticated;
grant execute on function public.upsert_supply(uuid, text, text, bigint, integer, integer, uuid)
  to authenticated;
grant execute on function public.record_restock(uuid, date, text, text, jsonb, uuid) to authenticated;
grant execute on function public.adjust_stock(uuid, uuid, integer, integer, text, text, uuid)
  to authenticated;
grant execute on function public.create_order(
  uuid, jsonb, text, text, boolean, text, text, text, uuid, uuid
) to authenticated;
grant execute on function public.create_offline_order(
  uuid, text, timestamptz, jsonb, text, text, text, text, text, uuid
) to authenticated;
grant execute on function public.save_held_order(uuid, jsonb, text, text, text, uuid) to authenticated;
grant execute on function public.owner_dashboard(uuid) to authenticated;
grant execute on function public.sales_report(date, date, uuid) to authenticated;
grant execute on function public.create_branch(uuid, text, text, text, text) to authenticated;
grant execute on function public.update_branch(uuid, text, text, text, text) to authenticated;
grant execute on function public.set_branch_active(uuid, boolean) to authenticated;
grant execute on function public.set_default_branch(uuid) to authenticated;
grant execute on function public.admin_set_branch_limits(uuid, boolean, integer) to authenticated;
