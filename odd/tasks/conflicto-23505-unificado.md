# Mapeo unificado de conflictos 23505 → 409

**Estado**: cerrado (commit `e2646f1` en la rama `fix/conflicto-23505-alta-usuario`)
**Repo**: `foto-api`
**Origen**: dos implementaciones distintas del mismo mapeo de `unique violation`, con
semántica distinta, una en `empresa.service` y otra en `user.service`.

## Objetivo

Un solo lugar que traduzca un `unique violation` de Postgres (SQLSTATE `23505`) a un
`409` con mensaje específico por constraint, usado por `empresa.service` y por
`user.service`.

## Problema

1. `empresa.service.createDato` mapea a mano con `instanceof QueryFailedError` +
   `driverError.code` + `constraint`, y lanza `ConflictException`.
   `ErroresService.handleExceptions` **reemplaza** el `message` de un
   `ConflictException` por el mensaje genérico (`error.service.ts:6-10`), así que el
   texto específico termina en el campo `error` de la respuesta, no en `message`.

2. `user.service` tiene un `private traducirConflicto` que devuelve un `HttpException`
   crudo justamente para esquivar ese reemplazo. Funciona, pero con **un solo**
   mensaje genérico para los dos constraints de `usuario` (`uk_email`, `uq_nombre`):
   no distingue cuál falló.

Resultado: el mismo mapeo escrito dos veces, con comportamientos distintos, y un
detalle de `error.service` que obliga a cada service a inventar su workaround.

## Decisión

`ErroresService.traducirConflicto(error, mensajePorDefecto, mensajes)`:

- Lee `code` / `constraint` desde `error.driverError ?? error` (cubre `QueryFailedError`
  —TypeORM copia las propiedades del driver encima— y el error crudo de pg).
- `code === '23505'` → devuelve `new HttpException({ status: 409, message:
  mensajes[constraint] ?? mensajePorDefecto, error: detail }, 409)`.
  **No** `ConflictException`, para que `handleExceptions` lo tome por la rama
  `instanceof HttpException` y lo pase tal cual.
- Cualquier otro error → se devuelve intacto, `handleExceptions` sigue como hasta ahora.
- Sin importar `typeorm`: el servicio queda Nest-puro.

### Alternativas descartadas

- **Auto-mapear `23505` dentro de `handleExceptions`**: son 100+ call sites; pasarían de
  500 a 409 en silencio y sin mensaje específico por constraint.
- **Util aparte (`postgres-error.util.ts`)**: el pedido explícito es mejorarlo en
  `error.service`.

## Alcance

- **Sí**: `src/error/error.service.ts`, `src/error/__test__/error.service.spec.ts`,
  `src/user/user.service.ts`, `src/empresa/empresa.service.ts`.
- **No**: la firma ni el comportamiento de `handleExceptions`.
- **No** (pendiente, requiere decisión aparte): los dos bugs listados al final.

## Tareas

- [x] **T0 — Línea base.** `npx tsc --noEmit` limpio antes de tocar nada; `npx jest`
      corriendo para registrar la línea base de la suite.

- [x] **T1 — Helper.** `ErroresService.traducirConflicto` con la firma y el contrato de
      arriba.
      Criterio: `npx tsc --noEmit` limpio. → **ok**

- [x] **T2 — `user.service`.** Borrar el `private traducirConflicto` (líneas 199-215) y
      usar el de `ErroresService` en `createUsuario` (línea 143) y `updateUsuario`
      (línea 193), con mapa `uk_email` → `"Ya existe un usuario con ese email"` y
      `uq_nombre` → `"Ya existe un usuario con ese nombre en tu empresa"`.
      Criterio: no queda ningún `traducirConflicto` privado en el archivo. → **ok**
      (grep `private traducirConflicto` sin coincidencias; se limpiaron los imports
      `HttpException`/`HttpStatus` que quedaron sin uso)

- [x] **T3 — `empresa.service`.** Reemplazar el bloque inline de 15 líneas (132-147) por
      `this.erroresService.traducirConflicto(...)` con `uq_empresa_email`,
      `uq_empresa_nombre`, `uq_empresa_telefono`. Sacar los imports de
      `ConflictException` y `QueryFailedError` que queden sin usar.
      Criterio: `npx tsc --noEmit` limpio y `grep QueryFailedError src/empresa` sin
      coincidencias. → **ok** (además `ConflictException` también quedó sin uso y se
      quitó)

- [x] **T4 — Tests.** 5 casos nuevos en `error.service.spec.ts` (los 4 pedidos + uno
      extra para el `QueryFailedError` con código distinto a 23505): 23505 con
      constraint conocido, 23505 con constraint desconocido (cae al default), error que
      no es 23505 (pasa intacto con `toBe`), `QueryFailedError` 42501 (intacto), error
      crudo de pg sin envolver. El caso 1 además afirma
      `not.toBeInstanceOf(ConflictException)`, que es justamente el motivo del helper.
      Criterio: `npx jest src/error` verde. → **ok** (9/9)

- [x] **T4b — Mock.** `test/mock/error.mocks.ts` está tipeado como
      `jest.Mocked<ErroresService>`, así que exigía el método nuevo y rompía `tsc` en
      un quinto archivo fuera del alcance original. Se le agregó
      `traducirConflicto: jest.fn((error) => error)` — pass-through, que es el caso
      "no es 23505" que todos los specs existentes asumen, así ningún comportamiento
      de test cambió. Afecta a los 14 specs que importan `mockErrores`.
      Criterio: `npx tsc --noEmit` vuelve a 0. → **ok**

- [x] **T5 — Verificación.** `npx tsc --noEmit` + `npx jest` sin regresiones contra la
      línea base. → **ok** (ver tabla de abajo)

- [x] **T6 — Commit de unidad de trabajo.** `e2646f1` en la rama nueva
      `fix/conflicto-23505-alta-usuario` (creada desde `master`, que era la default).
      10 archivos, +335/−35. Incluye tests y este documento junto con el comportamiento.

## Ampliación aprobada — T7-T9

El usuario respondió **"Arreglar los 2 bugs y commitear todo"**, con lo que autorizó
explícitamente los fixes que hasta ahora estaban fuera de alcance.

- [x] **T7 — Contraseña en plano.** Restaurado el `INSERT ... public.crypt($3,
      public.gen_salt('bf', 10))` en `user.service.createUsuario`, reemplazando
      `qR.manager.save(User, user)`. La entidad `User` mapea `password_hash` como
      `varchar` plano sin `@BeforeInsert`, así que `save` escribía la contraseña sin
      cifrar y `fc_login` (crypt) no podía verificarla.

- [x] **T8 — Doble insert.** Borrado el SQL crudo del primer admin en
      `empresa.service.createDatoCx` y quedó **solo** `usuarioService.createUsuario`,
      ahora con `role: Role.Admin` (sin eso el servicio lo daría de alta como
      `operador`). Quitado el `const user` sin usar. Import de `Role` agregado.
      Grep `const user = await this.usuarioService.createUsuario` sin coincidencias.

- [x] **T9 — `empresa.service.spec.ts`.** Agregado `{ provide: UserService, useValue: {} }`
      al `TestingModule`. La suite pasó de roja a verde.

## Rutas y delegación

| Tarea | Ruta | Evidencia del trigger |
| --- | --- | --- |
| T0 | inline (comandos) | línea base, lectura de estado |
| T1-T4 | delegada (`general`) | 4 archivos no triviales = writer trigger |
| T5 | inline (comandos) | verificación de la unidad |
| T6 | inline | `git commit` de la unidad |

TDD: no configurado para este repo en esta sesión; se corren los checks funcionales
(`tsc` + `jest`) al cerrar la tarea.

## Verificación

| Check | Resultado |
| --- | --- |
| `npx tsc --noEmit` (línea base) | limpio, `TSC_EXIT=0` |
| `npx jest` (línea base) | 3 suites rojas / 24 verdes; 3 tests rojos / 105 verdes (108 total) |
| `npx tsc --noEmit` (después de T1-T5) | limpio, `TSC_EXIT=0` |
| `npx jest` (después de T1-T5) | 3 suites rojas / 24 verdes; 3 tests rojos / **110** verdes (113 total) |
| mismas 3 rojas que la base | `empresa.service.spec` (falta `UserService`), `user.controller` (falta `AuthService`), `gateway.gateway` (falta `AuthService`) |
| `grep "QueryFailedError\|ConflictException" src/empresa/` | sin coincidencias |
| `grep "private traducirConflicto" src/user/user.service.ts` | sin coincidencias |
| `npx jest src/error` | 9/9 (4 preexistentes + 5 nuevos) |
| `npx tsc --noEmit` (final, tras T7-T9) | limpio, `TSC_EXIT=0` |
| `npx jest` (final, tras T7-T9) | **2 suites rojas / 25 verdes**; **2 tests rojos / 111 verdes** (113 total) |
| suites rojas finales | solo `user.controller` y `gateway.gateway` (preexistentes, falta `AuthService`, fuera de alcance) |
| `empresa.service.spec` | **verde** (estaba roja por el `UserService` sin proveer) |

**Resumen contra la línea base**: ninguna suite ni test empeoró; se reparó una suite
(`empresa.service.spec`) y se agregaron 6 tests verdes (105 → 111).

## Bugs encontrados de camino — resueltos en T7-T9

Registrados acá porque el mismo diff los introdujo y la decisión de corregirlos fue
explícita del usuario ("Arreglar los 2 bugs y commitear todo"). Ambos entran en `e2646f1`.

1. **`empresa.service.createDatoCx` insertaba el admin dos veces.** El SQL crudo
   **y** `this.usuarioService.createUsuario(...)` insertaban el mismo email → violaba
   `uk_email` → **el alta de empresa devolvía 409 siempre**. Además `const user`
   quedaba sin usar. → resuelto en T8.

2. **`user.service.createUsuario` guardaba la contraseña en texto plano.** El diff
   reemplazó el `INSERT ... public.crypt($3, public.gen_salt('bf',10))` por
   `qR.manager.save(User, user)` y la entidad `User` no tiene `@BeforeInsert` ni
   transformer. `fc_login` compara con `crypt()`, así que **el usuario creado no podía
   loguearse**. `updateUsuario` y `seed.ts` sí hashean. → resuelto en T7.

3. **`empresa.service.spec.ts` roja desde que se inyectó `UserService`** en el
   constructor sin proveerlo en el `TestingModule`. → resuelto en T9.

## Pendiente fuera de alcance

- `src/user/__test__/user.controller.spec.ts` y `src/gateway/__test__/gateway.gateway.spec.ts`
  siguen rojas: el `TestingModule` no provee `AuthService`. Son **preexistentes** — ya
  estaban rojas en la línea base de esta tarea y no tienen relación con el mapeo de
  conflictos. No se tocaron.

