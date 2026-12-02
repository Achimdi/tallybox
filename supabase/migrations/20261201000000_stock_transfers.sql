-- Stock transfers between two branches of one business.
--
--   pending     created; nothing has moved yet; it can be cancelled
--   in_transit  dispatched: the sending branch's stock went down
--               ('transfer_out' ledger entries)
--   received    the receiving branch counted what arrived; its stock went up
--               by that ('transfer_in'); anything short was written off as
--               lost on the transfer, with an explanation
--   cancelled   stopped before it was dispatched; nothing ever moved
--
-- Transfers are never sales, deliveries or revenue. Each step locks the
-- transfer first and checks its status in the same transaction as the stock
-- change, so sending or receiving twice changes nothing. Who may act: anyone
-- with stock permission at either branch may start one (a branch can ask for
-- stock); the sending branch dispatches; the receiving branch receives.
-- An item or supply on an open transfer can't be deleted, and one that has
-- ever moved keeps its records when deleted (as one that sold does).

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

alter table public.businesses
  add column transfer_counter integer not null default 0 check (transfer_counter >= 0);

create table public.stock_transfers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete restrict,
  -- Per business, from 1: shown as TR-0001.
  transfer_number integer not null check (transfer_number > 0),
  -- Chosen by the app once per form, so saving twice never makes two.
  client_id uuid not null,
  from_branch_id uuid not null,
  to_branch_id uuid not null,
  status text not null default 'pending'
    check (status in ('pending', 'in_transit', 'received', 'cancelled')),
  note text check (char_length(note) <= 200),
  discrepancy_note text check (char_length(discrepancy_note) <= 200),
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  dispatched_by uuid references auth.users (id) on delete set null,
  dispatched_by_name text,
  dispatched_at timestamptz,
  received_by uuid references auth.users (id) on delete set null,
  received_by_name text,
  received_at timestamptz,
  cancelled_by uuid references auth.users (id) on delete set null,
  cancelled_by_name text,
  cancelled_at timestamptz,
  unique (business_id, transfer_number),
  unique (business_id, client_id),
  check (from_branch_id <> to_branch_id),
  -- Each step leaves its mark, and only the steps that happened.
  check ((dispatched_at is not null) = (status in ('in_transit', 'received'))),
  check ((received_at is not null) = (status = 'received')),
  check ((cancelled_at is not null) = (status = 'cancelled')),
  foreign key (from_branch_id, business_id) references public.branches (id, business_id),
  foreign key (to_branch_id, business_id) references public.branches (id, business_id)
);

create index stock_transfers_business_idx
  on public.stock_transfers (business_id, transfer_number desc);
create index stock_transfers_from_idx on public.stock_transfers (from_branch_id, status);
create index stock_transfers_to_idx on public.stock_transfers (to_branch_id, status);

create table public.stock_transfer_lines (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references public.stock_transfers (id) on delete restrict,
  business_id uuid not null references public.businesses (id) on delete restrict,
  item_id uuid references public.items (id) on delete restrict,
  supply_id uuid references public.supplies (id) on delete restrict,
  -- The item's or supply's name when the transfer was made.
  name text not null,
  -- Where it was in the list, to show the lines in the order they were added.
  position integer not null check (position between 1 and 100),
  quantity_requested integer not null check (quantity_requested between 1 and 1000000),
  quantity_dispatched integer check (quantity_dispatched between 0 and quantity_requested),
  quantity_received integer check (quantity_received between 0 and quantity_dispatched),
  check ((item_id is null) <> (supply_id is null)),
  unique (transfer_id, item_id),
  unique (transfer_id, supply_id)
);

create index stock_transfer_lines_transfer_idx on public.stock_transfer_lines (transfer_id);
create index stock_transfer_lines_item_idx on public.stock_transfer_lines (item_id)
  where item_id is not null;
create index stock_transfer_lines_supply_idx on public.stock_transfer_lines (supply_id)
  where supply_id is not null;

-- History: transfers and their lines are never deleted.
create trigger stock_transfers_no_delete
  before delete on public.stock_transfers
  for each row execute function private.forbid_change();
create trigger stock_transfers_no_truncate
  before truncate on public.stock_transfers
  for each statement execute function private.forbid_change();
create trigger stock_transfer_lines_no_delete
  before delete on public.stock_transfer_lines
  for each row execute function private.forbid_change();
create trigger stock_transfer_lines_no_truncate
  before truncate on public.stock_transfer_lines
  for each statement execute function private.forbid_change();

-- The ledger: stock sent to and received from another branch, linked to the transfer.
alter table public.stock_movements add column transfer_id uuid;
alter table public.stock_movements
  add constraint stock_movements_transfer_fk
  foreign key (transfer_id) references public.stock_transfers (id);
alter table public.stock_movements drop constraint stock_movements_type_check;
alter table public.stock_movements
  add constraint stock_movements_type_check
  check (type in (
    'opening', 'sale', 'void', 'restock', 'adjustment', 'transfer_out', 'transfer_in'
  ));
alter table public.stock_movements
  add constraint stock_movements_transfer_link
  check ((type in ('transfer_out', 'transfer_in')) = (transfer_id is not null));
create index stock_movements_transfer_idx on public.stock_movements (transfer_id)
  where transfer_id is not null;

-- ---------------------------------------------------------------------------
-- Read rules: transfers from or to the branches whose stock a person may see
-- ---------------------------------------------------------------------------

alter table public.stock_transfers enable row level security;
alter table public.stock_transfer_lines enable row level security;
grant select on public.stock_transfers, public.stock_transfer_lines to authenticated;

create policy "Stock viewers read transfers from or to their branches"
  on public.stock_transfers for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and (
      from_branch_id = any ((select private.my_branches('view_stock'))::uuid[])
      or to_branch_id = any ((select private.my_branches('view_stock'))::uuid[])
    )
  );

create policy "Stock viewers read the lines of transfers they can see"
  on public.stock_transfer_lines for select to authenticated
  using (
    business_id = (select private.my_business_id())
    and exists (select 1 from public.stock_transfers t where t.id = transfer_id)
  );

-- ---------------------------------------------------------------------------
-- The stock helpers now link a ledger entry to its transfer
-- ---------------------------------------------------------------------------

drop function private.change_item_stock(
  uuid, uuid, uuid, text, text, integer, uuid, text, date, uuid, uuid, text, bigint, text, text
);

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
  p_note text default null,
  p_transfer_id uuid default null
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
    order_id, restock_id, transfer_id, supplier, unit_cost, reason, note, created_by,
    created_by_name, date_key
  ) values (
    p_business_id, p_branch_id, p_item_id, p_item_name, p_type, p_delta, v_before, v_before + p_delta,
    p_order_id, p_restock_id, p_transfer_id, p_supplier, p_unit_cost, p_reason, p_note, p_user_id,
    p_user_name, p_date_key
  );
  return v_before + p_delta;
end;
$$;

drop function private.change_supply_stock(
  uuid, uuid, uuid, text, text, integer, uuid, text, date, uuid, uuid, text, bigint, text, text,
  uuid, text
);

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
  p_source_item_name text default null,
  p_transfer_id uuid default null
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
    quantity_before, quantity_after, order_id, restock_id, transfer_id, supplier, unit_cost,
    reason, note, created_by, created_by_name, date_key
  ) values (
    p_business_id, p_branch_id, p_supply_id, p_supply_name, p_source_item_id, p_source_item_name,
    p_type, p_delta, v_before, v_before + p_delta, p_order_id, p_restock_id, p_transfer_id,
    p_supplier, p_unit_cost, p_reason, p_note, p_user_id, p_user_name, p_date_key
  );
  return v_before + p_delta;
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may do what with a transfer
-- ---------------------------------------------------------------------------

-- Can this member act on stock at either branch? Owners always can.
create function private.can_stock_either(
  p_profile public.profiles,
  p_from_branch_id uuid,
  p_to_branch_id uuid
) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_profile.role = 'owner'
    or (
      private.role_can(p_profile.staff_role, 'stock')
      and (
        private.works_at(p_profile.id, p_from_branch_id)
        or private.works_at(p_profile.id, p_to_branch_id)
      )
    )
$$;

-- The transfer, locked, if this member may see it (stock viewers at either
-- branch); otherwise not_found, so nothing about it is given away.
create function private.lock_transfer(p_profile public.profiles, p_transfer_id uuid)
returns public.stock_transfers
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_transfer public.stock_transfers%rowtype;
begin
  select * into v_transfer from public.stock_transfers t
  where t.id = p_transfer_id and t.business_id = p_profile.business_id
  for update;
  if not found
    or not (
      p_profile.role = 'owner'
      or (
        private.role_can(p_profile.staff_role, 'view_stock')
        and (
          private.works_at(p_profile.id, v_transfer.from_branch_id)
          or private.works_at(p_profile.id, v_transfer.to_branch_id)
        )
      )
    ) then
    perform private.fail('not_found');
  end if;
  return v_transfer;
end;
$$;

-- ---------------------------------------------------------------------------
-- Creating, dispatching, receiving and cancelling
-- ---------------------------------------------------------------------------

-- Starts a transfer between two open branches. Nothing moves yet. Lines:
-- [{ item_id | supply_id, quantity }]. Returns the transfer's id (the same
-- one if this form was saved before).
create function public.create_transfer(
  p_client_id uuid,
  p_from_branch_id uuid,
  p_to_branch_id uuid,
  p_note text,
  p_lines jsonb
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
  v_note text := private.clean_text(p_note);
  v_from uuid;
  v_to uuid;
  v_number integer;
  v_transfer_id uuid;
  v_line record;
  v_item public.items%rowtype;
  v_supply public.supplies%rowtype;
  v_constraint text;
begin
  if p_client_id is null then
    perform private.fail('validation');
  end if;

  select t.id into v_transfer_id
  from public.stock_transfers t
  where t.business_id = v_business_id and t.client_id = p_client_id;
  if found then
    return v_transfer_id;
  end if;

  if p_from_branch_id is null
    or p_to_branch_id is null
    or p_from_branch_id = p_to_branch_id
    or char_length(coalesce(v_note, '')) > 200
    or jsonb_typeof(p_lines) is distinct from 'array'
    or jsonb_array_length(p_lines) not between 1 and 100 then
    perform private.fail('validation');
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_lines) as l (item_id uuid, supply_id uuid, quantity integer)
    where (l.item_id is null) = (l.supply_id is null)
      or l.quantity is null
      or l.quantity not between 1 and 1000000
  )
  or (
    select count(distinct coalesce(l.item_id, l.supply_id))
    from jsonb_to_recordset(p_lines) as l (item_id uuid, supply_id uuid)
  ) <> jsonb_array_length(p_lines) then
    perform private.fail('validation');
  end if;

  v_from := private.use_branch(v_business_id, p_from_branch_id);
  v_to := private.use_branch(v_business_id, p_to_branch_id);
  if not private.can_stock_either(v_profile, v_from, v_to) then
    perform private.fail('permission_denied');
  end if;

  update public.businesses b
  set transfer_counter = b.transfer_counter + 1
  where b.id = v_business_id
  returning b.transfer_counter into v_number;

  insert into public.stock_transfers (
    business_id, transfer_number, client_id, from_branch_id, to_branch_id, note,
    created_by, created_by_name
  ) values (
    v_business_id, v_number, p_client_id, v_from, v_to, v_note, v_user_id, v_user_name
  )
  returning id into v_transfer_id;

  for v_line in
    select (e.value ->> 'item_id')::uuid as item_id,
      (e.value ->> 'supply_id')::uuid as supply_id,
      (e.value ->> 'quantity')::integer as quantity,
      e.position::integer as position
    from jsonb_array_elements(p_lines) with ordinality as e (value, position)
    order by e.position
  loop
    if v_line.item_id is not null then
      select * into v_item from public.items i
      where i.id = v_line.item_id and i.business_id = v_business_id;
      if not found or v_item.removed_at is not null then
        perform private.fail('not_found');
      end if;
      if not v_item.active then
        perform private.fail('item_archived');
      end if;
      if not v_item.tracks_own_stock then
        perform private.fail('stock_not_counted');
      end if;
      insert into public.stock_transfer_lines (
        transfer_id, business_id, item_id, name, position, quantity_requested
      ) values (
        v_transfer_id, v_business_id, v_item.id, v_item.name, v_line.position, v_line.quantity
      );
    else
      select * into v_supply from public.supplies s
      where s.id = v_line.supply_id and s.business_id = v_business_id;
      if not found or v_supply.removed_at is not null then
        perform private.fail('not_found');
      end if;
      if not v_supply.active then
        perform private.fail('item_archived');
      end if;
      insert into public.stock_transfer_lines (
        transfer_id, business_id, supply_id, name, position, quantity_requested
      ) values (
        v_transfer_id, v_business_id, v_supply.id, v_supply.name, v_line.position, v_line.quantity
      );
    end if;
  end loop;

  perform private.audit(
    v_business_id, v_from, v_user_id, 'transfer.create', 'transfer', v_transfer_id::text,
    'Started transfer TR-' || lpad(v_number::text, 4, '0') || ' of ' ||
      jsonb_array_length(p_lines) || ' line' ||
      case when jsonb_array_length(p_lines) = 1 then '' else 's' end,
    null,
    jsonb_build_object('from_branch_id', v_from, 'to_branch_id', v_to, 'note', v_note,
      'lines', p_lines),
    null
  );

  return v_transfer_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'stock_transfers_business_id_client_id_key' then
      return (
        select t.id from public.stock_transfers t
        where t.business_id = v_business_id and t.client_id = p_client_id
      );
    end if;
    raise;
  when invalid_text_representation or numeric_value_out_of_range then
    perform private.fail('validation');
end;
$$;

-- The sending branch sends it: its stock goes down now. p_lines
-- [{ line_id, quantity }] may send less than asked for on each line (never
-- more); null sends everything asked for. Sending one already sent changes
-- nothing.
create function public.dispatch_transfer(p_transfer_id uuid, p_lines jsonb default null)
returns void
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
  v_transfer public.stock_transfers%rowtype;
  v_line record;
  v_available integer;
  v_lines integer;
  v_sent integer := 0;
begin
  v_transfer := private.lock_transfer(v_profile, p_transfer_id);
  perform private.require_branch(v_profile, v_transfer.from_branch_id, 'stock');
  if v_transfer.status in ('in_transit', 'received') then
    return;
  end if;
  if v_transfer.status = 'cancelled' then
    perform private.fail('transfer_cancelled');
  end if;
  perform private.use_branch(v_business_id, v_transfer.from_branch_id);
  perform private.use_branch(v_business_id, v_transfer.to_branch_id);

  select count(*) into v_lines from public.stock_transfer_lines l where l.transfer_id = v_transfer.id;
  if p_lines is not null then
    if jsonb_typeof(p_lines) is distinct from 'array'
      or jsonb_array_length(p_lines) <> v_lines
      or (
        select count(distinct s.line_id)
        from jsonb_to_recordset(p_lines) as s (line_id uuid)
      ) <> v_lines
      or exists (
        select 1
        from jsonb_to_recordset(p_lines) as s (line_id uuid, quantity integer)
        left join public.stock_transfer_lines l
          on l.id = s.line_id and l.transfer_id = v_transfer.id
        where l.id is null
          or s.quantity is null
          or s.quantity not between 0 and l.quantity_requested
      )
      or not exists (
        select 1 from jsonb_to_recordset(p_lines) as s (quantity integer) where s.quantity > 0
      ) then
      perform private.fail('validation');
    end if;
  end if;

  -- Items, then supplies, each by id: the same lock order as everywhere.
  for v_line in
    select l.id, l.item_id, l.supply_id, l.name,
      coalesce(s.quantity, l.quantity_requested) as quantity
    from public.stock_transfer_lines l
    left join jsonb_to_recordset(coalesce(p_lines, '[]'::jsonb)) as s (line_id uuid, quantity integer)
      on s.line_id = l.id
    where l.transfer_id = v_transfer.id
    order by (l.item_id is null), coalesce(l.item_id, l.supply_id)
  loop
    update public.stock_transfer_lines l
    set quantity_dispatched = v_line.quantity
    where l.id = v_line.id;
    if v_line.quantity = 0 then
      continue;
    end if;
    if v_line.item_id is not null then
      v_available := private.lock_item_stock(
        v_business_id, v_transfer.from_branch_id, v_line.item_id
      );
      if v_available < v_line.quantity then
        perform private.fail('insufficient_stock');
      end if;
      perform private.change_item_stock(
        v_business_id, v_transfer.from_branch_id, v_line.item_id, v_line.name, 'transfer_out',
        -v_line.quantity, v_user_id, v_user_name, v_today, null, null, null, null, null, null,
        v_transfer.id
      );
    else
      v_available := private.lock_supply_stock(
        v_business_id, v_transfer.from_branch_id, v_line.supply_id
      );
      if v_available < v_line.quantity then
        perform private.fail('insufficient_stock');
      end if;
      perform private.change_supply_stock(
        v_business_id, v_transfer.from_branch_id, v_line.supply_id, v_line.name, 'transfer_out',
        -v_line.quantity, v_user_id, v_user_name, v_today, null, null, null, null, null, null,
        null, null, v_transfer.id
      );
    end if;
    v_sent := v_sent + v_line.quantity;
  end loop;

  update public.stock_transfers t
  set status = 'in_transit',
    dispatched_by = v_user_id,
    dispatched_by_name = v_user_name,
    dispatched_at = now()
  where t.id = v_transfer.id;

  perform private.audit(
    v_business_id, v_transfer.from_branch_id, v_user_id, 'transfer.dispatch', 'transfer',
    v_transfer.id::text,
    'Sent transfer TR-' || lpad(v_transfer.transfer_number::text, 4, '0') || ' (' || v_sent ||
      ' in all)',
    jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', 'in_transit', 'lines', p_lines),
    null
  );
exception
  when invalid_text_representation or numeric_value_out_of_range then
    perform private.fail('validation');
end;
$$;

-- The receiving branch counts what arrived: [{ line_id, quantity }] for every
-- line that was sent. Less than was sent needs p_discrepancy_note; the rest
-- is written off as lost. Receiving one already received changes nothing.
create function public.receive_transfer(
  p_transfer_id uuid,
  p_lines jsonb,
  p_discrepancy_note text
) returns void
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
  v_note text := private.clean_text(p_discrepancy_note);
  v_transfer public.stock_transfers%rowtype;
  v_sent_lines integer;
  v_line record;
  v_missing integer := 0;
begin
  v_transfer := private.lock_transfer(v_profile, p_transfer_id);
  perform private.require_branch(v_profile, v_transfer.to_branch_id, 'stock');
  if v_transfer.status = 'received' then
    return;
  end if;
  if v_transfer.status = 'cancelled' then
    perform private.fail('transfer_cancelled');
  end if;
  if v_transfer.status = 'pending' then
    perform private.fail('transfer_not_dispatched');
  end if;
  perform private.use_branch(v_business_id, v_transfer.to_branch_id);

  select count(*) into v_sent_lines
  from public.stock_transfer_lines l
  where l.transfer_id = v_transfer.id and l.quantity_dispatched > 0;

  if jsonb_typeof(p_lines) is distinct from 'array'
    or jsonb_array_length(p_lines) <> v_sent_lines
    or (
      select count(distinct s.line_id)
      from jsonb_to_recordset(p_lines) as s (line_id uuid)
    ) <> v_sent_lines
    or exists (
      select 1
      from jsonb_to_recordset(p_lines) as s (line_id uuid, quantity integer)
      left join public.stock_transfer_lines l
        on l.id = s.line_id and l.transfer_id = v_transfer.id and l.quantity_dispatched > 0
      where l.id is null
        or s.quantity is null
        or s.quantity not between 0 and l.quantity_dispatched
    )
    or char_length(coalesce(v_note, '')) > 200 then
    perform private.fail('validation');
  end if;

  select coalesce(sum(l.quantity_dispatched - s.quantity), 0) into v_missing
  from jsonb_to_recordset(p_lines) as s (line_id uuid, quantity integer)
  join public.stock_transfer_lines l on l.id = s.line_id;
  if v_missing > 0 and v_note is null then
    perform private.fail('validation');
  end if;

  -- Items, then supplies, each by id: the same lock order as everywhere.
  for v_line in
    select l.id, l.item_id, l.supply_id, l.name, coalesce(s.quantity, 0) as quantity
    from public.stock_transfer_lines l
    left join jsonb_to_recordset(p_lines) as s (line_id uuid, quantity integer)
      on s.line_id = l.id
    where l.transfer_id = v_transfer.id
    order by (l.item_id is null), coalesce(l.item_id, l.supply_id)
  loop
    update public.stock_transfer_lines l
    set quantity_received = v_line.quantity
    where l.id = v_line.id;
    if v_line.quantity = 0 then
      continue;
    end if;
    if v_line.item_id is not null then
      perform private.change_item_stock(
        v_business_id, v_transfer.to_branch_id, v_line.item_id, v_line.name, 'transfer_in',
        v_line.quantity, v_user_id, v_user_name, v_today, null, null, null, null, null, null,
        v_transfer.id
      );
    else
      perform private.change_supply_stock(
        v_business_id, v_transfer.to_branch_id, v_line.supply_id, v_line.name, 'transfer_in',
        v_line.quantity, v_user_id, v_user_name, v_today, null, null, null, null, null, null,
        null, null, v_transfer.id
      );
    end if;
  end loop;

  update public.stock_transfers t
  set status = 'received',
    discrepancy_note = case when v_missing > 0 then v_note end,
    received_by = v_user_id,
    received_by_name = v_user_name,
    received_at = now()
  where t.id = v_transfer.id;

  perform private.audit(
    v_business_id, v_transfer.to_branch_id, v_user_id, 'transfer.receive', 'transfer',
    v_transfer.id::text,
    'Received transfer TR-' || lpad(v_transfer.transfer_number::text, 4, '0') ||
      case when v_missing > 0 then ' (' || v_missing || ' missing, written off)' else '' end,
    jsonb_build_object('status', 'in_transit'),
    jsonb_build_object('status', 'received', 'lines', p_lines),
    case when v_missing > 0
      then jsonb_build_object('missing', v_missing, 'discrepancy_note', v_note)
    end
  );
exception
  when invalid_text_representation or numeric_value_out_of_range then
    perform private.fail('validation');
end;
$$;

-- Stops a transfer that has not been sent. Nothing moved, so nothing moves back.
create function public.cancel_transfer(p_transfer_id uuid) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_profile public.profiles := private.require_member(v_user_id);
  v_user_name text := private.display_name(v_user_id);
  v_transfer public.stock_transfers%rowtype;
begin
  v_transfer := private.lock_transfer(v_profile, p_transfer_id);
  if not private.can_stock_either(
    v_profile, v_transfer.from_branch_id, v_transfer.to_branch_id
  ) then
    perform private.fail('permission_denied');
  end if;
  if v_transfer.status = 'cancelled' then
    return;
  end if;
  if v_transfer.status <> 'pending' then
    perform private.fail('transfer_dispatched');
  end if;

  update public.stock_transfers t
  set status = 'cancelled',
    cancelled_by = v_user_id,
    cancelled_by_name = v_user_name,
    cancelled_at = now()
  where t.id = v_transfer.id;

  perform private.audit(
    v_profile.business_id, v_transfer.from_branch_id, v_user_id, 'transfer.cancel', 'transfer',
    v_transfer.id::text,
    'Cancelled transfer TR-' || lpad(v_transfer.transfer_number::text, 4, '0'),
    jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', 'cancelled'),
    null
  );
end;
$$;

-- The business's branches by name (open and closed), for picking where stock
-- goes and naming both ends of a transfer: staff otherwise see only the
-- branches they work at. Only for people who may see stock; no addresses or
-- phone numbers. [{ id, name, active, is_default }]
create function public.transfer_branches() returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := private.require_member((select auth.uid()));
begin
  if v_profile.role <> 'owner' and not private.role_can(v_profile.staff_role, 'view_stock') then
    perform private.fail('permission_denied');
  end if;
  return coalesce((
    select jsonb_agg(
      jsonb_build_object('id', b.id, 'name', b.name, 'active', b.active, 'is_default', b.is_default)
      order by b.is_default desc, b.name
    )
    from public.branches b
    where b.business_id = v_profile.business_id
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.create_transfer(uuid, uuid, uuid, text, jsonb) to authenticated;
grant execute on function public.transfer_branches() to authenticated;
grant execute on function public.dispatch_transfer(uuid, jsonb) to authenticated;
grant execute on function public.receive_transfer(uuid, jsonb, text) to authenticated;
grant execute on function public.cancel_transfer(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Deleting: never something on its way; keep the records of what has moved
-- ---------------------------------------------------------------------------

create or replace function public.delete_item(p_item_id uuid) returns text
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
  v_item public.items%rowtype;
  v_cost bigint;
  v_stock jsonb;
  v_row record;
begin
  select * into v_item from public.items i
  where i.id = p_item_id and i.business_id = v_business_id
  for update;
  if not found or v_item.removed_at is not null then
    perform private.fail('not_found');
  end if;
  if v_item.active then
    perform private.fail('archive_first');
  end if;
  if exists (select 1 from public.held_order_lines h where h.item_id = p_item_id) then
    perform private.fail('in_held_order');
  end if;
  if exists (
    select 1 from public.stock_transfer_lines l
    join public.stock_transfers t on t.id = l.transfer_id
    where l.item_id = p_item_id and t.status in ('pending', 'in_transit')
  ) then
    perform private.fail('in_transfer');
  end if;

  select c.cost_price into v_cost from public.item_costs c where c.item_id = p_item_id;
  select coalesce(jsonb_object_agg(s.branch_id, s.quantity), '{}'::jsonb) into v_stock
  from public.branch_item_stock s where s.item_id = p_item_id;

  -- Sold, or ever moved between branches: its records stay.
  if exists (select 1 from public.order_lines l where l.item_id = p_item_id)
    or exists (
      select 1 from public.stock_movements m
      where (m.item_id = p_item_id or m.source_item_id = p_item_id) and m.type in ('sale', 'void')
    )
    or exists (select 1 from public.stock_transfer_lines l where l.item_id = p_item_id) then
    for v_row in
      select s.branch_id, s.quantity from public.branch_item_stock s
      where s.item_id = p_item_id and s.quantity > 0
      order by s.branch_id
    loop
      perform private.change_item_stock(
        v_business_id, v_row.branch_id, p_item_id, v_item.name, 'adjustment', -v_row.quantity,
        v_user_id, v_user_name, v_today, null, null, null, null, 'other', 'Deleted from the item list'
      );
    end loop;
    delete from public.item_supplies u where u.item_id = p_item_id;
    update public.items i set removed_at = now() where i.id = p_item_id;

    perform private.audit(
      v_business_id, null, v_user_id, 'item.remove', 'item', p_item_id::text,
      'Deleted ' || v_item.name || ' from the item list (its sales are kept)',
      jsonb_build_object('name', v_item.name, 'price', v_item.price, 'cost_price', v_cost,
        'stock_by_branch', v_stock),
      null
    );
    return 'removed';
  end if;

  perform set_config('tallybox.removing', p_item_id::text, true);
  delete from public.stock_movements m where m.item_id = p_item_id;
  delete from public.stock_mode_changes c where c.item_id = p_item_id;
  delete from public.item_supplies u where u.item_id = p_item_id;
  delete from public.branch_item_stock s where s.item_id = p_item_id;
  delete from public.item_costs c where c.item_id = p_item_id;
  delete from public.items i where i.id = p_item_id;
  perform set_config('tallybox.removing', '', true);

  perform private.audit(
    v_business_id, null, v_user_id, 'item.delete', 'item', p_item_id::text,
    'Deleted ' || v_item.name,
    jsonb_build_object('name', v_item.name, 'category', v_item.category, 'unit', v_item.unit,
      'price', v_item.price, 'cost_price', v_cost, 'stock_by_branch', v_stock),
    null
  );
  return 'deleted';
end;
$$;

create or replace function public.delete_supply(p_supply_id uuid) returns text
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
  v_supply public.supplies%rowtype;
  v_cost bigint;
  v_stock jsonb;
  v_row record;
begin
  select * into v_supply from public.supplies s
  where s.id = p_supply_id and s.business_id = v_business_id
  for update;
  if not found or v_supply.removed_at is not null then
    perform private.fail('not_found');
  end if;
  if v_supply.active then
    perform private.fail('archive_first');
  end if;
  if exists (
    select 1 from public.item_supplies u
    join public.items i on i.id = u.item_id
    where u.supply_id = p_supply_id and i.removed_at is null
  ) then
    perform private.fail('supply_in_use');
  end if;
  if exists (
    select 1 from public.stock_transfer_lines l
    join public.stock_transfers t on t.id = l.transfer_id
    where l.supply_id = p_supply_id and t.status in ('pending', 'in_transit')
  ) then
    perform private.fail('in_transfer');
  end if;

  select c.cost_price into v_cost from public.supply_costs c where c.supply_id = p_supply_id;
  select coalesce(jsonb_object_agg(s.branch_id, s.quantity), '{}'::jsonb) into v_stock
  from public.branch_supply_stock s where s.supply_id = p_supply_id;

  -- Used by a sale, or ever moved between branches: its records stay.
  if exists (
    select 1 from public.stock_movements m
    where m.supply_id = p_supply_id and m.type in ('sale', 'void')
  )
  or exists (select 1 from public.stock_transfer_lines l where l.supply_id = p_supply_id) then
    for v_row in
      select s.branch_id, s.quantity from public.branch_supply_stock s
      where s.supply_id = p_supply_id and s.quantity > 0
      order by s.branch_id
    loop
      perform private.change_supply_stock(
        v_business_id, v_row.branch_id, p_supply_id, v_supply.name, 'adjustment', -v_row.quantity,
        v_user_id, v_user_name, v_today, null, null, null, null, 'other', 'Deleted from the supply list'
      );
    end loop;
    delete from public.item_supplies u where u.supply_id = p_supply_id;
    update public.supplies s set removed_at = now() where s.id = p_supply_id;

    perform private.audit(
      v_business_id, null, v_user_id, 'supply.remove', 'supply', p_supply_id::text,
      'Deleted the supply ' || v_supply.name || ' from the list (its use in sales is kept)',
      jsonb_build_object('name', v_supply.name, 'cost_price', v_cost, 'stock_by_branch', v_stock),
      null
    );
    return 'removed';
  end if;

  perform set_config('tallybox.removing', p_supply_id::text, true);
  delete from public.stock_movements m where m.supply_id = p_supply_id;
  delete from public.item_supplies u where u.supply_id = p_supply_id;
  delete from public.branch_supply_stock s where s.supply_id = p_supply_id;
  delete from public.supply_costs c where c.supply_id = p_supply_id;
  delete from public.supplies s where s.id = p_supply_id;
  perform set_config('tallybox.removing', '', true);

  perform private.audit(
    v_business_id, null, v_user_id, 'supply.delete', 'supply', p_supply_id::text,
    'Deleted the supply ' || v_supply.name,
    jsonb_build_object('name', v_supply.name, 'unit', v_supply.unit,
      'cost_price', v_cost, 'stock_by_branch', v_stock),
    null
  );
  return 'deleted';
end;
$$;
