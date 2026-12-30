-- Júlia no WhatsApp: duas tabelas novas. Não mexe em nenhuma tabela existente.
-- Só a Dra. (logada no ROF) pode ler; só o servidor da Júlia escreve.
create table if not exists public.julia_contatos (
  wa_id text primary key,
  nome text,
  pausa_ate timestamptz,
  precisa_dra boolean not null default false,
  pedido text,
  pedido_em timestamptz,
  atualizado_em timestamptz not null default now()
);
create table if not exists public.julia_msgs (
  msg_id text primary key,
  wa_id text not null,
  origem text not null check (origem in ('paciente','julia','dra')),
  tipo text,
  texto text,
  criado_em timestamptz not null default now()
);
create index if not exists julia_msgs_wa_idx on public.julia_msgs (wa_id, criado_em desc);
alter table public.julia_contatos enable row level security;
alter table public.julia_msgs enable row level security;
revoke all on public.julia_contatos, public.julia_msgs from anon;
create policy julia_contatos_admin on public.julia_contatos for all to authenticated using (public.rof_is_admin()) with check (public.rof_is_admin());
create policy julia_msgs_admin on public.julia_msgs for select to authenticated using (public.rof_is_admin());

-- Para desfazer:
-- drop table public.julia_msgs; drop table public.julia_contatos;
