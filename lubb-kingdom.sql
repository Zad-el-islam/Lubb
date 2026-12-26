create table public.lubb_k_player (
 code text primary key check (code ~ '^[A-Z0-9]{9}$'), pass text unique not null, data jsonb not null, rev bigint not null default 0
);
create table public.lubb_k_round (
 code text primary key check (code ~ '^[A-Z0-9]{7}$'), ticket text not null unique, data jsonb not null, rev bigint not null default 0, expires_at timestamptz not null
);
create table public.lubb_k_week (
 week integer not null, code text not null references public.lubb_k_player(code), points integer not null, primary key (week,code)
);
alter table public.lubb_k_player enable row level security;
alter table public.lubb_k_round enable row level security;
alter table public.lubb_k_week enable row level security;
revoke all on public.lubb_k_player, public.lubb_k_round, public.lubb_k_week from public,anon,authenticated;
grant select,insert,update on public.lubb_k_player, public.lubb_k_week to service_role;
grant select,insert,update,delete on public.lubb_k_round to service_role;
create index lubb_k_xp on public.lubb_k_player (((data->>'xp')::int) desc);
create index lubb_k_cleanup on public.lubb_k_round(expires_at);
create index lubb_k_points on public.lubb_k_week(week,points desc);
create function public.lubb_k_save(roomcode text, expected bigint, newstate jsonb, changed jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare item jsonb;
begin
 update public.lubb_k_round set data=newstate,rev=rev+1 where code=roomcode and rev=expected and expires_at>now();
 if not found then return false; end if;
 for item in select value from jsonb_array_elements(changed) order by value->>'code' loop
  update public.lubb_k_player set data=item->'data',rev=rev+1 where code=item->>'code' and rev=(item->>'rev')::bigint;
  if not found then raise exception 'conflict' using errcode = '40001'; end if;
  insert into public.lubb_k_week (week,code,points) values ((item->'data'->>'week')::int,item->>'code',(item->'data'->>'wp')::int)
   on conflict(week,code) do update set points=excluded.points;
 end loop;
 return true;
end $$;
create function public.lubb_k_ranks(currentweek int,kind text,buddies text[])
returns table(code text,nick text,avatar int,xp int,score int)
language sql stable security invoker set search_path='' as $$
 select p.code, p.data->>'name', (p.data->>'avatar')::int,(p.data->>'xp')::int,case when kind='week' then coalesce(w.points,0) else (p.data->>'xp')::int end as score
 from public.lubb_k_player p left join public.lubb_k_week w on w.code=p.code and w.week=currentweek
 where (kind!='friends' or p.code=any(buddies)) and (kind!='week' or w.points>0) and (kind!='world' or (p.data->>'xp')::int>0) order by score desc,p.code limit 60;
$$;
revoke all on function public.lubb_k_save(text,bigint,jsonb,jsonb), public.lubb_k_ranks(int,text,text[]) from public,anon,authenticated;
grant execute on function public.lubb_k_save(text,bigint,jsonb,jsonb), public.lubb_k_ranks(int,text,text[]) to service_role;
