-- An active share link can be shown to its owner again without a new token.
-- token_hash stays the lookup key; token_enc is AES-256-GCM sealed text.
alter table private_links add column token_enc text;
