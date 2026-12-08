CREATE OR REPLACE FUNCTION public.crear_perfil_al_registrarse()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  INSERT INTO public.perfiles (id, nombre, telefono, rol)
  VALUES (
    NEW.id,
    COALESCE(
      NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'nombre'), ''),
      NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'full_name'), ''),
      NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'name'), ''),
      'Cliente ATRIO'
    ),
    COALESCE(
      NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'celular'), ''),
      NULLIF(BTRIM(NEW.raw_user_meta_data ->> 'telefono'), '')
    ),
    'cliente'
  );
  RETURN NEW;
END;
$$;
