-- LEO portfolio module upgrade
-- Adds editorial metadata and gallery support without removing existing work records.
alter table public.site_works
  add column if not exists category text not null default 'PROJECT',
  add column if not exists cover_image_url text not null default '',
  add column if not exists gallery_urls jsonb not null default '[]'::jsonb,
  add column if not exists project_url text not null default '',
  add column if not exists year text not null default '',
  add column if not exists sort_order integer not null default 0,
  add column if not exists featured boolean not null default false,
  add column if not exists role_text text not null default '',
  add column if not exists content_text text not null default '';

update public.site_works set cover_image_url = image_url
where cover_image_url = '' and image_url <> '';

create index if not exists site_works_sort_idx
on public.site_works (featured desc, sort_order asc, created_at desc);

grant select on public.site_works to anon, authenticated;
grant insert, update, delete on public.site_works to authenticated;
alter table public.site_works enable row level security;
