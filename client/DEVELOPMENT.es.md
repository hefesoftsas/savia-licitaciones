> [中文](./开发说明.md) | [English](./DEVELOPMENT.en.md) | [Español](./DEVELOPMENT.es.md)

# Desarrollo del cliente web

Consulta [AGENTS.es.md](../AGENTS.es.md) para las reglas del repositorio, [MONOREPO.md](../MONOREPO.md) para los comandos y [DEPENDENCY_POLICY.md](../DEPENDENCY_POLICY.md) para la instalación de dependencias.

## Desarrollo local

Ejecuta desde la raíz del repositorio con Node 22.13 o posterior y pnpm 11.24.0.

```sh
node scripts/install-dependencies.mjs
pnpm run dev:web
```

Abre `http://127.0.0.1:8788`. El servidor de desarrollo conecta Vite en el puerto 5174 con la API local en el 8789.

## Estructura

| Ubicación | Responsabilidad |
| --- | --- |
| `index.html` y `src/features/web/entry.tsx` | Entrada de React que monta `WebApp` y carga `src/styles.css` |
| `src/features/web/` | Vistas, navegación y llamadas a la API de la aplicación web |
| `src/shared/` | UI, tipos, utilidades y prompts que se comparten entre funcionalidades |
| `electron/services/`, `electron/shared/`, `electron/utils/` y `electron/resources/` | Módulos CommonJS y recursos que consume el runner |
| [API web](../web-api/README.md), [runner](../runner/README.md) y [conector](../connector/README.md) | Persistencia y HTTP, tareas en segundo plano e instalador local, respectivamente |

Mantén el código específico de una vista en su funcionalidad. Usa los primitivos de `src/shared/ui/primitives/`, el proveedor de avisos de `src/shared/ui/ToastProvider` y `AppDialog` para confirmaciones. La interfaz usa español por defecto y admite inglés. El contenido largo se desplaza dentro de la página.

## Estado y tareas

- La API web persiste el estado y los documentos en D1 y R2. El runner y el conector gestionan sus espacios locales. Limita `localStorage` a preferencias de interfaz.
- Las tareas largas se ejecutan en el runner. Al volver a una pantalla, lee de nuevo el estado de la tarea desde la API. Desmontar la pantalla puede cancelar sus lecturas pendientes, mientras la tarea continúa.
- Los nodos de la propuesta técnica tienen UUID estables. Calcula los números visibles según el orden del árbol. Aplica las reglas de invalidación de contenido en la capa de persistencia según el motivo de guardado definido en [AGENTS.es.md](../AGENTS.es.md).
- Usa `allowRawHtml={false}` en `MarkdownRenderer` para contenido de IA y otras fuentes no confiables. Las ilustraciones Mermaid de las propuestas se renderizan localmente en el runner.
- Lee y escribe los archivos CommonJS con UTF-8 explícito y contempla rutas de Windows con caracteres no ASCII. Consulta la [guía de Open XML](../openxmlhelper/DEVELOPMENT.es.md) al cambiar protocolos del auxiliar de Word.

## Verificación

```sh
pnpm --filter savia-licitaciones run build
pnpm run test:web-assets
```

El primer comando comprueba TypeScript y compila Vite. La compilación escribe los activos en `web-api/dist/`. Ejecuta las pruebas del cliente cuando cambie su comportamiento. Para cambios en la API o en módulos CommonJS, usa las comprobaciones correspondientes de [AGENTS.es.md](../AGENTS.es.md).
