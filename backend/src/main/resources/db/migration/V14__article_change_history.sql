create table article_change (
    id bigserial primary key,
    product_id bigint not null references product(id),
    variant_id bigint references product_variant(id),
    field_name varchar(40) not null,
    old_value varchar(255),
    new_value varchar(255),
    reason varchar(255),
    auth_subject varchar(128) not null,
    changed_at timestamptz not null default now()
);
create index idx_article_change_product on article_change(product_id, changed_at desc, id desc);
