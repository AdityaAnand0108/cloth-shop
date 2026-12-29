alter table product_variant add column zero_since timestamptz;
alter table product_variant add column awaiting_restock boolean not null default false;
alter table product_variant add column archived_at timestamptz;
alter table product_variant add column archive_reason varchar(255);
alter table product_variant add column archived_by varchar(128);

-- Existing zero-stock articles start their clock at their latest recorded zero balance.
-- If no such movement is available, start at migration time rather than inventing history.
update product_variant v set zero_since = coalesce(
    (select max(l.created_at) from stock_ledger l where l.variant_id = v.id and l.balance_after = 0), now())
where not exists (select 1 from inventory_stock s where s.variant_id = v.id and s.qty_on_hand > 0);

create index idx_variant_archive_due on product_variant (zero_since)
    where status = 'ACTIVE' and awaiting_restock = false;
create index idx_variant_status on product_variant (status);

-- One image per colour within a style; all sizes of that colour share it.
create table article_photo (
    id bigserial primary key,
    product_id bigint not null references product(id),
    colour_id bigint not null references colour(id),
    object_key varchar(255) not null unique,
    content_type varchar(32) not null,
    size_bytes bigint not null check (size_bytes > 0),
    uploaded_by varchar(128) not null,
    uploaded_at timestamptz not null default now(),
    constraint uq_article_photo_colour unique(product_id, colour_id)
);

create table article_photo_cleanup (
    object_key varchar(255) primary key,
    created_at timestamptz not null default now()
);
