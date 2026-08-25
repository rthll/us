-- ════════════════════════════════════════════════════════════════════
--  Álbum Digital de Casal — preparação do Supabase
--
--  Como usar: painel do Supabase → SQL Editor → New query →
--  cole TUDO isto → Run. Pode rodar mais de uma vez sem problema.
-- ════════════════════════════════════════════════════════════════════


-- ── 1. A tabela do álbum ────────────────────────────────────────────
-- Uma linha só (id = 'main') guardando título, subtítulo e as páginas.
-- As páginas ficam em JSON porque o formato é exatamente o que o app
-- já manipula em memória — sem tradução no meio do caminho.

create table if not exists public.album (
  id         text primary key,
  title      text        not null default 'Nosso Álbum',
  subtitle   text        not null default '',
  pages      jsonb       not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);

alter table public.album enable row level security;


-- ── 2. Quem pode ler e escrever ─────────────────────────────────────
-- Só quem estiver autenticado no SEU projeto. Como as únicas contas do
-- projeto são as de vocês dois, isso equivale a "só nós dois".
-- Sem estas políticas, a chave anon não abriria nada — é o RLS que
-- protege o álbum, não o segredo da chave.

drop policy if exists album_select on public.album;
create policy album_select on public.album
  for select to authenticated using (true);

drop policy if exists album_insert on public.album;
create policy album_insert on public.album
  for insert to authenticated with check (true);

drop policy if exists album_update on public.album;
create policy album_update on public.album
  for update to authenticated using (true) with check (true);

drop policy if exists album_delete on public.album;
create policy album_delete on public.album
  for delete to authenticated using (true);


-- ── 3. Avisar a outra pessoa em tempo real ──────────────────────────
-- Publica a tabela no canal de realtime; é o que faz a página da sua
-- namorada se atualizar sozinha quando você adiciona uma foto.

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'album'
  ) then
    alter publication supabase_realtime add table public.album;
  end if;
end $$;


-- ── 4. O bucket das fotos ───────────────────────────────────────────
-- PRIVADO de propósito: num bucket público, qualquer pessoa que
-- descobrisse o endereço abriria as fotos. O app usa URLs assinadas,
-- que expiram em 24 h e são renovadas a cada carregamento.
--
-- Guarda fotos E vídeos, apesar do nome (renomear o bucket obrigaria a
-- mover tudo que já está lá dentro).

insert into storage.buckets (id, name, public)
values ('fotos', 'fotos', false)
on conflict (id) do nothing;

-- Os dois em null = "aceita qualquer tipo, até o limite global do projeto"
-- (50 MB por arquivo no plano free). É o padrão de um bucket novo, mas o
-- `on conflict do nothing` acima não corrige um bucket que já exista com
-- restrição — e uma lista de tipos sem os de vídeo recusaria os envios com
-- um erro de rede seco. Quem impõe o teto amigável é o app, em
-- MAX_VIDEO_MB; aperte aqui só se quiser um limite mais duro que aquele.
update storage.buckets
   set allowed_mime_types = null,
       file_size_limit    = null
 where id = 'fotos';

drop policy if exists fotos_select on storage.objects;
create policy fotos_select on storage.objects
  for select to authenticated using (bucket_id = 'fotos');

drop policy if exists fotos_insert on storage.objects;
create policy fotos_insert on storage.objects
  for insert to authenticated with check (bucket_id = 'fotos');

-- update é necessário porque o app envia com upsert (trocar uma foto
-- reaproveita o mesmo caminho no bucket).
drop policy if exists fotos_update on storage.objects;
create policy fotos_update on storage.objects
  for update to authenticated
  using (bucket_id = 'fotos') with check (bucket_id = 'fotos');

drop policy if exists fotos_delete on storage.objects;
create policy fotos_delete on storage.objects
  for delete to authenticated using (bucket_id = 'fotos');


-- ── Pronto ──────────────────────────────────────────────────────────
-- Falta só: Authentication → Users → Add user, criar as duas contas
-- (marque "Auto Confirm User" para pular a confirmação por e-mail).
-- Depois, em Authentication → Sign In / Providers, desligue
-- "Allow new users to sign up" — assim ninguém mais cria conta no
-- álbum de vocês.
