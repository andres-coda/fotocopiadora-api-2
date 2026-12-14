# Formato unico de error de la API

**Estado**: cerrado (commit `ee7076c` en la rama `fix/errores-formato-unificado`)
**Repo**: `foto-api`
**Rama**: `fix/errores-formato-unificado`

## Objetivo

Que toda respuesta de error de la API salga con la forma `{ status, message, error }` donde:

- `status` es el codigo HTTP real del fallo.
- `message` describe **que se estaba haciendo y donde se rompio**: el contexto del metodo
  de la peticion y el del primer `catch` que atrapo el error.
  Ejemplo: `"Error al intentar crear el pedido; Error al intentar leer el libro de id 42"`.
- `error` es **la causa concreta**, con el error de base de datos traducido por la API.
  Ejemplo: `"El valor 'a@b.com' de email ya esta registrado"`.

## Problema

`ErroresService.handleExceptions` (unico embudo: ~180 call sites en 30 servicios) tiene tres
defectos de contrato:

1. **Descarta el contexto al re-lanzar.** `else if (error instanceof HttpException) throw error`
   deja pasar el error interno intacto, asi que el mensaje del metodo externo se pierde.
   El usuario ve el mensaje mas profundo y nunca "Error al intentar crear el pedido".
2. **No traduce el error de base de datos.** Cualquier error de Postgres que no sea un
   `ConflictException` sale como 500 con `error: error.message` (texto crudo del driver).
   Un `23505` (unique), un `22P02` (uuid mal formado) o un `42501` (RLS) se reportan como
   falla interna de la API.
3. **No hay traduccion por codigo SQLSTATE.** Solo existe `traducirConflicto` para `23505`,
   y hay que llamarlo a mano desde cada servicio que lo necesite (hoy: `user`, `empresa`).

El commit `e2646f1` no introdujo estos defectos: el embudo quedo igual que en `c16df35`
(lo confirma `git show c16df35:src/error/error.service.ts`). Solo agrego
`traducirConflicto` encima.

## Decision

Un solo punto de traduccion y composicion: `ErroresService.handleExceptions`.

```ts
handleExceptions(error: any, contexto: string, opciones?: OpcionesError): never
```

- `opciones.mensajesPorConstraint`: mensaje por nombre de constraint (`uk_email`, `uq_nombre`,
  `uq_empresa_email`, ...). Reemplaza al `traducirConflicto` publico, que se elimina.
- `opciones.statusPorDefecto`: status cuando el error no trae uno propio.

### Como se compone `message`

- El embudo marca sus propias respuestas con la clave `status` (Nest usa `statusCode`), lo que
  permite distinguir un error ya compuesto de un `HttpException` ajeno (`NotFoundException`,
  `ConflictException`, `UnauthorizedException` de `auth`).
- Error ajeno: su mensaje es **causa**, no contexto. Va a `error`.
- Error propio: su `message` son contextos ya compuestos. Se toma la **ultima clausula**
  (el primer `catch`) y se le antepone el contexto nuevo.
- Resultado: `message` nunca supera **dos clausulas** (peticion + primer catch), sin importar
  cuan profunda sea la cadena de `catch`. Las clausulas intermedias se descartan.
- Si el contexto ya esta contenido en el mensaje, no se duplica.

### Como se traduce `error`

Tabla por SQLSTATE en el mismo servicio:

| Codigo | Status | Significado |
| --- | --- | --- |
| `23505` | 409 | unique violado (mensaje por constraint si se paso el mapa) |
| `23503` | 409 | foreign key: referencia inexistente o registro en uso |
| `23502` | 400 | falta un dato obligatorio (not null) |
| `23514` | 400 | check constraint |
| `22P02` | 400 | formato invalido (tipico: id que no es UUID) |
| `22001` | 400 | texto mas largo de lo permitido |
| `42501` | 403 | sin permiso (RLS de Postgres) |
| `P0001` | 400 | `RAISE EXCEPTION` de una funcion (`fc_*`) |
| `40001`, `40P01` | 409 | conflicto de concurrencia, reintentar |
| `57014` | 504 | consulta cancelada por timeout |
| otro | 500 | falla interna, sin detalle tecnico |

El campo `error` se arma parseando el `detail` de Postgres
(`Key (email)=(a@b.com) already exists.` -> `El valor 'a@b.com' de email ya esta registrado`).
Si no se puede parsear, se usa el `detail` tal cual. Nunca se expone el SQL ni el stack.

## Alcance

- **Si**: `src/error/error.service.ts`, `src/error/__test__/error.service.spec.ts`,
  `test/mock/error.mocks.ts`, `src/user/user.service.ts`, `src/empresa/empresa.service.ts`
  (los dos unicos call sites de `traducirConflicto`), y dos mensajes genericos que no nombraban
  la operacion: `src/base/base.service.ts` (`createDatoCx`) y `src/pedido/pedido.service.ts`
  (`createDatoCx`). Sin esos dos, el caso que origino el pedido seguia diciendo
  "crear el elemento en la entidad".
- **No**: la firma de los ~180 call sites de `handleExceptions` (el tercer parametro es
  opcional, ninguno cambia).
- **No**: controladores. No hace falta un `catch` en cada controller: el servicio ya es el
  primer `catch` y es el que tiene el contexto especifico.
- **No** (decision aparte, sin resolver): filtro global de excepciones para que
  `ValidationPipe` y los guards tambien salgan con este formato. Hoy no pasan por el embudo.

## Tareas

- [x] **T1 — Embudo.** `handleExceptions` compone `message` y traduce `error`; se agregaron
      `OpcionesError`, `ErrorApi` y la tabla SQLSTATE; se elimino `traducirConflicto` y el
      import de `ConflictException` que quedo sin uso.
- [x] **T2 — Call sites.** `user.service` (alta y edicion) y `empresa.service` (alta) pasan su
      mapa de constraints como tercer parametro.
- [x] **T3 — Mock.** `test/mock/error.mocks.ts` ya no declara `traducirConflicto`. Dejo de
      tiparse como `jest.Mocked<ErroresService>` porque el embudo ahora tiene metodos privados
      y ese tipo exige implementarlos todos.
- [x] **T4 — Tests.** `error.service.spec.ts` reescrito: 20 casos (composicion en 1, 2 y 3
      niveles, dedupe de contexto, `ConflictException`, `HttpException` ajeno, mensaje en
      array de validation, y un caso por SQLSTATE: `23505` con y sin mapa, `23503`
      referencia inexistente y registro en uso, `23502`, `23514`, `22P02`, `22001`, `42501`,
      `P0001`, codigo desconocido, y `statusPorDefecto`).
- [x] **T5 — Verificacion.** `npx tsc --noEmit` limpio y `npx jest` sin regresiones contra la
      linea base.

## Rutas y delegacion

| Tarea | Ruta | Evidencia del trigger |
| --- | --- | --- |
| T1-T4 | inline | un archivo de logica + su spec + 3 call sites mecanicos ya entendidos |
| T5 | inline (comandos) | verificacion de la unidad |

## Verificacion

| Check | Resultado |
| --- | --- |
| `npx tsc --noEmit` (linea base) | limpio, `TSC_EXIT=0` |
| `npx jest` (linea base) | 25 suites verdes / 2 rojas; 111 verdes / 113 |
| suites rojas preexistentes | `user.controller`, `gateway.gateway` (falta `AuthService`) |
| `npx tsc --noEmit` (final) | limpio, `TSC_EXIT=0` |
| `npx jest src/error` | 20/20 |
| `git commit` | `ee7076c` (8 archivos) |
| `npx jest` (final) | 25 suites verdes / 2 rojas; **122 verdes / 124** |
| suites rojas finales | las mismas 2 preexistentes, sin relacion con el cambio |

**Resumen contra la linea base**: ninguna suite ni test empeoro; +11 tests verdes
(111 -> 122) y las 2 suites rojas son las mismas de antes.

## Ejemplo del resultado

Cadena real de crear un pedido con un `id_libro` con formato invalido:

| Nivel | `catch` |
| --- | --- |
| 1 | `libro.getDatoById`: `Error al intentar leer el libro de id abc` |
| 2 | `pedido_item`: `Error al intentar crear el item del pedido` |
| 3 | `pedido.createDatoCx`: `Error al intentar crear el pedido` |

Respuesta HTTP:

```json
{
  "status": 400,
  "message": "Error al intentar crear el pedido; Error al intentar leer el libro de id abc",
  "error": "El valor \"abc\" no es un uuid valido"
}
```

## Pendiente fuera de alcance

- Filtro global de excepciones: `ValidationPipe` y los guards no pasan por el embudo, asi que
  sus errores siguen con el formato de Nest (y `message` como array en el caso de validation).
  El frontend ya tolera el array (`foto-app/src/servicio/hooks/useApi.ts`), pero no cumple el
  contrato `{ status, message, error }`.
- `src/libro/libro.service.ts`: nueve llamadas a `handleExceptions` sin `throw`. Funciona
  porque el metodo es `never`, pero depende de ese contrato.
- `src/pedido/pedido.service.ts`: `console.dir(er, { depth: null })` en el `catch` del alta.

