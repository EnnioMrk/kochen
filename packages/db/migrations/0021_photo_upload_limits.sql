-- A modern phone photo is larger than 10 MB and often above 40 megapixels.
-- The server now downscales every upload, so the operator limits must let the
-- original in. GREATEST keeps a value the operator already raised.
update app_settings
set value = jsonb_set(
      jsonb_set(
        value,
        '{maxPhotoMb}',
        to_jsonb(greatest((value ->> 'maxPhotoMb')::numeric, 50)),
        true
      ),
      '{maxTotalMb}',
      to_jsonb(greatest((value ->> 'maxTotalMb')::numeric, 50)),
      true
    ),
    updated_at = now()
where key = 'limits';
