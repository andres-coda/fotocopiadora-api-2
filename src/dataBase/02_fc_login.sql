-- 02_fc_login.sql
--
-- Recuperacion de contrasena por codigo (password_reset) y baja de usuario
-- en fc_login.
--
-- Aplicar UNA VEZ sobre la base local con el rol owner (el mismo que ejecuta
-- schema.sql):
--
--   psql -U <owner> -d <base> -f src/dataBase/02_fc_login.sql
--
-- El archivo es idempotente: se puede volver a ejecutar sin duplicar objetos.
-- schema.sql ya contiene estos mismos objetos para instalaciones nuevas.

create table if not exists public.password_reset (
    id uuid default gen_random_uuid() not null,
    id_usuario uuid not null,
    codigo_hash character varying(64) not null,
    expira_en timestamp without time zone not null,
    intentos integer default 0 not null,
    usado boolean default false not null,
    fecha_creacion timestamp without time zone default CURRENT_TIMESTAMP not null,
    constraint pk_password_reset primary key (id),
    constraint fk_password_reset_usuario foreign key (id_usuario)
        references public.usuario (id) on delete cascade
);

create index if not exists ix_password_reset_usuario
    on public.password_reset using btree (id_usuario, fecha_creacion desc);

create index if not exists ix_password_reset_activo
    on public.password_reset using btree (id_usuario) where (usado = false);

alter table public.password_reset enable row level security;

create or replace function public.fc_password_reset_solicitar(
    p_email character varying,
    p_codigo_hash character varying,
    p_minutos integer
) returns table(estado text, id_usuario uuid, nombre character varying, email character varying)
    language plpgsql security definer
    set search_path = public, pg_temp
    as $$
        declare
            v_id uuid;
            v_nombre varchar;
            v_email varchar;
            v_deleted boolean;
            v_ultimo timestamp without time zone;
        begin
            -- FOR UPDATE serializa dos pedidos simultaneos para el mismo email.
            select u.id, u.nombre, u.email, u.deleted
              into v_id, v_nombre, v_email, v_deleted
              from usuario u
             where u.email = p_email
             for update;

            if v_id is null then
                return query select 'no_existe'::text, null::uuid, null::varchar, null::varchar;
                return;
            end if;

            if coalesce(v_deleted, false) then
                return query select 'baja'::text, null::uuid, null::varchar, null::varchar;
                return;
            end if;

            select max(r.fecha_creacion)
              into v_ultimo
              from password_reset r
             where r.id_usuario = v_id;

            if v_ultimo is not null and v_ultimo > now() - interval '60 seconds' then
                return query select 'cooldown'::text, null::uuid, null::varchar, null::varchar;
                return;
            end if;

            update password_reset r
               set usado = true
             where r.id_usuario = v_id
               and r.usado = false;

            insert into password_reset (id_usuario, codigo_hash, expira_en)
            values (v_id, p_codigo_hash, now() + make_interval(mins => p_minutos));

            return query select 'ok'::text, v_id, v_nombre, v_email;
        end;
        $$;

create or replace function public.fc_password_reset_confirmar(
    p_email character varying,
    p_codigo_hash character varying,
    p_password character varying
) returns boolean
    language plpgsql security definer
    set search_path = public, pg_temp
    as $$
        declare
            v_id uuid;
            v_deleted boolean;
            v_reset_id uuid;
        begin
            select u.id, u.deleted
              into v_id, v_deleted
              from usuario u
             where u.email = p_email
             for update;

            if v_id is null or coalesce(v_deleted, false) then
                return false;
            end if;

            select r.id
              into v_reset_id
              from password_reset r
             where r.id_usuario = v_id
               and r.usado = false
               and r.expira_en > now()
               and r.intentos < 5
               and r.codigo_hash = p_codigo_hash
             order by r.fecha_creacion desc
             limit 1
             for update;

            if v_reset_id is null then
                -- El codigo no coincide: suma un intento al codigo activo mas
                -- reciente, si todavia queda alguno.
                update password_reset r
                   set intentos = r.intentos + 1
                 where r.id = (
                     select r2.id
                       from password_reset r2
                      where r2.id_usuario = v_id
                        and r2.usado = false
                        and r2.expira_en > now()
                        and r2.intentos < 5
                      order by r2.fecha_creacion desc
                      limit 1
                 );
                return false;
            end if;

            update usuario u
               set password_hash = public.crypt(p_password, public.gen_salt('bf', 10)),
                   fecha_actualizacion = now()
             where u.id = v_id;

            update password_reset r
               set usado = true
             where r.id_usuario = v_id
               and r.usado = false;

            return true;
        end;
        $$;

-- Un usuario dado de baja no puede iniciar sesion.
create or replace function public.fc_login(p_nombre character varying, p_pass character varying)
    returns table(id uuid, nombre character varying, rol character varying, id_empresa uuid)
    language plpgsql security definer
    as $$
        declare
            v_id uuid;
            v_rol varchar;
            v_id_empresa uuid;
        begin
            select u.id, u.rol, u.id_empresa
              into v_id, v_rol, v_id_empresa
              from usuario u
             where u.nombre = p_nombre
               and coalesce(u.deleted, false) = false
               -- crypt() devuelve null si el valor guardado no es un hash valido,
               -- y `null = null` no es true: si alguien quedara en texto plano,
               -- falla cerrado en vez de autenticar.
               and u.password_hash = public.crypt(p_pass, u.password_hash);

            if v_id is null then
                raise exception 'Error al tratar de iniciar sesión. El usuario o la contraseña son incorrectas';
            end if;

            perform set_config('app.user_id', v_id::text, false);

            return query select v_id, p_nombre, v_rol, v_id_empresa;
        end;
        $$;

revoke all on function public.fc_password_reset_solicitar(character varying, character varying, integer) from public;
grant all on function public.fc_password_reset_solicitar(character varying, character varying, integer) to app_role;

revoke all on function public.fc_password_reset_confirmar(character varying, character varying, character varying) from public;
grant all on function public.fc_password_reset_confirmar(character varying, character varying, character varying) to app_role;
